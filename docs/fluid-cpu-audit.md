# Fluid Active CPU audit — 6 October 2026

## Findings before implementation

Source audit covers application routes, cron SQL/apply scripts, queue producers,
claims, campaign expansion, webhooks, dashboard data loaders, authentication,
navigation, Realtime subscriptions, telemetry and frontend timers. Live
`cron.job` inspection was attempted with explicit production project
`clbphruocsqsmklmrloq`; the CLI returned `failed to initialise login role:
TransportError`. No live configuration or query plans are claimed as verified.

| Path | Current behavior / root cause | Proposed behavior |
| --- | --- | --- |
| `/api/cron/owner-whatsapp-automations` | Every minute; paginates all settings and loads owners, subscriptions, credits and activity for each 250-org page. Generates duplicate candidates throughout a 60-minute delivery window, logs empty scans and writes status. | Durable per-org daily due time; balance threshold events mark just that org due. Claim only due orgs. |
| `/api/cron/whatsapp-queue` | Every minute regardless of work; claim RPC, status upsert and optional telemetry. Per-send eligibility/credits/Meta checks; some are intentionally fresh. Rate-limited rows immediately requeue and can be reclaimed repeatedly in a mixed batch. | Commit-triggered, coalesced wake; arm retry / stale lease / backlog continuation timers. Cool down rate-limited rows. |
| `/api/cron/whatsapp-campaigns` | Every minute even with no scheduled campaigns. Claims 20 due campaigns, expands recipient/message rows in batches. | Shared timer armed for earliest campaign; wake only when due, including retry and interrupted expansion recovery. |
| `src/proxy.ts` | Broad negative matcher covers APIs, crons, webhooks, landing pages and many static extensions; creates auth client and calls getClaims for all. | Explicit protected/auth page matcher; API handlers keep their existing authentication. |
| `/dashboard/notifications` | No interval polling. Realtime changes refresh the full page; unread provider already adjusts the badge locally. The page also fetches gross/refunded revenue although it only uses the pending count. | Retain Realtime; coalesce refresh bursts, defer hidden-tab refresh, reuse the pending list's count instead of unrelated revenue queries. |
| Dashboard / Members / member detail / new member | Authenticated tenant-specific data must stay dynamic. Session lookup already uses React cache; server client request memoization and a 120s client router cache already exist. Visible Links can automatically prefetch many pages. | Disable automatic prefetch on shared navigation and high-volume member rows; retain explicit navigations and authorization. |
| `/dashboard/whatsapp` | Monthly overview transfers and aggregates up to 30,000 status rows in Node; bounded paginated scan, not an unbounded history scan. Realtime updates can repeatedly rerender during a campaign. | One RLS-scoped monthly aggregate RPC, verified against existing calculations with >30K rows; coalesced refresh bursts. |
| `/api/webhooks/whatsapp` | Signature verified; tenant/provider/callback lookups batched; per-event status writes preserve monotonic transitions. Signed callback data reconciles sends with lost Graph responses. | Retain signature, attribution and status ordering; status writes automatically rearm queue state through DB triggers. Delivery events do not create unrelated sends. |

### Scheduling locations

`vercel.json` only schedules daily reminders, recurring expenses and pending
subscription activation. WhatsApp jobs live in Supabase `pg_cron`: initially
0085, changed to GET/Vault by 0086/0087, then the latest source definition in
`20261001073045_whatsapp_cron_protection_bypass.sql` schedules all three every
minute. Earlier owner automation SQL used a 15-minute scan; the IST delivery
patch made it every minute to support arbitrary delivery times. Do not edit
these applied historical versions.

### Work classification

- Immediate member sends and payment receipts: already synchronous/`after()`;
  retain them. Receipt rows are inserted as processing before inline dispatch.
- Queue creation/manual retry/transient retry: event; next_attempt_at is a future
  timer; interrupted processing is a lease-expiry timer.
- Scheduled campaigns: future UTC instant from the IST UI; one shared timer,
  not one cron per campaign. Expansion remains separate from message dispatch.
- Owner daily brief: once per org per local day at configured delivery time.
- Owner platform subscription expiry and inactivity milestones: daily at that
  delivery time; existing eligibility and idempotency rules retained.
- Owner low credits: credit threshold/refill event; daily pass also reconciles.
- Owner subscription receipt: already payment-event-driven; retain it.
- Member expiry reminders: existing daily 04:00 IST discovery remains scheduled;
  enqueued messages wake delivery immediately.

### Query and CPU observations

Owner discovery already batches four related datasets rather than querying each
owner in a loop. Campaign expansion batches members/recipients/message inserts.
Queue sends intentionally query fresh member opt-outs, payment/expiry eligibility,
sender and credit state; removing these would risk incorrect sends/charges.
Bulk progress refresh aggregates recipients/messages after every outcome; this
can be expensive for large audiences and needs an independent transactional
counter review. Branch stats issue one revenue query per branch because their
time boundaries are independent. Overview scans membership terms to enforce
membership/group semantics; a database aggregation would need parity tests.
The only setInterval is payment receipt local countdown UI, not an HTTP poll.
Most router.refresh calls follow mutations. Public informational pages have no
force-dynamic declaration; caching private dashboard HTML across tenants is
inappropriate. Image resizing/receipt card generation are real CPU work; the
webhook's small status payload transformations are not the primary idle cost.
API/query telemetry is optional, buffered, and adds work when enabled; keep it
for rollout measurement and review its production retention separately.

