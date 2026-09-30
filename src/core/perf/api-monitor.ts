import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { serverEnv } from "@/core/config/server";
import { PERF_REQUEST_ID_HEADER } from "./headers";
import {
  classifyError,
  formatRequestId,
  isUuid,
  resolveEnvironment,
  routePattern,
} from "./api-monitor-utils";

/**
 * Request-level telemetry for route handlers, read by the platform admin's
 * "API Performance" section (AdminMyFitdesk repo).
 *
 * This is deliberately separate from src/core/perf's Supabase span tracing:
 * that one times individual queries; this one times whole HTTP requests —
 * method, status, total duration, which gym — which no other layer records.
 * They share one id: proxy.ts already stamps `x-perf-request-id` on every
 * request, and this module reuses it, so a request row here joins to its
 * query spans in query_perf_events (when PERF_PERSIST=1).
 *
 * Usage — wrap a route handler, nothing else changes:
 *   async function handlePOST(request: Request) { ... }
 *   export const POST = withApiMonitoring(handlePOST);
 *
 * What is recorded: route PATTERN (never the concrete URL), method, status,
 * duration, organization id, environment, error class + a scrubbed message,
 * and a hash used only to spot duplicate bursts. What is NOT: bodies,
 * headers, cookies, tokens, query-string values, IPs, user ids.
 *
 * Cost model, same as db-sink.ts: nothing on the request's critical path
 * beyond two `performance.now()` calls and an array push. Rows are batched
 * and written after the response is sent (`after()`), through a bare Supabase
 * client (never an instrumented one, or a write would record itself), and
 * every failure is swallowed — losing telemetry always beats failing the
 * request being measured.
 *
 * Duration is time-to-response-headers. For a streamed body (CSV exports)
 * that is the time to START responding, not to finish streaming.
 *
 * Kill switch: API_MONITOR=off. Tables + retention: AdminMyFitdesk migration
 * 20260930140000_api_performance.sql (raw 7 days, hourly rollup 90 days).
 */

type Store = { organizationId: string | null };
const als = new AsyncLocalStorage<Store>();

/**
 * Attribute the current monitored request to a gym. Called from
 * getSessionContext() (which already resolves the org for every signed-in
 * request) and from webhook routes that carry it in the URL. First write
 * wins; a no-op outside a monitored request.
 */
export function noteApiOrganization(organizationId: string | null | undefined): void {
  const store = als.getStore();
  if (store && !store.organizationId && isUuid(organizationId)) store.organizationId = organizationId;
}

export function isApiMonitorEnabled(): boolean {
  return process.env.API_MONITOR !== "off";
}

type Row = {
  request_id: string;
  occurred_at: string;
  environment: string;
  route: string;
  method: string;
  status: number;
  duration_ms: number;
  organization_id: string | null;
  error_type: string | null;
  error_message: string | null;
  fingerprint: string | null;
};

const FLUSH_AT = 25;
const MAX_BUFFER = 500;
const GLOBAL_KEY = Symbol.for("fitdesk.apimonitor.sink");

type SinkState = { buffer: Row[]; scheduled: boolean };

function sink(): SinkState {
  const slot = globalThis as unknown as Record<symbol, SinkState | undefined>;
  return (slot[GLOBAL_KEY] ??= { buffer: [], scheduled: false });
}

function enqueue(row: Row): void {
  const s = sink();
  s.buffer.push(row);
  // Under a burst drop the oldest rather than grow without bound — this is a
  // sampling tool, not an audit log.
  if (s.buffer.length > MAX_BUFFER) s.buffer.splice(0, s.buffer.length - MAX_BUFFER);
  if (s.buffer.length >= FLUSH_AT) {
    void flush();
    return;
  }
  if (s.scheduled) return;
  s.scheduled = true;
  void (async () => {
    try {
      const { after } = await import("next/server");
      after(async () => {
        await flush();
      });
    } catch {
      await flush();
    }
  })();
}

/** One-table Database type — same reasoning as perf-db.types.ts: the empty
 * Views/Functions/Enums/CompositeTypes members and `Relationships` are
 * required or postgrest-js collapses the row type to `never`. */
