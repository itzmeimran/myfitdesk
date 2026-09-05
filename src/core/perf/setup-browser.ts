import { registerPerfSink } from "./collector";
import { consolePerfSink } from "./console-sink";

/**
 * Browser-side destinations. Console only — a client-side sink that posted
 * spans to an endpoint would be a public, unauthenticated write path, and
 * the browser makes far fewer Supabase calls than the server does in this
 * app (almost everything is fetched during the server render).
 *
 * Spans still accumulate in the in-memory ring buffer regardless, so
 * `window.__fitdeskPerf.spans()` works with no flag set.
 */
const GLOBAL_KEY = Symbol.for("fitdesk.perf.browserSinksInstalled");

export function ensureBrowserPerfSinks(): void {
  const slot = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (slot[GLOBAL_KEY]) return;
  slot[GLOBAL_KEY] = true;

  if (process.env.NEXT_PUBLIC_PERF_LOG === "console") registerPerfSink(consolePerfSink);
  exposeDevtoolsHandle();
}

/**
 * A console handle, so a slow interaction can be inspected from devtools
 * without adding UI: `__fitdeskPerf.summary()` for the rollup,
 * `__fitdeskPerf.spans()` for the raw calls.
 */
function exposeDevtoolsHandle(): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const [{ getSpans, clearSpans }, { summarize }] = await Promise.all([
        import("./collector"),
        import("./aggregate"),
      ]);
      (window as unknown as Record<string, unknown>).__fitdeskPerf = {
        spans: getSpans,
        summary: () => summarize(getSpans()),
        clear: clearSpans,
      };
    } catch {
      // Devtools convenience only.
    }
  })();
}
