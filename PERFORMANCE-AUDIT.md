# MyFitDesk performance audit — 2026-09-30 (read-only)

Nothing was changed: no code, schema, RLS, indexes, routes or config. Database work was
`SELECT` / `EXPLAIN ANALYZE` inside rolled-back transactions plus Supabase log/advisor reads,
against **Prod (`clbphruocsqsmklmrloq`)**.

Every claim is tagged: **[MEASURED]** = observed in logs/DB this session, **[CODE]** = read in the
source, **[INFERRED]** = follows from the above but not directly observed, **[UNVERIFIED]** = could
not be checked from here (says what would check it).

---

## 0. The headline finding

**The database is not slow. The time is going to round trips.**

| Layer | Evidence | Verdict |
| --- | --- | --- |
| Postgres execution | Mean statement time **3.5 ms** over 669k statements (`pg_stat_statements`). PostgREST app queries 2.8–4.2 ms. A representative RLS join over `member_subscriptions ⨝ members` ran in **6.3 ms** (12 ms planning). Prod holds **27 members, 31 payments, 30 subscriptions, 86 notifications**. **[MEASURED]** | ~0 of the user's wait |
| PostgREST request, gateway → origin | `response.origin_time` for `/rest/v1/*` calls made by the Next server: **min 188 ms, p50 279 ms, p95 829 ms**; per-table averages 290–450 ms, for queries that execute in ≈3 ms. **[MEASURED]** | **~280 ms of pure round trip per Supabase call** |
| Where those calls come from | Every server-side call is served by Cloudflare colo **IAD** (US East), country **US** (11,671 of ~11.8k calls in 24 h). No `regions`/`preferredRegion` anywhere in the repo or `vercel.json`, so Vercel functions use the default (iad1). **[MEASURED + CODE]** | Functions run in US East |
| Where users are | Browser traffic in the logs is country **IN**. **[MEASURED]** | Users are ~250–300 ms from the functions |
| Where the DB is | Not visible from here. A 188 ms *minimum* for a 3 ms query means the DB is **not** in US-East (same-region would be ~10–30 ms); `plan.md` planned `ap-south-1`. **[INFERRED — verify: Supabase → Project Settings → Infrastructure, and Vercel → Settings → Functions → Region]** | Likely Vercel-US ↔ Supabase-Asia |

So each sequential Supabase call costs ~280 ms regardless of how cheap the query is, and the app
has many *sequential* calls per screen. That, not query cost, is what a user feels today.

Second measured problem, separate from the above: **browser-side auth token refreshes from India
are very slow and sometimes fail** (section 4).

---

## 1. Request waterfalls (what happens after a click)

Round-trip (RT) counts are from reading the code; the ~280 ms/RT figure is measured.
Wall-time figures are **estimates** (RT × 280–350 ms), not measurements — there is no Vercel/Web
Vitals access in this session and the app's own tracer is off in Prod (`query_perf_events` = 0 rows).

### Every dashboard navigation (shared)
```
browser ──(~250-300ms India→iad1)──► Vercel function
proxy.ts            getClaims()  local JWT check           (0 RT; JWKS fetched once per cold instance, avg 202 ms)
layout + page       getSessionContext()  (React cache → shared)
  RT1               staff_memberships⨝organizations | branches | organization_subscriptions⨝platform_packages | user_preferences   (4 in parallel — good)
layout              RT2  rpc unread_notification_count
                    RT3  rpc report_category_badges          ← awaited AFTER RT2, independent of it
```
`layout.tsx:70-84`. RT2 and RT3 are independent but awaited one after the other. **[CODE]**