## Proposed implementation and reliability

Use existing pg_cron, pg_net, Vault and durable queue tables. Private dispatch
rows serialize each lane and track HTTP request/response, retry backoff and next
wake. Triggers enqueue HTTP after transaction commit; many inserts coalesce
behind one in-flight request. The three existing job IDs become dynamically
armed timers; idle queue/campaign timers are disabled. A 15-minute SQL recovery
job checks durable state without unconditional HTTP. Partial due/lease indexes
keep scans away from sent history. Owner due rows use atomic claims and versioned
completion so edits during discovery are not lost. Service-only RPC permissions
and existing tenant checks remain enforced.

Unchanged: auth/RLS, tenant isolation, templates, credit rates/refunds, opt-outs,
payment flows, cron bearer authentication, daily member reminder rules, Meta
signature verification, callback reconciliation, message idempotency keys and
bounded attempts. No new external infrastructure or plan upgrade.

Risks: pg_net enqueue/response loss, worker termination, timer minute rounding,
deployment/migration ordering, a partial campaign expansion, and ambiguous Meta
acceptance. Preserve queued work, retry HTTP with capped backoff, reclaim expired
leases, avoid re-expanding already-created campaign messages, and use the signed
callback grace period. External Meta sending cannot promise mathematically
exactly-once delivery if both its response and webhook are permanently lost.

## Expected impact (estimate, not measured)

Three minute jobs: 4,320 invocations/day, 129,600/30 days, about 45.6% of the
reported 284K total if observation periods are comparable. The supplied 12-hour
CPU sample totals 78 seconds, or about 78 minutes/30 days. With 70–95% idle
executions eliminated, estimate 90,720–123,120 fewer invocations and 55–74 CPU
minutes saved/30 days. This does not eliminate CPU for real sends, retries or
page rendering. Against 187 minutes total, the modeled cron savings are about
29–40%, with proxy/navigation savings additional and unmeasured. Recheck the
same traffic window in Vercel after rollout; do not extrapolate all 3h7m away.

## Architecture

Before:
```
pg_cron every minute -> owner scan -----> queue
pg_cron every minute -> campaign scan --> queue
pg_cron every minute -> queue scan -----> Meta
every request -> session proxy -> route
Realtime burst -> repeated full dashboard refreshes
```

After:
```
committed queue insert/retry -> coalesced DB dispatch -> existing worker -> Meta
future campaign/retry/lease -> earliest due timer ----> existing worker
owner configured daily time -> due orgs -> discovery -> queue wake
credit threshold event -----> due org  -> discovery -> queue wake
SQL recovery every 15 min --> durable checks -> HTTP only when work needs it
protected/auth page request -> session proxy -> route
Realtime burst -> coalesced visible-page refresh
```
## Implemented and verified locally

Migration `0108_whatsapp_event_dispatch.sql` implements private dispatch/due
records, commit-triggered wakes, one earliest-due timer per lane, partial indexes,
15-minute SQL-only recovery, versioned owner discovery claims, atomic campaign
publication, interrupted expansion recovery and the monthly aggregate RPC.
Campaign cancellation locks the run before scanning recipients/messages so it
serializes with publication. Campaign preparation failures stop after eight attempts with 1/2/4/8/16/30-minute
backoff; waiting for an active audience campaign does not consume that budget.
Queue preflight retries now honor max_attempts; rate/credit-blocked rows get a
cooldown; the queue route stops starting sends at 240s and releases unattempted
claimed rows. Manual retries compare status and lease atomically, preserve all
origin metadata, and respect the 15-minute callback grace period.

The owner worker batches only claimed org IDs (daily vs credit-event groups).
Dashboard shared links and member rows stop automatic prefetch. Realtime still
refreshes on events, at most once per five seconds while visible; hidden tabs
refresh once on return. Notifications omit unrelated monthly payment scans.
Queue health uses the actual due time of waiting tenant jobs, so idle workers,
future schedules and retry cooldowns do not appear as outages; another tenant's
worker activity cannot hide stalled jobs.
No owner-facing diagnostics were added.

Typecheck and lint passed for changed application files. Existing checks passed:
35 queue/credit tests, 53 automatic notification/receipt tests, owner automation
edge matrix and daily brief calculations, and 53 overview tests. New SQL tests
execute PL/pgSQL in PGlite with fixture pg_cron/pg_net/Vault: idle shutdown,
bulk wake coalescing, future timing, retries, missing configuration, lost HTTP
responses, owner claim tokens/generations, atomic expansion rollback, bounded
campaign retries, legacy interrupted expansion, permissions and RLS. Monthly
totals match the current TypeScript aggregator with >31,000 rows. The installed
Next matcher test verifies auth/protected routes and excluded API/static routes.
These are local checks, not live Meta delivery or remote concurrency/load tests.