type MonitorDatabase = {
  public: {
    Tables: {
      api_request_events: { Row: Row; Insert: Row; Update: Partial<Row>; Relationships: [] };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

let writer: ReturnType<typeof createClient<MonitorDatabase>> | null = null;

function writerClient() {
  // Untyped and bare on purpose: api_request_events is not in this repo's
  // generated types (its migration lives in the admin repo), and the plain
  // platform `fetch` keeps the write from being instrumented.
  writer ??= createClient<MonitorDatabase>(serverEnv.SUPABASE_URL, serverEnv.SUPABASE_SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: (input, init) => fetch(input, init) },
  });
  return writer;
}

export async function flush(): Promise<void> {
  const s = sink();
  s.scheduled = false;
  if (s.buffer.length === 0) return;
  const batch = s.buffer.splice(0, s.buffer.length);
  try {
    const { error } = await writerClient()
      .from("api_request_events")
      .upsert(batch, { onConflict: "request_id", ignoreDuplicates: true });
    if (error && process.env.NODE_ENV === "development") {
      console.warn(`[api monitor] could not persist ${batch.length} requests: ${error.message}`);
    }
  } catch {
    // Swallowed on purpose — see the file comment.
  }
}

function fingerprint(method: string, url: URL): string {
  const params = [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  const canonical = `${method} ${url.pathname}?${params.map(([k, v]) => `${k}=${v}`).join("&")}`;
  return createHash("sha256").update(canonical).digest("hex").slice(0, 12);
}

async function readParams(ctx: unknown): Promise<Record<string, string | string[] | undefined> | undefined> {
  if (!ctx || typeof ctx !== "object" || !("params" in ctx)) return undefined;
  try {
    return (await (ctx as { params: Promise<Record<string, string | string[] | undefined>> }).params) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Wraps a route handler. Signature-preserving, so Next's route typing and
 * `params` handling are untouched. */
export function withApiMonitoring<Req extends Request, A extends unknown[]>(
  handler: (request: Req, ...rest: A) => Promise<Response> | Response,
): (request: Req, ...rest: A) => Promise<Response> {
  return async (request, ...rest) => {
    if (!isApiMonitorEnabled()) return handler(request, ...rest);

    const started = performance.now();
    const headerId = request.headers.get(PERF_REQUEST_ID_HEADER);
    const requestId = isUuid(headerId) ? headerId : randomUUID();
    const store: Store = { organizationId: null };

    let status = 500;
    let thrown: unknown;
    let response: Response | undefined;
    try {
      response = await als.run(store, async () => handler(request, ...rest));
      status = response.status;
      try {
        response.headers.set("x-request-id", formatRequestId(requestId));
      } catch {
        // Immutable headers (a proxied fetch Response) — the id is optional.
      }
      return response;
    } catch (err) {
      thrown = err ?? new Error("thrown");
      throw err;
    } finally {
      const duration = performance.now() - started;
      // Everything below can throw; none of it may affect the response.
      void (async () => {
        try {
          const url = new URL(request.url);
          const params = await readParams(rest[0]);
          const organizationId =
            store.organizationId ?? (isUuid(params?.organizationId) ? (params?.organizationId as string) : null);
          const { type, message } = classifyError(thrown === undefined ? status : 500, thrown);
          const row: Row = {
            request_id: requestId,
            occurred_at: new Date().toISOString(),
            environment: resolveEnvironment(process.env.VERCEL_ENV, process.env.NODE_ENV),
            route: routePattern(url.pathname, params),
            method: request.method.slice(0, 10),
            status: thrown === undefined ? status : 500,
            duration_ms: Math.round(duration * 100) / 100,
            organization_id: organizationId,
            error_type: type,
            error_message: message,
            fingerprint: fingerprint(request.method, url),
          };
          if (row.status >= 500) {
            // Same id in the server log as in the admin panel, so a failure
            // can be traced from one to the other.
            console.error(`[api ${formatRequestId(requestId)}] ${row.method} ${row.route} -> ${row.status} in ${Math.round(duration)}ms${type ? ` (${type})` : ""}`);
          }
          enqueue(row);
        } catch {
          // Telemetry must never break a request.
        }
      })();
    }
  };
}