### Overview (`/dashboard`)
```
RT1  session
RT2─ Promise.all of 10 loaders, critical path = the longest chain:
      getExpiringSoon          3 sequential queries (subs → same-member terms → members)   dashboard/queries.ts:435-491
      getOverviewAlertData     inventory | leads×2 | whatsapp integration | credits | resolveWhatsAppSender
                               (sender = integration read, then loadWhatsAppSecret = 2 sequential)
      getOverviewStats / getLapsedSummary / getBranchStrip → each calls fetchScopedTerms
RT5  buildOverviewActivity     runs AFTER the batch (activity.ts:68,87,133,140):
      resolveNotificationLinks → loadPaymentEnrichment: payments → members (2 sequential)
```
≈ **7 sequential RTs ≈ 2–2.5 s of server time** before the first byte the user can use, plus the
India↔US hop. `OverviewStats` is inside a Suspense boundary, but the boundary only shows a skeleton;
the data is still that serial. **[CODE, estimate]**

### Members (`/dashboard/members`)
```
RT1 session
RT2 listMembersWithStatus: members (limit 2000) → THEN member_subscriptions .in("member_id", [all ids])   (2 sequential)
    ∥ getBranchStats (re-scans all terms again + payments)
    ∥ listOutstandingDues(limit 2000)
    ∥ countDeletedMembers
```
≈ 3–4 RT. Page size is 6 rows, but all members are fetched, status-derived and sorted in JS, then
sliced (`members/page.tsx:164-190`). Every search keystroke (debounced 300 ms) is a full server
re-render of all of this. **[CODE]**

### Member details
```
RT1 session → RT2 getMemberById → (avatar/id-card URL: local) → RT3 batch of 8 (getMemberPaymentContext has its own chain)
→ product images → RT4+ resolveAutoNotificationState ∥ listAutoReceiptStatuses   ← a SECOND stage
```
≥ **6 sequential RTs.** `getMemberById`, the 8-query batch and the auto-notification lookups are
independent of each other except that `listAutoReceiptStatuses` needs the payment ids.
`members/[memberId]/page.tsx:78-269`. **[CODE]**

### Payments
```
RT1 session → RT2 batch(list, revenue, staff directory, gateway) → RT3 members ∥ subscriptions ∥ auto-notification
→ RT4 one subscription_paid_minor RPC PER subscription on the page   (N+1, parallel but N calls)
```
`payments/page.tsx:113-184`. Prod logs show 381 `subscription_paid_minor` calls in 24 h. **[CODE + MEASURED]**

### Financial Reports
`loadFinancialReport()` (a paginated scan of payments for the period + comparison period) runs for
**every** report, including the 17 that don't use it, and **then** `getReportView` runs its own
queries afterwards (`reports/page.tsx:87` then `:167`). Two serial stages, the first one wasted for
non-Revenue reports. **[CODE]**

### WhatsApp
`OverviewTab` runs an 8-way `Promise.all` and then `getWhatsAppQueueBacklog` afterwards
(`OverviewTab.tsx:32-47`). `whatsapp_platform_status` was requested **1,581 times in 24 h**, the
busiest REST path, mostly from the once-a-minute crons plus page loads. **[CODE + MEASURED]**

### Leads / Inventory / Expenses
Single `Promise.all` batches after the session (good). Inventory adds one serial step
(`getProductImageUrls`, a local presign). No problem found at current data volumes. **[CODE]**

---

## 2. Critical problems (can cause noticeable delay today)

### C1 — Sequential round-trip chains, each RT costing ~280 ms
- **Where:** every screen in section 1; worst are Member details (≥6 RT), Overview (~7 RT), Reports (2 stages), Payments (4 stages).
- **What:** independent queries awaited one after another, or dependent stages that could start earlier.
- **Why slow:** the DB itself takes ~3 ms; each hop pays the ~190–280 ms gateway/origin round trip.
- **Impact:** high. Removing one avoidable RT saves ~0.3 s. Realistic target: Overview and Member details from ~2–3 s server time to ~1–1.2 s.
- **Fix:** (a) layout: run `countUnreadNotifications` and `getReportCategoryBadges` in one `Promise.all` (saves 1 RT on *every* page). (b) Member details: start `getMemberById`, the 8-way batch and `resolveAutoNotificationState` together; only `listAutoReceiptStatuses` waits on payments. (c) Overview: fold `buildOverviewActivity`'s payment/member lookups into the notification query (or one RPC), and collapse `getExpiringSoon`'s 3 queries into one RPC. (d) Payments: replace N `subscription_paid_minor` calls with one set-returning RPC.
- **Risk:** low to medium. Pure re-ordering is low risk; RPC consolidation needs a migration and role/RLS review (`subscription_paid_minor` is already gated by 0093).