The accompanying Add Payment work passed 51 form checks, 21 payment/renewal flow
checks and 27 renewal placement checks. Four stale fixed-day expectations were
updated to the existing calendar-month rule; no application date behavior changed.
The payment flow command preloads Supabase dependencies before test hooks to
avoid the installed Node 22 CommonJS/ESM loader error. Payment forms need no new
database migration.

## Rollout and testing checklist

The database migration has not been applied to either remote database in this
task. The CLI live read failed with a transport error. Apply the migration only
after the updated code is deployed; new routes fall back to the old behavior
when the RPCs are missing. Start on dev (`pgedlnxuuelmtpmbkdwm`,
`https://dev.myfitdesk.app`); verify the following before a production rollout
(`clbphruocsqsmklmrloq`, direct worker origin `https://www.myfitdesk.app`).
Git delivery for this repository must target `dev`, never `main`.

Only one new migration is needed for this change: `0108_combined.sql` (identical
to `0108_whatsapp_event_dispatch.sql`). Run one of those copies once, then run
`0108_verify.sql`, which is read-only. Rollback and resume are operational
alternatives, not additional steps in the normal installation.

1. Deploy the code, apply `supabase/apply/0108_combined.sql` to the explicitly
   chosen project, then run read-only `supabase/apply/0108_verify.sql`. Verify
   Vault **presence** without printing values. Keep the existing cron secret
   and dev automation bypass token.
2. Send an immediate single message and record a real payment receipt; each
   sends once with correct credit use and delivered/read history. Inline
   receipts must not cause a competing immediate queue worker.
3. Schedule a campaign for a known IST minute; confirm its timer targets that
   minute and delivery begins then, within cron minute/network tolerance.
   Cancel and reschedule another campaign and confirm no early/old-time send.
4. Exercise member expiry reminders (daily 04:00 IST) and owner brief,
   subscription-expiry, inactivity and low-credit milestones. Owner reminders
   still respect their existing one-hour delivery window; prolonged outages
   outside it can skip that day's reminder under the unchanged rules. Owner
   daily rows retain the next scheduled day; threshold events target one org.
5. Simulate a transient Meta failure, rate limit and a permanent failure.
   Confirm backoff, max_attempts, refunds and manual retry; an outage preparing
   a campaign must eventually show an actionable failure instead of retrying
   every minute indefinitely.
6. Invoke workers concurrently and click retry from two tabs. Each item is
   claimed once. Terminate a worker after a claim; verify lease recovery.
   Replay a signed delivery webhook and verify monotonic status, one charge,
   no duplicate send, and reconciliation of an accepted send with lost response.
7. Test a cancelled campaign during expansion and an interrupted expansion;
   no duplicate audience publication. Simulate HTTP wake loss or 401/500;
   inspect sanitized dispatch state for backoff and eventual SQL recovery.
8. Use two organizations and staff/trainer/owner accounts. Cross-org retry IDs
   must fail. Owner/campaign claim RPCs must reject authenticated/anon callers;
   the statistics RPC must return only RLS-visible rows. Unauthenticated page
   redirects and each API's independent bearer/signature/session auth remain valid.
9. Compare monthly WhatsApp totals/history, open Notifications during a burst,
   hide/restore the tab and mark notifications read. Badges update locally;
   visible feeds update without interval polling or hidden-tab request storms.
10. With queue/campaigns idle, their timers deactivate, no empty Vercel requests
    occur, and the recovery job runs SQL only. Confirm worker logs contain
    jobsFound/jobsProcessed/failed/executionTimeMs only for real work.
11. Compare Vercel invocations and Active CPU over matched 12/24-hour traffic
    windows, then the rolling 30 days. Capture per-route figures; successful
    queue sends, tenant count and campaign volume must also be comparable.

Run local focused checks with `npm run test:whatsapp-dispatch`,
`npm run test:whatsapp`, `npm run test:whatsapp-auto`,
`npm run test:whatsapp-owner`, `npm run test:whatsapp-overview`,
and `npm run typecheck`. Comprehensive release testing remains a separate
checkpoint per repository preference.

If event dispatch needs operational rollback, use
`supabase/apply/0108_rollback_dispatch.sql`; it restores prior polling and the
authenticated owner's full-scan path while retaining data/RPCs/history.
`supabase/apply/0108_resume_dispatch.sql` resumes events without rerunning the
migration. Do not apply both schedulers in separate projects against one origin.

Supabase documents [Cron](https://supabase.com/docs/guides/cron) and
[pg_net](https://supabase.com/docs/guides/database/extensions/pg_net), including
HTTP starting after commit. The changelog index was checked for relevant
breaking changes. Live advisor/query-plan verification remains unperformed.
