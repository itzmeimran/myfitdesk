# Production loading audit — 6 October 2026

Production: https://www.myfitdesk.app (the apex redirects here). Supabase project: `clbphruocsqsmklmrloq`. Audited the supplied owner's Titans Arena account around 16:30–16:40 IST. The existing browser session was verified to belong to that account; the supplied credentials also authenticated successfully through the application's existing password-auth transport.

**Finding: intermittent slow navigation was observed, but its exact cause is not established.** One Overview transition was still showing Loading after approximately four seconds, then completed. A repeat reached the greeting in 725 ms. Most serial authenticated HTTP responses completed in 0.66–1.41 seconds. This supports variable latency rather than a consistently slow or unavailable application.

No business records, settings, migrations or deployments were intentionally changed. Ordinary authentication, automatic activity tracking and request telemetry may be recorded by the application. No messages, payments or exports were triggered. Plans was excluded from the HTTP audit because its page render calls an RPC that can create a default plan group. The password and session tokens were not written to audit artifacts.

## Measured responses

These are elapsed times from this computer to completion of a streamed HTTP response, including network travel. They do not measure first paint, full browser load, hydration or database execution time. The small sample is not a p95 benchmark, and the first sample is not proof of a serverless cold start.

| Route | First completed response | Repeat | First response headers |
| --- | ---: | ---: | ---: |
| Public login | 0.49–0.52 s | — | 0.48–0.51 s |
| Overview | 1.09 s; earlier 1.41 s | 1.29 s | 0.56 s; earlier 0.99 s |
| Members | 1.02 s | 0.91 s | 0.39 s |
| Transactions | 0.79 s | 0.74 s | 0.43 s |
| WhatsApp | 0.71 s | 0.66 s | 0.36 s |
| Settings | 0.39 s | — | 0.37 s |
| Financial Reports | 0.87 s | — | 0.29 s |
| Notifications | 0.75 s | — | 0.44 s |

All completed page responses returned HTTP 200 with Brotli compression; no checked server-error marker appeared. The public apex redirect took about 0.28 s in a separate curl sample. The observed Vercel region marker was `bom1::bom1`.

The first successful password-auth request took 2.21 s; the second took 0.49 s. This used `/api/mobile/auth/sign-in`, which invokes the same authentication policy as the web action. It is not a complete browser sign-in time.

One initial Members HTTP request ended with a connection reset. The following completed pass did not reproduce it. Its origin could be the client/network path or the upstream connection; it is not evidence of a confirmed production server error. Node's initial certificate-store error was resolved by using the Windows system CA store, without disabling certificate verification.

## Browser check

Settings showed the supplied account's email, confirming the session. Overview, Members, Transactions and Settings rendered successfully. Console warning/error inspection returned no entries during these checks.

Measured action-to-heading observations were 1.12 s for Settings → Members, 1.81 s for Overview → Transactions, and 0.73 s for a repeat Transactions → Overview. Another Overview navigation remained on the previous page with Loading after roughly four seconds and eventually completed. Its precise completion time was not captured. Browser timings include automation overhead and are not Lighthouse or Web Vitals measurements. The browser inspection interface did not expose Navigation/Resource Timing, so there is no request waterfall for the delayed transition.

## Assets and likely optimization targets

The Overview HTML directly referenced 17 JavaScript chunks and one stylesheet. All returned HTTP 200. Their separately measured compressed transfer total was **439,586 bytes (429 KiB)**, excluding images, fonts, later chunks and RSC traffic. Twelve assets were cache hits and six misses in the first asset sample; the slowest elapsed asset response was 0.66 s. The largest chunk was 155,175 compressed bytes (634,525 decoded bytes), and contains Supabase Auth code. This is a real first-load cost, but no device CPU profile proves it caused the four-second transition.

Current-checkout code review found these specific candidates. The deployed Git revision was not independently matched, so these are source findings rather than production query-trace findings:

1. **Load form code when its sheet opens.** `AddPaymentGlobalSheet` statically imports both `RecordPaymentForm` and the Add Member wizard, and is referenced by dashboard navigation. Defer those forms while keeping the trigger responsive. This may reduce initial client code; measure the production bundle delta before claiming a saving. See [AddPaymentGlobalSheet](../src/features/payments/components/AddPaymentGlobalSheet.tsx).
2. **Remove unnecessary serial waits on Overview.** The main stats component awaits an eleven-function batch, including membership-dues work, then awaits recent-activity enrichment before returning its cards. Split independent cards/activity into appropriate streaming boundaries and avoid recomputing shared membership data. The existing stats Suspense boundary already permits a skeleton; the remaining cost is when actual cards become available. See [Overview](../src/app/dashboard/page.tsx).
3. **Batch Transactions balance lookups.** After its initial data batch, Transactions loads member/subscription/receipt metadata, performs one `subscription_paid_minor` RPC per unique membership, then loads unresolved gateway events. Parallelize the independent gateway read and replace repeated balance RPCs with an RLS-safe aggregate where appropriate. Today's four payments limit this account's immediate fan-out, but larger page sizes increase it. See [Transactions](../src/app/dashboard/payments/page.tsx).
4. **Reduce Members work before pagination.** `listMembersWithStatus` reads up to 2,000 members, then their terms, and resolves every returned member's photo before the page applies filters and pagination. This account currently displays only 20 members, so this is primarily a scaling concern. Preserve derived-status correctness when moving pagination/filtering toward the database. See [member queries](../src/features/members/queries.ts) and [Members page](../src/app/dashboard/members/page.tsx).
5. **Reuse subscription data in the shared shell.** Session resolution already reads the subscription; `AutoPayPriceBanner` issues another subscription query for renewal-price fields. Include those fields in the first read and pass the result to the banner. Keep badge queries concurrent; that optimization is already present. See [dashboard layout](../src/app/dashboard/layout.tsx), [session context](../src/core/auth/get-session-context.ts) and [AutoPayPriceBanner](../src/features/billing/components/AutoPayPriceBanner.tsx).

## Existing telemetry and remaining uncertainty

A read-only query against the explicit production project found zero persisted `query_perf_events` during the preceding 24 hours. The newest 1,000 production `api_request_events` in that window contained zero HTTP 5xx responses. That table covers monitored route handlers, mainly background workers; it does not establish dashboard page latency. The slowest sampled queue-worker event was 5.85 s, which cannot be attributed to the browser transition.

The next diagnostic step is to correlate one slow production RSC/page request with server timing and its Supabase query spans, plus a browser performance trace on the affected device/network. That would distinguish server/query waiting, connection delay and client work. No tracing setting was enabled or paid monitoring service added during this audit.

Raw sanitized measurements: [JSON evidence](./prod-loading-measurements-2026-10-06.json). No historical before/after baseline or mobile CPU/throttled-network measurement is claimed.
