import "server-only";
import { createClient } from "@supabase/supabase-js";
import { serverEnv } from "@/core/config/server";
import type { PerfDatabase } from "./perf-db.types";
import type { SupabaseSpan } from "./types";

/**
 * Persists spans to `query_perf_events` so a dashboard can read them back.
 *
 * Needed because the in-memory ring buffer is per-process, and on Vercel
 * every request may be served by a different instance — a dashboard reading
 * its own process's buffer would show a near-empty, unrepresentative slice.
 *
 * Three things this has to get right:
 *  - It must not instrument itself. The writer below builds its own bare
 *    Supabase client with the platform `fetch`, not the instrumented one,
 *    or every insert would record a span, which would trigger another
 *    insert, forever.
 *  - It must not sit on the request's critical path. Spans are buffered and
 *    written in a batch, scheduled with `after()` so the response is sent
 *    first and the write happens while the function is still alive.
 *  - It must not be able to break a request. Every failure is swallowed;
 *    losing perf data is always preferable to failing the thing being
 *    measured.
 *
 * Off unless PERF_PERSIST=1. Writing a row per query roughly doubles this
 * app's write volume, which is a real cost to opt into deliberately rather
 * than something to leave on by default.
 */

const FLUSH_AT = 25;
const MAX_BUFFER = 500;

type SinkState = { buffer: SupabaseSpan[]; scheduled: boolean };

const GLOBAL_KEY = Symbol.for("fitdesk.perf.dbsink");

function state(): SinkState {
  const slot = globalThis as unknown as Record<symbol, SinkState | undefined>;
  const existing = slot[GLOBAL_KEY];
  if (existing) return existing;
  const created: SinkState = { buffer: [], scheduled: false };
  slot[GLOBAL_KEY] = created;
  return created;
}

export function isPerfPersistenceEnabled(): boolean {
  return process.env.PERF_PERSIST === "1";
}

export function databasePerfSink(span: SupabaseSpan): void {
  const s = state();
  s.buffer.push(span);
  // Under a burst, drop the oldest rather than grow without bound. The
  // dashboard is a sampling tool, not an audit log.
  if (s.buffer.length > MAX_BUFFER) s.buffer.splice(0, s.buffer.length - MAX_BUFFER);

  if (s.buffer.length >= FLUSH_AT) {
    void flushPerfBuffer();
    return;
  }
  if (s.scheduled) return;
  s.scheduled = true;
  scheduleFlush();
}

/**
 * `after()` runs the callback once the response has been sent but before
 * the serverless function is frozen — the same primitive the email module
 * uses to send without blocking. It throws outside a request scope (a
 * script, a cron tick), so that case falls back to flushing inline.
 */
function scheduleFlush(): void {
  void (async () => {
    try {
      const { after } = await import("next/server");
      after(async () => {
        await flushPerfBuffer();
      });
    } catch {
      await flushPerfBuffer();
    }
  })();
}

export async function flushPerfBuffer(): Promise<void> {
  const s = state();
  s.scheduled = false;
  if (s.buffer.length === 0) return;
  const batch = s.buffer.splice(0, s.buffer.length);

  try {
    const supabase = perfWriterClient();
    const { error } = await supabase.from("query_perf_events").insert(batch.map(toRow));
    if (error && process.env.NODE_ENV === "development") {
      console.warn(`[supabase perf] could not persist ${batch.length} spans: ${error.message}`);
    }
  } catch {
    // Swallowed on purpose — see the file comment.
  }
}

function toRow(span: SupabaseSpan) {
  return {
    span_id: span.id,
    request_id: span.requestId,
    route: span.route,
    seq: span.seq,
    client: span.client,
    api: span.api,
    operation: span.operation,
    resource: span.resource,
    signature: span.signature,
    started_at: new Date(span.startedAt).toISOString(),
    duration_ms: span.durationMs,
    ok: span.ok,
    status: span.status,
    error_code: span.errorCode,
    error_message: span.errorMessage,
    row_count: span.rowCount,
    total_count: span.totalCount,
    bytes: span.bytes,
    columns: span.columns,
    embeds: span.embeds,
    filters: span.filters,
  };
}

let writer: ReturnType<typeof createClient<PerfDatabase>> | null = null;

/** Also the dashboard's read client — see store.ts. */
export function perfWriterClient() {
  if (writer) return writer;
  writer = createClient<PerfDatabase>(serverEnv.SUPABASE_URL, serverEnv.SUPABASE_SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    // Explicitly the platform fetch. Handing this client the instrumented
    // one would make every insert record a span and recurse.
    global: { fetch: (input, init) => fetch(input, init) },
  });
  return writer;
}