### C2 — Function region vs users vs database
- **Where:** no region set (`vercel.json`, `next.config.ts`), Vercel default iad1.
- **What:** the server runs in US East; users are in India; the DB appears to be neither (188 ms floor).
- **Why slow:** two long hops multiplied by C1's chain length: browser→function once, function→DB ~7 times.
- **Impact:** potentially the single biggest lever, and one the code cannot fix. If the DB is in Mumbai, moving Vercel functions to `bom1` turns ~280 ms per call into ~10–30 ms: a 7-RT page drops by ~1.5–2 s.
- **Fix:** confirm both regions (see section 0), then set the function region next to the DB (`"regions": ["bom1"]` in `vercel.json`, Pro plan feature on some plans — check). **[UNVERIFIED until the two regions are read off the dashboards]**
- **Risk:** low code risk. Watch the once-a-minute crons and webhooks: they'd move too, which is fine.

### C3 — Browser-side auth token refresh is slow and fails from India
- **Measured (24 h, `/auth/v1/token`):** refresh from **IN: 26 calls, avg 6.5 s, max 50 s**; **3 × HTTP 525 (55 s)**, **1 × 500 (29 s)**; refresh from the US server: 51 calls, avg 531 ms. 9 refreshes returned 400 and `sb_auth_refresh_token_reuse` appears 15 times.
- **What:** the browser Supabase client (needed by Realtime) refreshes tokens straight to the Auth origin; those calls, not the app's, are the slow ones. A 525 is Cloudflare failing its TLS handshake to the origin.
- **Why it matters:** a page can appear to hang or bounce to login while a refresh stalls; the reuse warnings indicate the browser and the server both rotating the same refresh token.
- **Impact:** intermittent, severe (5–60 s stalls) for exactly the users complaining. Small sample (30 calls), so treat the size as indicative.
- **Fix to investigate:** whether the Auth origin is region-mismatched or throttled on this compute tier; whether the browser should refresh at all (server-only refresh + passing the token to Realtime).
- **Risk:** medium (auth flow). Do not change without a plan.

