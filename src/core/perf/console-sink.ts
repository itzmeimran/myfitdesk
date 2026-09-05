import type { SupabaseSpan } from "./types";

/**
 * Prints one line per Supabase call to the server console. Isomorphic — in
 * the browser it prints to devtools, which is the only place a client-side
 * query is otherwise visible at all.
 *
 * Deliberately a single line rather than a grouped table: these interleave
 * with Next's own request logs, and a line that survives being interleaved
 * is more useful than a pretty one that doesn't.
 */
export function consolePerfSink(span: SupabaseSpan): void {
  const slow = span.durationMs >= 300;
  const marker = !span.ok ? "✗" : slow ? "!" : " ";
  const rows = span.rowCount === null ? "" : ` ${span.rowCount}r`;
  const where = span.route ? ` ${span.route}#${span.seq}` : "";
  const failure = span.ok ? "" : ` — ${span.errorCode ?? "error"}: ${span.errorMessage ?? ""}`;

  const line = `[supabase]${marker} ${span.durationMs.toFixed(0)}ms${rows} ${span.signature}${where}${failure}`;
  if (!span.ok) console.warn(line);
  else console.log(line);
}
