# Check CPU savings without waiting for the rolling total

The 6 October screenshot shows All Projects over Last 30 Days. The MyFitDesk
project accounts for 2h56m (90.7%); admin and deleted projects also contribute.
Old consumption stays in this rolling window until it ages out. Today's bar is
only a partial day. Neither is a fair before/after comparison yet.

## 1. Check idle calls over 30 minutes

1. In Vercel, select the **myfitdesk** project, then Observability → Functions.
   Look at the period after the new deployment became Ready. Keep production
   and dev activity separate wherever the available filters permit it.
2. Run `supabase/apply/0108_activity_check.sql` in the chosen Supabase project's
   SQL Editor. It is read-only and sends no messages. Use production
   `clbphruocsqsmklmrloq` or dev `pgedlnxuuelmtpmbkdwm` explicitly.
3. Choose a 30-minute quiet period with no due campaigns, owner schedules,
   pending retries or new messages. This applies to all gyms in that project,
   not just your browser. Closing your browser does not stop other gyms' work.
   Let any in-flight worker finish before starting the period.
4. At the end, rerun the snapshot and inspect Vercel invocation counts for:
   - `/api/cron/whatsapp-queue`
   - `/api/cron/whatsapp-campaigns`
   - `/api/cron/owner-whatsapp-automations`

Before: about 30 calls per route in 30 minutes, or 90 combined, even while idle.
After: zero calls for those routes while no work becomes due. The four recovery
checks in an hour run inside PostgreSQL; they do not invoke an empty Vercel
worker. SQL timer runs that only acknowledge an HTTP response also do not
represent new HTTP invocations. Use Vercel's counts to prove this, not cron run
counts or the absence of application log lines. Empty worker logs are deliberately
quiet. A snapshot confirms state at one instant, not the entire test interval.

## 2. Check work starts and stops

On dev, send one real test message to your own test recipient. Confirm it is
delivered, then that waiting/processing messages return to zero, the queue timer
deactivates and requests stop. Allow a minute for response bookkeeping. Retries,
batch continuation and real work can legitimately produce more than one worker
request, so do not require exactly one invocation per message.

For a future campaign, schedule a small campaign to consenting test recipients
10–15 minutes ahead. While waiting, campaign scans should not happen every
minute. Near its due time the campaign worker should run, messages should send,
and both lanes should become idle after completion. You already checked delivery;
this test adds the invocation-count check. Avoid a load test or repeated manual
cron calls: those create the CPU usage being measured.

## 3. Check dashboard calls

Open browser developer tools → Network → Fetch/XHR and clear the list. Leave
Notifications idle for five minutes: there should be no recurring server-page
refreshes without relevant data changes. Realtime's connection/heartbeats are
normal and are separate from a Vercel page render. During a burst, refreshes are
coalesced; hidden tabs defer refresh until visible again. Visiting Members should
not automatically fetch every visible member-detail page.

## 4. Measure actual Active CPU

Compare equal post-deployment and earlier time windows, such as one hour or
12 hours, with similar page visits and message volume. Record both invocation
counts and total Active CPU for each of the three worker routes. Compare the
whole project's CPU as well; other routes may dominate after idle calls stop.

| Metric | Earlier matched window | New matched window |
| --- | --- | --- |
| Queue invocations / Active CPU | | |
| Campaign invocations / Active CPU | | |
| Owner invocations / Active CPU | | |
| Whole project Active CPU | | |
| Messages sent / campaigns / page activity | | |

Reduction percentage = (earlier - new) / earlier × 100, when earlier is nonzero.
If the old detailed window has aged out, retain the supplied audit sample and
start saving daily readings now. The local API Performance monitor measures
request elapsed time and samples requests; it is not an exact billing ledger
and does not measure Vercel Active CPU. Waiting on external services and executing
code are different costs. Use Vercel's reported Active CPU for the CPU verdict.

No new migration, telemetry setting, paid feature or recurring monitor is needed
for these checks. Dashboard options depend on the available plan and retention.

Sources: [Vercel Observability Insights](https://vercel.com/docs/observability/insights),
[Function usage and pricing](https://vercel.com/docs/functions/usage-and-pricing).