### C4 — The layout does avoidable work on every navigation
- **Where:** `dashboard/layout.tsx:70-84`.
- **What:** two independent RPCs in series (see C1a); the whole layout is awaited before it can stream (a layout that reads cookies blocks navigation, per Next's `loading.md`).
- **Impact:** ~0.3 s on every screen. **Fix/Risk:** as C1a, low.

---

## 3. Scaling problems (fine for one small gym, bad at 100+)

| # | Where | What / evidence | Recommended fix | Risk |
| --- | --- | --- | --- | --- |
| S1 | RLS helpers `app.current_user_org_ids()` / `current_user_branch_ids()` (`STABLE SECURITY DEFINER`) used as `col = ANY(fn())` in `members`, `member_subscriptions`, `payments`, `branches`, `notifications`… | `EXPLAIN` shows them in the **per-row Filter** of the `members` scan (`loops=17`, ~0.14 ms per row spent inside the filter). Cheap at 27 rows; at 2,000 rows/gym × many gyms this multiplies. `current_user_branch_ids` itself joins `branches ⨝ staff_memberships`. Supabase advisor already flags 5 `auth_rls_initplan` policies. **[MEASURED]** | Wrap as `= ANY((select app.current_user_org_ids()))` so Postgres evaluates once per query (initplan). Same protection, semantically identical. Never weaken RLS. | Medium: touches every policy; test with `verify-role-access.mjs` and impersonated roles, one table at a time |
| S2 | Multiple permissive SELECT policies on `branches`, `organizations`, `staff_memberships`, `payment_gateway_integrations`, `whatsapp_integrations`, `membership_plans`, `inventory_products`… (16 advisor warnings) | `branches` and `staff_memberships` are read on **every** request; each SELECT ORs and evaluates every permissive policy. | Merge into one SELECT policy per table (`… OR …`). | Medium |
| S3 | `listMembersWithStatus` | Fetches up to 2,000 members, then `member_subscriptions … .in("member_id", [2,000 UUIDs])`. That is a ~74 KB query string on a GET; PostgREST/gateway URL limits are far below that, so a branch of a few hundred members may error. **[CODE; limit behaviour UNVERIFIED — test with one branch of ~500 members or a synthetic `in.(…)` call]** Whole list is status-derived and sorted in JS on every keystroke. | Move to a server-side paginated RPC/view (status derived in SQL, `limit/offset`, search in SQL); at minimum, join subscriptions via an embed instead of an id list. | Medium: status derivation must stay identical to `deriveMemberStatus` (P0.1 traps) |
| S4 | `fetchScopedTerms` (`dashboard/queries.ts:55`) | Pulls **every** live/expired term for the branch (1,000-row pages) to count in JS. Overview calls it up to 3× (`getOverviewStats`, `getLapsedSummary`, `getBranchStrip`); Members calls it again through `getBranchStats`. Identical URLs are deduped by Next's per-render fetch memoization, the branch-strip variant (all branches) is not. | One RPC returning the four counts (SQL `count(distinct …)` per member). | Medium (same status-rule risk) |
| S5 | Financial Reports | Full period scan for every report (see 1), aggregated in Node. | Run the scan only for Revenue Report; push aggregation into SQL. | Medium |
| S6 | Realtime → `router.refresh()` | Members, Overview, Payments, Member-detail and Notifications each subscribe and, on any matching change, re-run the **entire** layout + page (400 ms debounce). At 100 gyms this scales with each gym's write rate; an owner's own action can also trigger both `revalidatePath` and a realtime refresh. | Refresh only the affected region, or patch client state; ignore events caused by the same session. | Medium |
| S7 | Cron + `pg_net` | 4 pg_cron jobs call Vercel every minute (14,091 `net.http_get` calls logged; `claim_whatsapp_queue_batch` 1,395 and `claim_due_broadcast_campaigns` 1,391 per 24 h) and hit a Supabase RPC each time (~600 ms origin time). Harmless now; every tenant shares one queue/one cron at 100 gyms. | Skip the Vercel hop when nothing is due (`WHERE EXISTS` in pg_cron before calling `net.http_get`). | Low |
| S8 | Compute size | `max_connections = 60`, `shared_buffers ≈ 224 MB` → a Micro/Small instance. 26 connections open, 2 active. Nano/Micro are CPU-credit throttled. | Watch CPU/connection metrics as tenants grow. Not a current problem. **[Measured settings; sizing conclusion is an inference]** | – |

---

## 4. Minor optimizations (unlikely to explain the complaint)

- `staff_memberships … select("*, organization:organizations(*)")` and `branches select("*")` run every request; select the columns actually used (`get-session-context.ts:150-153`).
- `whatsapp_integrations` is read twice per Overview load with different column lists (`getWhatsAppIntegrationSummary` and `resolveWhatsAppSender`), so the request-memoization doesn't dedupe them.
- Member detail `getMemberById` uses `select("*")`; the page uses most columns, so low value.
- 91 unindexed foreign keys (advisor, INFO) and 29 unused indexes; three duplicate index pairs: `member_subscriptions_expiry_scan_idx` vs `ms_expiry_idx`, `members_member_code_search_idx` vs `members_org_member_code_key`, `inventory_products_product_code_search_idx` vs `inventory_products_org_product_code_key`. Each duplicate costs write time, not read time.
- `listNotifications` selects `*` with an embed for a five-row widget (`select("*, notification_reads!left(…)")`, limit 30).
- Avatars: `getMemberAvatarUrl` signs one URL per member for all fetched members (up to 2,000) each render when the R2 provider is active, although 6 rows are shown. Cheap per call, wasteful at scale.
- Static rewrite/`staleTimes` is already set (`dynamic: 120`), and `React.cache` dedupes `getSessionContext` per render. Both are working as intended.

**Not found:** no N+1 in Leads/Inventory/Expenses, no missing index on the hot columns (members, subscriptions, payments, notifications all have org/branch-leading indexes), no large images on the critical path (fonts via `next/font`, no raw `<img>` in the root layout). **Not measured:** client bundle size, hydration/render time, LCP/INP, Vercel cold-start and function duration (no Vercel access; build output and Speed Insights would give these).

---

## 5. Top 5 most likely causes of the reported slowness

1. **Serial round-trip chains** on the busiest screens: Overview ~7 RT, Member details ≥6, Payments 4, Reports 2 stages (C1). Evidence: code + measured ~280 ms per call.
2. **Region mismatch** (Vercel default US-East vs Indian users vs a DB that is evidently not in US-East) which makes every one of those round trips 10× more expensive than it should be (C2). Evidence: colo IAD/US on all server calls, 188 ms floor for 3 ms queries. Needs the two dashboard settings confirmed.
3. **Slow/failed browser token refreshes from India** (avg 6.5 s, max 50 s, four 500/525s in 24 h) (C3). Evidence: Supabase gateway logs. Explains "sometimes it just hangs".
4. **The layout adds ≥3 RTs to every navigation** and blocks streaming, with the two RPCs needlessly serial (C4). Evidence: `layout.tsx`.
5. **Whole-dataset-then-slice designs**: Members fetches everything and paginates 6 rows in JS; Overview re-scans the same terms up to 3×; Reports run the revenue scan for every tab. Small at 27 members, but it makes each page's stage longer than needed and is the first thing to break as data grows (S3–S5).

**Not the cause (with evidence):** Postgres execution time, missing indexes, or RLS cost at the current data size. Compute is idle (2 active connections, 3.5 ms mean statement).

---

## 6. Suggested order (no work started, for your review)

1. **Confirm regions** (Supabase + Vercel dashboards) — 5 minutes, zero risk, may be the biggest win.
2. Turn the existing tracer on in a **Preview** deployment (`NEXT_PUBLIC_PERF_TRACING=on`, `PERF_PERSIST=1`) and record the real waterfall and `sequentialCount` per page. The tooling already exists in `src/core/perf/` and would replace the estimates in this report with numbers.
3. Low-risk code wins: parallelize layout RPCs, member-detail stages, Payments N+1.
4. Investigate the auth refresh path.
5. RLS initplan wrap + policy merge, then SQL-side member list/counts (migrations, one at a time, with impersonated-role verification).

---

## 7. What Admin → Performance Monitoring should permanently collect

Split by layer so the three causes stay distinguishable:

**Server / DB time**
- Per Supabase call: duration, status, rows, table, route, request id (already captured by `core/perf`, but off in Prod and `proxy.ts` is not covered).
- Per page request: total server time, **number of sequential Supabase calls** (`sequentialCount`), total calls, slowest call. Alert if sequential > 4.
- Postgres: `pg_stat_statements` mean/p95 per statement and calls, connection count vs `max_connections`, CPU and memory of the instance.
- Cron/webhook routes: duration, cold-start flag, failures, queue depth/age (`whatsapp_messages` queued oldest age).

**Network time**
- Vercel function region and Supabase region recorded next to each sample (so a mismatch is visible).
- Function→Supabase round-trip floor (a periodic `select 1` RPC).
- Auth: token-refresh duration and failure count split by source (server vs browser) and country; refresh-token-reuse events.
- Browser→server TTFB per route, by country.

**Client rendering time**
- Web Vitals per route (LCP, INP, CLS, TTFB) with device class and country (Vercel Speed Insights or `web-vitals`).
- Time from click to first skeleton and to fully rendered content (navigation-timing marks).
- JS bundle size per route and hydration time; count of `router.refresh()` calls per session (realtime churn).

**Derived views** to show on the page: p50/p95 page-ready time by route; a stacked bar per page splitting *server/DB* vs *network* vs *client render*; top 10 slowest queries by total time; sequential-call leaderboard; per-tenant load (calls/min, rows scanned) for the 100-gym question.

---
---

# POST-REGION-MIGRATION VERIFICATION — 2026-09-30 (read-only)

**What changed:** Vercel Function Region `iad1` → `bom1`. Supabase (Prod `clbphruocsqsmklmrloq`) is in Mumbai.
**What was done:** header probes, Supabase gateway (`edge_logs`) analysis, Vercel request logs, `pg_net`/`pg_cron` status. No code, schema, RLS, index, Vercel or Supabase configuration was changed, and no writes were made.

**Sample-size warning.** The production deployment went live at about 12:23 UTC. This section uses about 15 minutes of post-change data: 263 server→Supabase calls (24 from crons and 239 from a real owner session browsing 12:28–12:29 UTC, which I only read from logs; 30 of those fall in a cold first burst). The direction and size of the change are unambiguous, but exact percentiles will move as more traffic arrives. Re-run the same queries after a day.

## 1. Region — confirmed

| | Before | After |
| --- | --- | --- |
| Edge region (`x-vercel-id`, 1st) | `bom1` | `bom1` |
| Function execution region (2nd) | **`iad1`** | **`bom1`** |
| Evidence | `bom1::iad1::…` (6/6 dynamic probes) | `bom1::bom1::…` on `/login` and `/api/cron/*` (8/8 dynamic probes over 4 rounds). `/signup` and `/forgot-password` are served from the edge cache (`bom1::…` only): static, no function. |

Supabase's own gateway confirms it independently. Server calls used to arrive from colo **IAD**/US (ASN "Amazon … Northern Virginia"); since about 12:23 they arrive from colo **BOM**/IN (ASN "Amazon Data Services India"). **The migration from `iad1` to `bom1` is confirmed.** Production deployment `myfitdesk-lq5w78ttz` (Ready).

## 2. Server → Supabase latency (Vercel Function → PostgREST, `response.origin_time`, ms)

Only server-originated calls (`user-agent: node`) are used; browser→Supabase traffic is excluded. The baseline is re-derived cleanly for the 24 h before the cutover, restricted to colo IAD.

| All `/rest/v1/*` calls | n | Min | Median | Avg | p95 | Max |
| --- | --- | --- | --- | --- | --- | --- |
| **BEFORE** (iad1, 24 h) | 11,323 | 188 | **281** | 455 | 828 | 8,521 |
| **AFTER** (bom1, about 15 min) | 263 | 7 | **20** | 61 | 321 | 646 |
| Change | | −96% | **−93%** | −87% | −61% | −92% |

Split by group, because the mix differs (crons run heavier RPCs than page reads):

| Group | Phase | n | Min | Median | Avg | p95 | Max |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **App page queries** | Before (IAD) | 6,959 | 188 | 235 | 383 | 702 | 8,007 |
| | After (BOM) | 239 | 7 | **18** | 47 | 142 | 596 |
| | After, warm only | 209 | 7 | **16** | 31 | 71 | 596 |
| | After, cold first burst | 30 | 9 | 111 | 154 | 469 | 575 |
| **Cron endpoints** (`claim_whatsapp_queue_batch`, `claim_due_broadcast_campaigns`, `whatsapp_platform_status`) | Before (IAD) | 4,369 | 201 | 539 | 570 | 1,075 | 8,521 |
| | After (BOM) | 24 | 31 | **97** | 198 | 602 | 646 |

Same-endpoint medians, before → after (identical calls, so no mix effect): `whatsapp_platform_status` 297 → 63 ms; `claim_whatsapp_queue_batch` 603 → 110 ms; `claim_due_broadcast_campaigns` 614 → 144 ms; and, from the per-table averages in section 0 versus the after-medians, `staff_memberships` about 400 → 16 ms, `payments` about 325 → 17 ms, `branches` about 360 → 20 ms, `members` about 345 → 12 ms.

- **Approximate improvement: about 93% at the median** (281 → 20 ms; 235 → 16–18 ms for page queries). Postgres execution is unchanged at about 3 ms; what disappeared is the Atlantic-scale round trip.
- **The 188 ms floor is gone:** the new minimum is 7 ms. That confirms the audit's diagnosis (about 190 ms was the US-East↔Mumbai round trip).
- **What is still slow:** (a) the **first burst after idle**: a fresh function instance's first Supabase calls took 340–575 ms (12:28:42), then 10–30 ms; (b) **isolated spikes** on the idle-connection cron path (for example `owner_activity_state` 596 ms and `owner_whatsapp_automation_settings` 565 ms after a 47 s quiet period), and the heavier claim RPCs at about 100–150 ms median. Both are about connection warm-up, not distance.

## 3. Warm vs cold vs normal variation
- **Cold:** one clear cold burst. The session queries took `staff_memberships` 363, `branches` 575, `organization_subscriptions` 342 and `user_preferences` 343 ms; page queries 100–300 ms later took 85–300 ms; then steady state.
- **Warm:** median 16 ms and p95 71 ms across 209 calls; every later navigation's session batch ran 8–30 ms per query.
- **Variation:** occasional 100–200 ms outliers on individual calls, no sustained slowness. This audit generated no load beyond 16 header-only requests and log reads.

## 4. Important paths: observed server-side waterfalls
I did not log in (authentication was not bypassed or exercised). These numbers come from Supabase gateway logs of a real signed-in owner's own browsing at 12:28–12:29 UTC, which carry millisecond timestamps. **Pages are identified by the tables they touch, so the labels are inferred.** "Span" means first Supabase call started → last call started, so it includes non-Supabase server time between stages.

| Navigation (inferred) | Calls | Span | Notes |
| --- | --- | --- | --- |
| Overview, cold | 24 | **about 390 ms** | session batch (342–575 ms cold) → payments/subscriptions/notifications/leads batch → WhatsApp and activity lookups |
| Overview, warm | about 30 | **about 300 ms** | session batch 10–30 ms → 60 ms gap → page batch → 3 further stages, gaps 30–60 ms |
| Members list | 12 | about 120 ms | session → members / subscriptions / payments |
| Member details | about 24 | about 410 ms | session → plans, groups, purchases, staff directory, gateway → `subscription_paid_minor` → WhatsApp auto-notification lookups (the stage chain from the audit is still there) |
| Inventory | 11 | about 100 ms | |
| Payments / Expenses / Leads | 10–24 | 250–300 ms | |

The **stage structure is unchanged** (session → page batch → follow-up stages); each stage is just about 15× cheaper. The gaps between stages are 30–130 ms even though the queries themselves take 10–25 ms, so a meaningful share of what remains is **Node/RSC work between queries**, not the network.

## 5. Sequential round-trip estimate (an estimate, not a measured page load)
Uses the previous 281 ms median against the new 20 ms all-calls median (16 ms warm page-query median in brackets).

| | Round trips | Before | After |
| --- | --- | --- | --- |
| Overview | 7 | 7 × 281 ≈ **1.97 s** | 7 × 20 ≈ **0.14 s** (0.11 s) |
| Member Details | 6 | 6 × 281 ≈ **1.69 s** | 6 × 20 ≈ **0.12 s** (0.10 s) |
| Payments | 4 | 4 × 281 ≈ 1.12 s | 4 × 20 ≈ 0.08 s |
| Dashboard layout (extra) | 3 | 3 × 281 ≈ 0.84 s | 3 × 20 ≈ 0.06 s |

The **observed span in the logs is larger than this estimate** (Overview about 0.30–0.39 s, Member Details about 0.41 s) because it includes server-side compute between stages. Network waiting is now roughly 10–30% of a page's server time, no longer the dominant part.

## 6. Supabase Auth: insufficient new data
- **Since the cutover there have been zero `/auth/v1/token` calls** (no refresh happened in about 15 minutes), so there is nothing to compare.
- **Correction to the original audit.** The "avg 6.5 s, max 50 s, 3×525, 1×500" figures came from **one 30-minute window** (2026-09-29 12:30–13:00 UTC): 9 refreshes from India, all slow (avg 31–55 s). Every other window in the 24 h had India refreshes at 0.3–0.9 s with no failures. So it was a **one-off incident, not chronic slowness**, and I described it as a steady average, which overstated it. It also predates the region change and involved browser→Auth traffic, which Vercel's region does not affect.
- **Status: insufficient data.** Worth alerting on any `/auth/v1/token` call over 2 s or any 5xx/525.

## 7. Regression check (since about 12:23 UTC)
- Supabase gateway: **268 responses, all successful** (200 ×268, plus one 101 WebSocket upgrade, one 201, one 206). **0** responses ≥400.
- Postgres logs: 22 entries, **0** errors/fatal/timeouts. `edge_logs`: 14 entries, 0 errors.
- Vercel request logs (400 most recent, both deployments): **0** 5xx, **0** error/fatal/warn-level entries.
- Crons: `pg_net` shows **62/62** requests to the app returned 200 across the cutover (11:59–12:28). `whatsapp-campaigns` and `whatsapp-queue` return 200 on every authorised call.
- **Not verifiable:** Meta/WhatsApp and Razorpay **webhooks**. No webhook traffic appears in the window, so they are neither confirmed working nor failing. I did not trigger any (no messages, no payments). Check the next real delivery.
- **Unexplained, pre-existing, harmless so far:** Vercel logs show about 47 `POST /api/cron/whatsapp-campaigns|queue` requests returning **405** (5+5 of them before the cutover), and unauthenticated `GET` 401s on the queue route beyond my own four probes. The scheduled jobs use `GET` with a bearer token, so something else is calling these routes. It is not caused by the migration; it is worth identifying (405 means it is rejected before doing any work).

## 8. Summary

| | |
| --- | --- |
| **Region** | Before: `iad1` → **After: `bom1`** (confirmed by `x-vercel-id` and by Supabase's gateway) |
| **Server → Supabase latency (median)** | Before: **281 ms** → After: **20 ms** (page queries 16–18 ms warm) |
| **Approximate improvement** | **about 93%** at the median (avg −87%, p95 −61%) |
| **Estimated Overview network wait** | Before about 1.97 s → After about **0.14 s** (observed server span about 0.3–0.4 s) |
| **Estimated Member Details network wait** | Before about 1.69 s → After about **0.12 s** (observed span about 0.4 s) |
| **Auth refresh** | **Insufficient data** (0 refreshes since cutover; the earlier slowness was a single 30-minute incident) |
| **Production health** | **Healthy**: 0 errors ≥400, 0 Postgres errors, crons 62/62 OK. Webhooks unverified (no traffic). |

## 9. Newly noticed: the admin app may still be in the old region
`AdminMyFitdesk` (a separate app on the same Supabase project) made **423 `admin_*` RPC calls from IAD** in the 24 h before the cutover (median **361 ms**, p95 1,014 ms) and has no post-cutover data yet. Its Vercel project has its own Function Region setting, which this change did not touch. Check it and consider setting it to `bom1` as well.

## 10. Next bottleneck now that Vercel and Supabase are both in Mumbai
Server→DB distance is no longer the problem: typical page work is about 0.1–0.4 s of server time. From the evidence, in order:

1. **Cold starts / first request after idle.** This is the one place a user still sees roughly 0.4–0.6 s of extra Supabase wait (340–575 ms per call on a fresh instance), plus the cold function itself, whose duration Vercel's logs don't expose here.
2. **Non-network server time between stages.** The 30–130 ms gaps between query stages (JWT verification, `createClient`, RSC rendering, JS-side aggregation such as the `fetchScopedTerms` tallies and the 2,000-row Members fetch). It grows with data, unlike the network cost, which just collapsed.
3. **Everything after the server.** I have **no client-side measurement** (bundle size, hydration, LCP/INP, `router.refresh()` churn from Realtime). With server time now about 0.3–0.4 s, this is the most likely place for any remaining delay a user feels, and it is currently a blind spot. Web Vitals / Speed Insights (section 7 of the audit's monitoring list) is now the highest-value next measurement.
4. The data-shape issues S1–S5 (per-row RLS helpers, fetch-all-then-slice, repeated term scans) are still real, but at today's per-call cost they are scaling issues rather than current pain.

No optimization has been implemented.
