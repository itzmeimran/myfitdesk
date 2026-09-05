import type { SupabaseSpan } from "./types";

/**
 * Rolls raw spans up into the three views a performance dashboard actually
 * needs. Isomorphic and pure — it works the same over the in-memory ring
 * buffer (dev) and over rows read back out of query_perf_events (prod), so
 * the dashboard has one shape to render regardless of where the data came
 * from.
 */

export type QueryStat = {
  signature: string;
  resource: string;
  operation: string;
  count: number;
  errorCount: number;
  totalMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  /** Rows returned per call, averaged. A high value next to a high avgMs is
   *  a payload problem; a low one is a latency or index problem. */
  avgRows: number | null;
};

export type RequestStat = {
  requestId: string;
  route: string | null;
  startedAt: number;
  /** Wall time from the first call issued to the last one completing. */
  spanMs: number;
  /** Sum of every call's duration. Much larger than spanMs means the calls
   *  ran sequentially; close to spanMs means they overlapped. */
  totalMs: number;
  queryCount: number;
  errorCount: number;
  /** How many of the calls were issued while nothing else was in flight.
   *  This is the number the P1 pass was really chasing: five sequential
   *  round trips before a page could start work. */
  sequentialCount: number;
  spans: SupabaseSpan[];
};

export type PerfOverview = {
  from: number | null;
  to: number | null;
  totalQueries: number;
  errorCount: number;
  avgMs: number;
  p95Ms: number;
  slowest: SupabaseSpan[];
  byQuery: QueryStat[];
  byRequest: RequestStat[];
};

export function summarize(spans: SupabaseSpan[], options?: { slowestLimit?: number }): PerfOverview {
  const slowestLimit = options?.slowestLimit ?? 20;
  if (spans.length === 0) {
    return {
      from: null,
      to: null,
      totalQueries: 0,
      errorCount: 0,
      avgMs: 0,
      p95Ms: 0,
      slowest: [],
      byQuery: [],
      byRequest: [],
    };
  }

  const durations = spans.map((s) => s.durationMs).sort((a, b) => a - b);
  const total = durations.reduce((sum, d) => sum + d, 0);

  return {
    from: Math.min(...spans.map((s) => s.startedAt)),
    to: Math.max(...spans.map((s) => s.startedAt + s.durationMs)),
    totalQueries: spans.length,
    errorCount: spans.filter((s) => !s.ok).length,
    avgMs: round(total / spans.length),
    p95Ms: percentile(durations, 0.95),
    slowest: [...spans].sort((a, b) => b.durationMs - a.durationMs).slice(0, slowestLimit),
    byQuery: groupByQuery(spans),
    byRequest: groupByRequest(spans),
  };
}

export function groupByQuery(spans: SupabaseSpan[]): QueryStat[] {
  const groups = new Map<string, SupabaseSpan[]>();
  for (const span of spans) {
    const bucket = groups.get(span.signature);
    if (bucket) bucket.push(span);
    else groups.set(span.signature, [span]);
  }

  const stats: QueryStat[] = [];
  for (const [signature, group] of groups) {
    const durations = group.map((s) => s.durationMs).sort((a, b) => a - b);
    const totalMs = durations.reduce((sum, d) => sum + d, 0);
    const withRows = group.filter((s) => s.rowCount !== null);
    stats.push({
      signature,
      resource: group[0].resource,
      operation: group[0].operation,
      count: group.length,
      errorCount: group.filter((s) => !s.ok).length,
      totalMs: round(totalMs),
      avgMs: round(totalMs / group.length),
      p50Ms: percentile(durations, 0.5),
      p95Ms: percentile(durations, 0.95),
      maxMs: round(durations[durations.length - 1]),
      avgRows: withRows.length
        ? round(withRows.reduce((sum, s) => sum + (s.rowCount ?? 0), 0) / withRows.length)
        : null,
    });
  }

  // Ordered by total time, not by average: the query worth fixing first is
  // usually a fast one called forty times, not a slow one called once.
  return stats.sort((a, b) => b.totalMs - a.totalMs);
}

export function groupByRequest(spans: SupabaseSpan[]): RequestStat[] {
  const groups = new Map<string, SupabaseSpan[]>();
  for (const span of spans) {
    if (!span.requestId) continue;
    const bucket = groups.get(span.requestId);
    if (bucket) bucket.push(span);
    else groups.set(span.requestId, [span]);
  }

  const stats: RequestStat[] = [];
  for (const [requestId, group] of groups) {
    group.sort((a, b) => a.seq - b.seq);
    const startedAt = Math.min(...group.map((s) => s.startedAt));
    const endedAt = Math.max(...group.map((s) => s.startedAt + s.durationMs));
    stats.push({
      requestId,
      route: group.find((s) => s.route)?.route ?? null,
      startedAt,
      spanMs: round(endedAt - startedAt),
      totalMs: round(group.reduce((sum, s) => sum + s.durationMs, 0)),
      queryCount: group.length,
      errorCount: group.filter((s) => !s.ok).length,
      sequentialCount: countSequential(group),
      spans: group,
    });
  }

  return stats.sort((a, b) => b.startedAt - a.startedAt);
}

/** A call is sequential when no other call in the same request overlapped
 *  its time window. Those are the ones whose latency adds up. */
function countSequential(group: SupabaseSpan[]): number {
  return group.filter((span) => {
    const start = span.startedAt;
    const end = span.startedAt + span.durationMs;
    return !group.some(
      (other) =>
        other.id !== span.id && other.startedAt < end && other.startedAt + other.durationMs > start,
    );
  }).length;
}

function percentile(sortedAscending: number[], p: number): number {
  if (sortedAscending.length === 0) return 0;
  const index = Math.min(
    sortedAscending.length - 1,
    Math.ceil(p * sortedAscending.length) - 1,
  );
  return round(sortedAscending[Math.max(0, index)]);
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
