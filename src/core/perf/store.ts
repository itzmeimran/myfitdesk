import "server-only";
import { summarize, type PerfOverview } from "./aggregate";
import { getSpans } from "./collector";
import { isPerfPersistenceEnabled, flushPerfBuffer, perfWriterClient } from "./db-sink";
import type { SupabaseSpan } from "./types";

/**
 * The read side, for whatever renders the dashboard.
 *
 * Two sources, one shape. With PERF_PERSIST=1 the spans come from
 * query_perf_events, which is the only source that is meaningful in
 * production — on Vercel the next request may be served by a different
 * instance, so a process's own ring buffer shows an unrepresentative
 * slice. Without it, the ring buffer is the source, which is exactly what
 * is wanted in local development where there is one process and no reason
 * to write a row per query.
 */

export type PerfQuery = {
  /** How far back to look. Default: the last hour. */
  sinceMs?: number;
  /** Hard cap on spans pulled, newest first. Default 2000. */
  limit?: number;
  route?: string;
  requestId?: string;
  /** Only failed calls. */
  errorsOnly?: boolean;
};

export async function readSpans(query: PerfQuery = {}): Promise<SupabaseSpan[]> {
  const sinceMs = query.sinceMs ?? 60 * 60 * 1000;
  const limit = query.limit ?? 2000;
  const cutoff = Date.now() - sinceMs;

  if (!isPerfPersistenceEnabled()) {
    return getSpans()
      .filter((span) => span.startedAt >= cutoff)
      .filter((span) => (query.route ? span.route === query.route : true))
      .filter((span) => (query.requestId ? span.requestId === query.requestId : true))
      .filter((span) => (query.errorsOnly ? !span.ok : true))
      .slice(-limit);
  }

  // Anything still buffered would otherwise be missing from the very window
  // the caller is asking about — which is most of it, when the dashboard is
  // opened right after the requests being investigated.
  await flushPerfBuffer();

  let request = perfWriterClient()
    .from("query_perf_events")
    .select("*")
    .gte("started_at", new Date(cutoff).toISOString())
    .order("started_at", { ascending: false })
    .limit(limit);

  if (query.route) request = request.eq("route", query.route);
  if (query.requestId) request = request.eq("request_id", query.requestId);
  if (query.errorsOnly) request = request.eq("ok", false);

  const { data, error } = await request;
  if (error) throw new Error(`Could not read query_perf_events: ${error.message}`);

  return (data ?? []).map((row) => fromRow(row as unknown as Record<string, unknown>)).sort((a, b) => a.startedAt - b.startedAt);
}

export async function getPerfOverview(query: PerfQuery = {}): Promise<PerfOverview> {
  return summarize(await readSpans(query));
}

/** Which source the numbers came from — worth stating on the dashboard, so
 *  an empty in-memory view is never mistaken for "no traffic". */
export function perfSourceLabel(): "database" | "memory" {
  return isPerfPersistenceEnabled() ? "database" : "memory";
}

function fromRow(row: Record<string, unknown>): SupabaseSpan {
  return {
    id: String(row.span_id),
    requestId: (row.request_id as string | null) ?? null,
    route: (row.route as string | null) ?? null,
    seq: Number(row.seq ?? 0),
    client: row.client as SupabaseSpan["client"],
    api: row.api as SupabaseSpan["api"],
    operation: row.operation as SupabaseSpan["operation"],
    resource: String(row.resource),
    signature: String(row.signature),
    startedAt: new Date(String(row.started_at)).getTime(),
    durationMs: Number(row.duration_ms),
    ok: Boolean(row.ok),
    status: (row.status as number | null) ?? null,
    errorCode: (row.error_code as string | null) ?? null,
    errorMessage: (row.error_message as string | null) ?? null,
    rowCount: (row.row_count as number | null) ?? null,
    totalCount: (row.total_count as number | null) ?? null,
    bytes: (row.bytes as number | null) ?? null,
    columns: (row.columns as string | null) ?? null,
    embeds: (row.embeds as string[] | null) ?? [],
    filters: (row.filters as string[] | null) ?? [],
  };
}
