# Supabase API performance tracing

Times every Supabase call the app makes, so slow screens can be diagnosed
from measurements rather than guesses. Nothing in `features/**` imports this
module — instrumentation is attached once, inside the three clients in
`src/core/db/`, so every existing query is covered without a single
call-site change.

## Where the measurement happens

At the `fetch` layer, not around the query builder. A PostgREST builder is a
lazy thenable and there is no single method that catches `.select()`,
`.rpc()`, `auth.*` and storage alike — but all of them bottom out in the
`fetch` the client was constructed with. One hook, complete coverage.

```
proxy.ts            stamps x-perf-request-id + x-perf-route on the request
  └─ server-client  ─┐
     browser-client  ├─ createInstrumentedFetch()  →  recordSpan()
     service-client ─┘                                   │
                                        ┌────────────────┴────────────────┐
                                   ring buffer                    registered sinks
                                  (always, 500)              console · database (0026)
```

`aggregate.ts` rolls spans up three ways — by query shape, by page request,
and overall — and `store.ts` serves that rollup from whichever source is
live. A dashboard renders `getPerfOverview()` and needs to know nothing
about where the numbers came from.

## What a span records, and what it never records

Timing, status, row counts, the tables touched, the columns selected, and
the *shape* of each filter. Never a filter value, a request body, or a
response body: `parse-request.ts` rewrites `phone=eq.+919812345678` to
`phone=eq.:str` and `id=eq.<uuid>` to `id=eq.:uuid` before a span is built.
That keeps the grouping key stable across calls with different arguments —
which is exactly what an aggregate view needs — while leaving nothing
personal in the record. The `query_perf_events` table is service-role-only
for the same reason row counts alone are a side channel (see the migration's
header, and `0025_financial_access.sql`).

## Grouping a page's queries

`requestId` is what turns a flat list into a waterfall. It cannot come from
AsyncLocalStorage: Next's App Router gives nothing that wraps an RSC render,
so no code in this app could reliably *enter* a scope covering a page's
queries. It travels in-band instead, as a request header set in `proxy.ts`
and read back with `headers()`, which works identically in Server
Components, Server Actions and Route Handlers.

`RequestStat.sequentialCount` is the number worth watching: calls that
overlapped nothing else in their request are the ones whose latency adds up.
That is precisely the shape of the problem the P1 pass fixed — five
sequential round trips before a page could begin its own work.

## Known gap

`proxy.ts` builds its own Supabase client inline for the session check, and
that one is **not** instrumented. It runs in the edge runtime, whose spans
would land in a separate process buffer with no sink attached, so tracing it
would cost something and surface nothing. Its cost is already visible in
Next's own `proxy.ts: Nms` timing on each dev-server request line.

## Flags

See `.env.example`. Capture is on in development and off in production
unless `NEXT_PUBLIC_PERF_TRACING=on`; `PERF_LOG=console` prints a line per
call; `PERF_PERSIST=1` writes to `query_perf_events` (needed for a
production dashboard, since a serverless instance's own ring buffer is an
unrepresentative slice). In the browser, `window.__fitdeskPerf.summary()`
works with no flag set.
