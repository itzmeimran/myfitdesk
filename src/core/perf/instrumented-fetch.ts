import { nextSequence, isPerfTracingEnabled, recordSpan } from "./collector";
import { parseSupabaseRequest } from "./parse-request";
import type { PerfContext, SpanClient, SupabaseSpan } from "./types";

/**
 * Builds the `fetch` handed to a Supabase client, so that every call that
 * client makes is timed.
 *
 * Isomorphic on purpose — the browser client gets the same treatment as
 * the two server ones, which is what makes a single dashboard able to show
 * "every Supabase call this app makes" rather than only the ones that
 * happened to run on a server.
 *
 * Two invariants this file must never break:
 *  1. It must be transparent. Whatever fetch would have returned or thrown
 *     is returned or thrown unchanged; the response body is never consumed
 *     (only `clone()`d, and only on an error status).
 *  2. It must be unable to fail the call. Every measurement step is inside
 *     a try/catch — an instrumentation bug must not become an outage.
 */

export type InstrumentedFetchOptions = {
  client: SpanClient;
  /** Resolves the request this call belongs to. Server clients read it
   *  from the headers proxy.ts stamps; the browser client reads the URL. */
  getContext?: () => PerfContext | Promise<PerfContext>;
};

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function createInstrumentedFetch(options: InstrumentedFetchOptions): FetchFn {
  const base: FetchFn = (input, init) => fetch(input, init);

  return async function instrumentedFetch(input, init) {
    if (!isPerfTracingEnabled()) return base(input, init);

    let descriptor: { url: string; method: string; headers: Headers } | null = null;
    try {
      descriptor = describe(input, init);
    } catch {
      descriptor = null;
    }
    if (!descriptor) return base(input, init);

    let context: PerfContext = { requestId: null, route: null };
    try {
      if (options.getContext) context = await options.getContext();
    } catch {
      // No request scope (a script, a webhook, a background job). Fine —
      // the span is simply ungrouped.
    }

    const seq = nextSequence(context.requestId);
    const startedAt = Date.now();
    const start = now();

    try {
      const response = await base(input, init);
      const durationMs = now() - start;
      // Fire and forget: reading an error body must not delay the caller.
      void finalize({
        options,
        descriptor,
        context,
        seq,
        startedAt,
        durationMs,
        response,
      });
      return response;
    } catch (error) {
      const durationMs = now() - start;
      try {
        recordSpan(
          buildSpan({
            options,
            descriptor,
            context,
            seq,
            startedAt,
            durationMs,
            status: null,
            ok: false,
            errorCode: "network",
            errorMessage: error instanceof Error ? error.message : String(error),
            rowCount: null,
            totalCount: null,
            bytes: null,
          }),
        );
      } catch {
        // Ignore.
      }
      throw error;
    }
  };
}

type FinalizeInput = {
  options: InstrumentedFetchOptions;
  descriptor: { url: string; method: string; headers: Headers };
  context: PerfContext;
  seq: number;
  startedAt: number;
  durationMs: number;
  response: Response;
};

async function finalize(input: FinalizeInput): Promise<void> {
  const { response } = input;
  let errorCode: string | null = null;
  let errorMessage: string | null = null;

  if (!response.ok) {
    // clone() so the caller still receives an unread body. Only done on an
    // error status — cloning buffers, and there is no reason to pay that
    // on the successful path.
    try {
      const body = (await response.clone().json()) as {
        code?: unknown;
        message?: unknown;
        error?: unknown;
        error_description?: unknown;
      };
      errorCode = typeof body.code === "string" ? body.code : null;
      errorMessage =
        typeof body.message === "string"
          ? body.message
          : typeof body.error_description === "string"
            ? body.error_description
            : typeof body.error === "string"
              ? body.error
              : null;
    } catch {
      errorMessage = response.statusText || null;
    }
  }

  const { rowCount, totalCount } = parseContentRange(response.headers.get("content-range"));
  const lengthHeader = response.headers.get("content-length");

  try {
    recordSpan(
      buildSpan({
        ...input,
        status: response.status,
        ok: response.ok,
        errorCode,
        errorMessage,
        rowCount,
        totalCount,
        bytes: lengthHeader ? Number(lengthHeader) : null,
      }),
    );
  } catch {
    // Ignore.
  }
}

function buildSpan(
  input: Omit<FinalizeInput, "response"> & {
    status: number | null;
    ok: boolean;
    errorCode: string | null;
    errorMessage: string | null;
    rowCount: number | null;
    totalCount: number | null;
    bytes: number | null;
  },
): SupabaseSpan {
  const parsed = parseSupabaseRequest(
    input.descriptor.url,
    input.descriptor.method,
    input.descriptor.headers,
  );

  return {
    id: spanId(),
    requestId: input.context.requestId,
    route: input.context.route,
    seq: input.seq,
    client: input.options.client,
    api: parsed.api,
    operation: parsed.operation,
    resource: parsed.resource,
    signature: parsed.signature,
    startedAt: input.startedAt,
    durationMs: Math.round(input.durationMs * 100) / 100,
    ok: input.ok,
    status: input.status,
    errorCode: input.errorCode,
    // Truncated: a Postgres error can carry a very long hint, and this is
    // written to a log table on every failure.
    errorMessage: input.errorMessage ? input.errorMessage.slice(0, 500) : null,
    rowCount: input.rowCount,
    totalCount: input.totalCount,
    bytes: Number.isFinite(input.bytes) ? input.bytes : null,
    columns: parsed.columns,
    embeds: parsed.embeds,
    filters: parsed.filters,
  };
}

/** Supabase calls fetch both as (url, init) and, through some transports,
 *  with a Request. Normalise before anything reads it. */
function describe(
  input: RequestInfo | URL,
  init?: RequestInit,
): { url: string; method: string; headers: Headers } {
  if (typeof Request !== "undefined" && input instanceof Request) {
    return {
      url: input.url,
      method: init?.method ?? input.method,
      headers: new Headers(init?.headers ?? input.headers),
    };
  }
  return {
    url: typeof input === "string" ? input : input.toString(),
    method: init?.method ?? "GET",
    headers: new Headers(init?.headers ?? {}),
  };
}

// Content-Range is `0-24/573`, `0-24/<star>`, or `<star>/0` for an empty
// result, where <star> is a literal asterisk.
function parseContentRange(header: string | null): {
  rowCount: number | null;
  totalCount: number | null;
} {
  if (!header) return { rowCount: null, totalCount: null };
  const [range, total] = header.split("/");
  const totalCount = total && total !== "*" ? Number(total) : null;
  // A bare asterisk in the range half means no rows came back at all —
  // either the result was empty, or this was a HEAD count request, which
  // returns a total but never any rows. Both are genuinely zero rows
  // returned, not an unknown count.
  if (!range || range === "*") return { rowCount: 0, totalCount };
  const [from, to] = range.split("-").map(Number);
  const rowCount =
    Number.isFinite(from) && Number.isFinite(to) ? Math.max(0, to - from + 1) : null;
  return { rowCount, totalCount: Number.isFinite(totalCount) ? totalCount : null };
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function spanId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
