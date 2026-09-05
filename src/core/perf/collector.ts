import type { PerfSink, SupabaseSpan } from "./types";

/**
 * Isomorphic. Runs in the browser bundle, in the Node server runtime, and
 * in scripts — so nothing here may import `server-only`, `next/headers`,
 * or `node:*`.
 *
 * State is hung off globalThis rather than kept in module scope because
 * Next bundles the same module more than once (server components, route
 * handlers, and the client bundle each get a copy). Without the shared
 * slot, a dashboard route handler would read an empty buffer while the
 * page render was filling a different one.
 */

const RING_CAPACITY = 500;

type PerfState = {
  enabled: boolean;
  ring: SupabaseSpan[];
  cursor: number;
  sinks: Set<PerfSink>;
  /** Next sequence number per request id, so spans within one page render
   *  can be ordered and read as a waterfall. */
  seq: Map<string, number>;
  /** Sequence for calls with no request id (scripts, webhooks, browser). */
  looseSeq: number;
};

const GLOBAL_KEY = Symbol.for("fitdesk.perf.state");

function state(): PerfState {
  const slot = globalThis as unknown as Record<symbol, PerfState | undefined>;
  const existing = slot[GLOBAL_KEY];
  if (existing) return existing;
  const created: PerfState = {
    enabled: defaultEnabled(),
    ring: [],
    cursor: 0,
    sinks: new Set(),
    seq: new Map(),
    looseSeq: 0,
  };
  slot[GLOBAL_KEY] = created;
  return created;
}

/**
 * On in development, off in production unless explicitly switched on. The
 * var must be NEXT_PUBLIC_ so the browser client honours the same switch —
 * a value only the server can read would silently leave half the calls
 * untraced.
 *
 * Values: "on" | "off". Unset falls back to the NODE_ENV default.
 */
function defaultEnabled(): boolean {
  const flag = process.env.NEXT_PUBLIC_PERF_TRACING;
  if (flag === "on") return true;
  if (flag === "off") return false;
  return process.env.NODE_ENV === "development";
}

export function isPerfTracingEnabled(): boolean {
  return state().enabled;
}

/** Turn tracing on or off at runtime (used by tests and by scripts that
 *  want to measure a specific stretch of work). */
export function setPerfTracingEnabled(enabled: boolean): void {
  state().enabled = enabled;
}

/**
 * Claims the next position for a call about to be issued. Called *before*
 * the request goes out so that concurrent calls in one request still get
 * distinct, issue-ordered numbers — which is what makes "these four ran
 * one after another" distinguishable from "these four ran in parallel"
 * when combined with startedAt/durationMs.
 */
export function nextSequence(requestId: string | null): number {
  const s = state();
  if (!requestId) {
    s.looseSeq += 1;
    return s.looseSeq - 1;
  }
  const current = s.seq.get(requestId) ?? 0;
  s.seq.set(requestId, current + 1);
  // Bounded: one entry per in-flight request, evicted oldest-first. A
  // Map preserves insertion order, so the first key is the oldest.
  if (s.seq.size > 200) {
    const oldest = s.seq.keys().next();
    if (!oldest.done) s.seq.delete(oldest.value);
  }
  return current;
}

/** Records a completed span. Never throws — instrumentation must not be
 *  able to fail a query it is only watching. */
export function recordSpan(span: SupabaseSpan): void {
  const s = state();
  try {
    if (s.ring.length < RING_CAPACITY) {
      s.ring.push(span);
    } else {
      s.ring[s.cursor] = span;
    }
    s.cursor = (s.cursor + 1) % RING_CAPACITY;

    for (const sink of s.sinks) {
      try {
        sink(span);
      } catch {
        // A broken sink must not take down the others, or the request.
      }
    }
  } catch {
    // Ignore.
  }
}

/**
 * Adds a destination for spans (console in dev, the database in
 * production, an SSE stream for a live dashboard). Returns an unsubscribe.
 */
export function registerPerfSink(sink: PerfSink): () => void {
  const s = state();
  s.sinks.add(sink);
  return () => s.sinks.delete(sink);
}

/** Every span still in the buffer, oldest first. */
export function getSpans(): SupabaseSpan[] {
  const s = state();
  if (s.ring.length < RING_CAPACITY) return [...s.ring];
  return [...s.ring.slice(s.cursor), ...s.ring.slice(0, s.cursor)];
}

export function clearSpans(): void {
  const s = state();
  s.ring = [];
  s.cursor = 0;
  s.seq.clear();
  s.looseSeq = 0;
}

export const PERF_RING_CAPACITY = RING_CAPACITY;
