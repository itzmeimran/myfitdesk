/**
 * One measured Supabase HTTP call.
 *
 * Captured at the `fetch` layer (see instrumented-fetch.ts) rather than by
 * wrapping the query builder, because a PostgREST query builder is a lazy
 * thenable — there is no single method to hook that catches `.select()`,
 * `.rpc()`, `auth.*` and storage alike. Every one of those bottoms out in
 * the `fetch` the client was constructed with, so that is the one place
 * that sees them all, with no call-site changes anywhere in the app.
 *
 * Nothing here ever holds a filter *value*, a request body, or a response
 * body — see redactValue() in parse-request.ts. A span is safe to persist
 * and safe to show on a dashboard.
 */
export type SupabaseSpan = {
  id: string;
  /** Groups every span issued while serving one page request. Comes from
   *  the `x-perf-request-id` header proxy.ts stamps on the request; null
   *  for calls made outside a matched request (scripts, webhooks, client). */
  requestId: string | null;
  /** The pathname being served when this call was made, e.g. "/dashboard/members". */
  route: string | null;
  /** Position of this call within its request, 0-based. Consecutive
   *  numbers with non-overlapping time windows are the signature of
   *  sequential round trips — the exact problem the P1 pass fixed. */
  seq: number;
  /** Which of the three clients issued it (see src/core/db/). */
  client: SpanClient;
  api: SpanApi;
  operation: SpanOperation;
  /** Table name, RPC function name, or the auth/storage sub-path. */
  resource: string;
  /** Stable grouping key: same shape of query, different values. */
  signature: string;
  /** Epoch ms at which the request was issued. */
  startedAt: number;
  /** Time until response headers arrived. Body streaming is deliberately
   *  not included — it is the caller's own read, not the server's latency. */
  durationMs: number;
  ok: boolean;
  status: number | null;
  /** PostgREST error code (e.g. "42P01", "PGRST200") or "network". */
  errorCode: string | null;
  errorMessage: string | null;
  /** Rows returned, parsed from Content-Range. */
  rowCount: number | null;
  /** Total matching rows, present only when the caller asked for a count. */
  totalCount: number | null;
  /** Response Content-Length, when the server sent one. */
  bytes: number | null;
  /** The `select=` clause verbatim — column names only, never values. */
  columns: string | null;
  /** Embedded/joined resources parsed out of `select=`. */
  embeds: string[];
  /** `column=operator` pairs with every value replaced by its shape. */
  filters: string[];
};

export type SpanClient = "server" | "browser" | "service";

export type SpanApi = "rest" | "rpc" | "auth" | "storage" | "functions" | "realtime" | "other";

export type SpanOperation =
  | "select"
  | "count"
  | "insert"
  | "upsert"
  | "update"
  | "delete"
  | "rpc"
  | "auth"
  | "other";

/** Where completed spans go. Register with registerPerfSink(). */
export type PerfSink = (span: SupabaseSpan) => void;

/** Resolved once per call, by whichever client created the fetch. */
export type PerfContext = {
  requestId: string | null;
  route: string | null;
};
