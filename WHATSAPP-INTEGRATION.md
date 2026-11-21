# WhatsApp Integration — working document

Where the Meta WhatsApp Cloud API + Embedded Signup integration stands, what is broken, and what to
do next. **Keep the tracker at the bottom current** — tick items as they land and say how each was
verified, the same way [AUDIT-BACKLOG.md](AUDIT-BACKLOG.md) does.

The build history (what each pass added, and why) lives in CLAUDE.md under "WhatsApp Business
integration (migration `0006`)", "Bulk Communication" (`0059`) and "WhatsApp made production-ready"
(`0062`). This file is the audit and the plan, not a rebuild of that history.

## Authoritative current status — updated 21 Nov 2026

This section supersedes the application-status statements in the dated September audit retained
below. The database-backed queue, delivery evidence and automation paths now cover membership
expiry/expired notices, successful-payment receipts, a one-time first-membership welcome and a
product-sale invoice with its PDF. Broadcasts and Message History are also implemented. Automatic
sends still require a connected integration, the relevant automation toggle, an eligible recipient
and sufficient credits; a WhatsApp failure does not roll back the underlying payment, membership or
sale.

The remaining live-readiness blockers are operational rather than hidden application claims:

- Meta v4 Embedded Signup, webhook/App Review/System User material and the required Vercel variables
  still need owner configuration.
- No first real connected-account send plus status-webhook round trip has been accepted yet.
- Token expiry monitoring is implemented: a gym using its own number receives a plain-language
  warning 14 days before expiry and a reconnect prompt when the Meta signup configuration is
  available. An expired token no longer appears healthy. Live reconnection still depends on E1.
- The real credit-purchase and cash-refund policy is undecided; testing/free top-up must not be
  presented as the production commercial flow.
- Payment-due automation, practical STOP handling and consent evidence remain open. Birthday,
  absence/missed-workout, inbound reply-agent and booking automations are future capabilities, not
  connected behavior.

The 19 Nov live deployment audit confirms the relevant tracking and current WhatsApp-supporting
database landmarks in both dev and production. Re-run
`supabase/apply/deployment_matrix_readonly.sql` with the explicit project reference before changing
that statement. The September row counts and “nothing calls this template” notes below are
historical observations, not current state.

## Target flow

**Gym owner:** Settings → WhatsApp → "Connect WhatsApp" → Meta Embedded Signup → log in / authorize
Meta → select or create WhatsApp Business assets → pick the gym's number → authorize MyFitDesk →
back in MyFitDesk → configuration stored automatically → shows "Connected".

**Sending:** MyFitDesk backend → the configured Meta sender (gym-owned where supported, managed for
the templates that require it) → member's WhatsApp.

## Historical remediation — 2026-09-12 (migrations `0063`, `0064`)

Acted on the audit below. **Five of the bugs are fixed and verified against the live database;
the Meta-facing half is untouched because nothing here can reach Meta.** Detail per bug is in
"Bugs — fixed" and the tracker.

What is genuinely proven: the cron can now spend credits (it could not), the queue claims the
batch size it asks for (it claimed everything), abandoned rows come back, webhook timestamps are
valid `timestamptz`, and neither cron chases a member who already renewed.

What is **not** proven, and no amount of further code work here will change it: no WhatsApp
message has ever been sent, no Embedded Signup has ever run, no webhook has ever arrived. Every
Graph-facing path — token exchange, `/register`, sending, delivery receipts — is built and
unit-tested against a fake `fetch`, never against Meta. That needs the owner's Meta setup first.

`tsc` and `eslint` are clean on everything touched, and `npm run test:whatsapp` is **30/30** (25
pre-existing plus 5 new, all mutation-tested). `next build` currently fails, but on a **parallel
session's in-flight expenses work** (`dashboard/expenses/page.tsx`, `ExpensesBoard.tsx`) — files
untouched here, confirmed by the errors changing between two runs seconds apart while those files
were being edited.

## Historical audit snapshot — 2026-09-12

Read-only audit of `main` at `2c8b496` (after pulling the WhatsApp credits/queue work), plus
read-only queries against the live Supabase project. No code was changed by the audit.

### Live state (queried, not assumed)

- **0** rows in `whatsapp_integrations`, **0** in `whatsapp_messages` — nothing has ever connected
  or sent. Everything below is code that has never run against Meta.
- Migration `0062` **is applied** (credit tables, `expiry_reminder_*` columns and functions all
  exist) but is **missing from `list_migrations`** — it was applied by hand, not through the
  migration history.
- `consume_whatsapp_credits` / `purchase_whatsapp_credits`: `anon` execute = false (both revokes
  held). `whatsapp_credit_balances` has 1 row; `whatsapp_credit_rates` has 3.
- `.env.local` has **no** Meta/WhatsApp variables and no `CRON_SECRET`. Vercel's values were not
  checked.

### ✅ Done

- **Operations → WhatsApp** (`src/app/dashboard/whatsapp/page.tsx`), a sidebar item beside Bulk
  Reminders, also linked from the Settings card. Moved out of Settings 2026-09-13 (owner
  decision — it is day-to-day outreach, not a one-off config form); `/dashboard/settings/whatsapp`
  still 307s here via `next.config.ts`'s `redirects()`, query string included. Owner-only. Shows business name, number, WABA ID, Phone Number ID, status,
  connected date, credits, reminder settings and a filterable message history.
- **Connect button runs Meta's official Embedded Signup** (JS SDK popup, v4 `extras: { setup: {} }`
  shape) — `src/features/whatsapp/components/WhatsAppConnectButton.tsx`. Captures `waba_id` /
  `phone_number_id` from the `WA_EMBEDDED_SIGNUP` postMessage (origin-checked) and the one-time
  `code` from `FB.login`.
- **Server-side connect** (`connectWhatsAppAccount`, `src/features/whatsapp/actions.ts`): exchanges
  the code server-side, confirms with Meta that the token covers the reported WABA and number,
  subscribes the app to the WABA's webhooks, stores the row against the session's org (never a
  client-supplied one). Rate-limited. Test Connection and Disconnect also built.
- **Database:** `whatsapp_integrations` (one row per org: WABA ID, Phone Number ID, display number,
  status, `connected_at`, `updated_at`, `token_expires_at`). Token AES-256-GCM encrypted in the
  owner-only `whatsapp_secrets` table (`0046`). Unique indexes stop one WABA or number belonging to
  two gyms.
- **Multi-tenant isolation:** RLS forced on every WhatsApp table. Credentials owner-only; org always
  from `getSessionContext()`; webhook routes events by `phone_number_id` only. No path found for
  Gym A to see Gym B's credentials, use its number, spend its credits or send with its config.
- **Sending service:** `sendWhatsAppMessage()` (`messaging-service.ts`) — loads the gym's own
  integration, checks it's connected, spends credits, sends a template via
  `graph-client.ts#sendTemplateMessage`, stores Meta's message id, records human-readable errors.
- **Webhook security:** `X-Hub-Signature-256` HMAC verified over the raw body with a timing-safe
  compare before anything is parsed; `GET` answers the verify-token challenge.
- **Templates:** Meta-approved templates only (7 in `templates.ts`: `welcome_member`,
  `membership_renewal`, `membership_expiry`, `membership_due`, `membership_expired`,
  `payment_success`, `payment_reminder`), with a variable-count check before sending.

### 🟡 Partially done at the time of the audit

- **Expiry cron** (`/api/cron/whatsapp-reminders`, daily 04:00 UTC): per-gym "N days before expiry"
  setting, gym timezone, 3-day catch-up. **Gap:** also reminds members who already have a renewal
  booked (selects `status = 'active'` terms by `end_date` only). The email cron
  (`/api/cron/reminders`) has the same gap.
- **Queue:** retries with exponential backoff (1m → 30m cap), transient vs. permanent Meta errors,
  max 5 attempts, atomic claim. Not able to handle volume — see Scale.
- **Duplicate prevention:** the unique index `whatsapp_messages_reminder_dedupe_uq` stops a
  double cron run queueing twice; credit consumption is keyed on message id so a retry never
  charges twice; inbound webhook replays dedupe on `meta_message_id`. **Gaps:** rows stuck in
  `processing` after a crash are never recovered (`locked_at` is written, never read); status
  webhooks are not order-safe (a late `delivered` overwrites `read`).
- **Credits:** balance, ledger, row-locked atomic deduction, no double-deduction, per-gym
  isolation — all real. **Gaps:** top-up is a free manual number an owner types
  (`addWhatsAppCredits`); a failed send is never refunded.
- **Bulk WhatsApp** (`/dashboard/communications`) works, but sending is driven by the owner's
  browser polling — the tab must stay open.
- **Templates wired to real triggers:** only the expiry reminder (cron) and the three bulk
  categories. `payment_success`, `payment_reminder`, `welcome_member`, `membership_renewal` are
  defined but nothing calls them; receipts still use a `wa.me` deep link.

### ⚠️ Bugs — fixed 2026-09-12 (migrations `0063`, `0064`)

1. **Webhook status updates always failed — fixed.** Meta sends `timestamp` as Unix seconds
   (`"1694512345"`), written straight into the `sent_at` / `delivered_at` / `read_at` `timestamptz`
   columns; on the live database `pg_input_is_valid('1694512345','timestamptz')` is **false**, and
   the update's error was never checked, so no delivery status would ever have been recorded.
   `metaTimestampToIso()` (`server/webhook.ts`) now converts once, at parse time, and the route
   checks and logs both update errors.
2. **Cron reminders would all have failed on credits — fixed, and proven both ways.**
   `consume_whatsapp_credits` / `purchase_whatsapp_credits` admitted the cron only when
   `session_user = 'service_role'`. PostgREST connects as `authenticator` and then `SET ROLE`s to
   the JWT's role — `SET ROLE` moves `current_user` and leaves `session_user` alone. **Measured on
   the live database**: after `SET ROLE service_role`, `session_user` is unchanged while
   `auth.role()` reads `service_role`, and calling `consume_whatsapp_credits` as service-role
   raised `42501 Not authorized`. `0063` replaces the check with `app.is_service_role()` (verified
   JWT claim, with `session_user`/`current_user` kept only for direct psql connections). Re-run
   after the fix: the same call now passes authorization and reaches the real balance check, while
   a stranger and an `authenticated` caller are both still refused `42501`.
3. **Token handling may be wrong for Embedded Signup.** Still open — the code treats the
   code-exchange result as a user token and re-exchanges it with `fb_exchange_token`
   (`graph-client.ts#getLongLivedToken`). Embedded Signup normally returns a business integration
   system-user token; the extra step may fail or be pointless. **Only a real account can settle
   this.**
4. **Credits can be added for free** by any owner (`addWhatsAppCredits`, up to 100,000 per call).
   Still open — it needs a pricing decision, not a code fix.
5. **Stuck `processing` rows — fixed.** `locked_at` was written and never read. The worker now
   re-claims any row locked longer than 2 minutes. Every Meta request is bounded to 20 seconds, so
   that remains above the longest healthy multi-step send without turning a killed immediate send
   into a roughly 16-minute member-facing delay.
6. **Reminders reached members who already renewed — fixed.** Terms chain rather than overlap, so a
   renewal is a *later* row and matching on `end_date` alone cannot see it.
   `findMembersWithLaterTerm` (`src/features/subscriptions/renewed-members.ts`) is now the one
   filter, used by **both** the WhatsApp and the email cron, which reports `skippedRenewed`.
7. **Migration history — reconciled.** `0061` and `0062` were applied by hand and missing from
   `list_migrations`; every object each creates was confirmed present and both are now recorded.
   `0063`/`0064` were applied through `apply_migration`, so the history matches the database.
8. **The queue claim was broken, and it was worse than "unverified" — fixed.** Measured against
   this project's own API: **PostgREST ignores `limit` on an UPDATE.** A claim asking for 2 of 5
   queued rows updated and returned **all 5**, with and without an `order`. So `batchSize` and
   `maxBatches` were decorative, one invocation claimed the whole backlog, and a timeout stranded
   every message in `processing` at once. `0063` adds `claim_whatsapp_queue_batch`
   (`FOR UPDATE SKIP LOCKED`), which cannot be expressed through PostgREST at all. Verified live:
   batch sizes 1/5/20 each return exactly that many, and a second concurrent claim overlaps the
   first by **0** rows. **`bulk_communication_recipients` uses the same broken shape and has not
   been fixed** — its "bounded" claim also takes every pending row.

**The test suite passed against this bug the whole time**, because
`scripts/lib/fake-supabase.mjs` *did* honour `limit` on an UPDATE — the mock was more correct than
production. The claim is now modelled as its own operation in the mock. **When a mock implements a
query builder, the risk is not that it is too strict but that it is too capable.**

### Current open work

- **Phone number registration** — now implemented (`registerPhoneNumber`, called during connect;
  `phone_registered_at` in `0064`), but **never run against Meta**, so it is built, not proven.
- **Token refresh / expiry monitoring** — completed 21 Nov 2026. The owner Overview and compact
  connection status read `token_expires_at`, warn during the final 14 days, mark expired access as
  needing reconnection, and offer the existing Embedded Signup flow when configured. Managed
  senders and tokens without a reported expiry are not given a false warning. Automatic refresh is
  not claimed; live reconnection still requires the E1 Meta/Vercel configuration.
- **Scale beyond ~100/gym/day:** the per-gym cap is 30 sends/minute and Meta's own 250
  business-initiated conversations per 24h for a new number. `/api/cron/whatsapp-queue` is now
  scheduled daily and both queue routes set `maxDuration = 300`, but sends inside a batch remain
  sequential.
- **Payment-due WhatsApp automation.** Successful-payment receipts are implemented; do not group
  the two together as unfinished.
- **A real credit purchase** replacing the free manual top-up.

### Environment variables (names only)

Read by `src/core/config/{public,server}.ts`; documented in `.env.example`. None set locally.

| Variable | Side | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_META_APP_ID` | client | Facebook JS SDK / Meta App |
| `NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID` | client | Embedded Signup configuration |
| `META_APP_SECRET` | server | code exchange + webhook signature |
| `META_VERIFY_TOKEN` | server | webhook verification handshake |
| `META_GRAPH_API_VERSION` | server | defaults to `v21.0` (client SDK is hardcoded `v21.0`) |
| `WHATSAPP_SYSTEM_USER_TOKEN` | server | Tech Provider token; preferred over per-gym tokens |
| `WHATSAPP_TOKEN_ENCRYPTION_KEY` / `SECRET_ENCRYPTION_KEY` | server | encrypts stored tokens |
| `CRON_SECRET` | server | protects both WhatsApp cron routes |
| `WHATSAPP_QUEUE_BATCH_SIZE`, `WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN` | server | queue sizing (20 / 25 default) |

### Meta setup still required (owner, not code)

- Meta Business Portfolio + Business-type Meta App with the WhatsApp product.
- Embedded Signup configuration → `NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID`.
- Facebook Login for Business with `myfitdesk.vercel.app` as an allowed domain.
- Webhook → `https://myfitdesk.vercel.app/api/webhooks/whatsapp`, field `messages`, verify token →
  `META_VERIFY_TOKEN`.
- App Review for `whatsapp_business_management` + `whatsapp_business_messaging`.
- Tech Provider registration + System User token → `WHATSAPP_SYSTEM_USER_TOKEN`.
- Templates approved in each gym's WhatsApp Manager (names above, language `en`).
- Payment method / billing on each WABA.
- New numbers start at Meta's 250 unique business-initiated conversations per 24h — volume is capped
  by Meta regardless of code until the number's tier rises.

## Next steps, in order

1. Complete the owner-controlled Meta/Vercel setup, connect one real account, send one approved
   template and verify the status webhook in the correct database.
2. During that run, confirm the Embedded Signup token-exchange and `/register` behavior against the
   real account rather than changing either path from inference.
3. Add owner-appropriate token-expiry monitoring without exposing Meta identifiers or worker
   internals.
4. Decide credit pricing and cash-refund rules, then replace the testing/free top-up with the agreed
   purchase flow.
5. Implement consent/STOP handling and payment-due automation. Birthday, absence, inbound agent and
   booking work stays future-scoped until its own consent, scheduling and evidence rules exist.
6. Re-audit `bulk_communication_recipients` claim sizing before relying on it for high-volume runs.

## Tracker

Tick items as they land and record how each was verified.

- [x] **Audit** — 2026-09-12. Code read on `main` at `2c8b496`; live DB queried read-only
  (counts, migration state, `pg_input_is_valid` for bug 1, function source for bug 2, privileges).
- [x] **Remediation pass** — 2026-09-12, migrations `0063`/`0064` applied to the live project via
  `apply_migration`. Every live check ran inside a rolled-back `DO` block, and the database was
  confirmed clean afterwards (0 messages, credit balance back to its pre-test 100).
- [x] **Bug 1 — webhook Unix timestamps converted; update errors checked** — 2026-09-12.
  `metaTimestampToIso()` converts at parse time; the route checks and logs both update errors.
  Tests R and S assert the exact epoch Meta sends becomes `2023-09-12T09:52:25.000Z`;
  mutation-tested (passing the raw string through turns 30/30 into 23/30).
- [x] **Bug 2 — credit functions authorize by JWT role, not `session_user`** — 2026-09-12,
  migration `0063`, applied and verified on the live database. Before: service-role call raised
  `42501 Not authorized`. After: it passes authorization and reaches the balance check, while an
  unrelated `authenticated` caller is still refused `42501`. `has_function_privilege` re-confirmed
  `anon` = false on both functions (both revokes held).
- [x] **Bug 5 — stuck `processing` recovery** — 2026-09-12, folded into the new claim. Verified
  live: locked-40-minutes-ago reclaimed, locked-1-minute-ago left alone. Test T.
- [x] **Bug 8 — queue claim limit** — 2026-09-12. **PostgREST ignores `limit` on an UPDATE**
  (measured: asked for 2 of 5, got 5). Replaced by `claim_whatsapp_queue_batch`
  (`FOR UPDATE SKIP LOCKED`). Verified live: sizes 1/5/20 honoured exactly, second concurrent claim
  overlaps by 0. Test U; mutation-tested.
- [x] **Expiry reminders skip members with a booked renewal (WhatsApp and email crons)** —
  2026-09-12, one shared `findMembersWithLaterTerm`. Test V. **Not yet run against real data.**
- [x] **Status webhooks order-safe (never downgrade `read` → `delivered`)** — 2026-09-12, via
  `OVERWRITABLE_BY_STATUS`; an out-of-order event still records its own timestamp column without
  moving `status` backwards. **Reasoned + typechecked, not exercised against a real webhook.**
- [x] **`/api/cron/whatsapp-queue` scheduled** — 2026-09-12, `vercel.json` (`30 4 * * *`, kept
  daily for Hobby-plan cron limits); both queue routes set `maxDuration = 300`.
- [x] **Phone number `/register` step after Embedded Signup** — 2026-09-12, `registerPhoneNumber`
  called during connect, outcome recorded in `phone_registered_at` (`0064`). Deliberately
  non-fatal, so an already-registered number still connects. **Never run against Meta.**
- [x] **Business ID stored** — 2026-09-12, `whatsapp_integrations.business_id` (`0064`).
- [x] **`0061`/`0062` reconciled with the migration history** — 2026-09-12. Every object each one
  creates was confirmed present first; both recorded, and `0063`/`0064` applied through
  `apply_migration`.
- [ ] Bug 3 — token exchange confirmed against a real Embedded Signup account
- [ ] Meta App, Embedded Signup config, webhook, App Review, System User token (owner)
- [ ] Env vars on Vercel (owner)
- [ ] First real connect + template send + status webhook, verified in the DB
- [x] Token expiry monitored — 14-day owner warning, expired-access state and configured reconnect
      path implemented 21 Nov 2026; 57 focused Overview cases, ESLint and source TypeScript pass.
- [ ] Real credit purchase replaces free top-up; refund policy decided
- [x] Automatic successful-payment receipt — implemented with a deduplicated `auto_receipt` row,
      enabled-state recheck and managed receipt image.
- [x] One-time first-membership welcome — implemented with `auto_welcome` and a per-member database
      dedupe guard (`0158`).
- [x] Product-sale invoice — implemented with `auto_invoice` and the rendered PDF document header
      (`0111`).
- [ ] Payment-due WhatsApp trigger
- [ ] `bulk_communication_recipients`' claim has the same ignored-`limit` bug (out of scope here)
- [ ] A signed-in browser pass over `/dashboard/whatsapp` (still never clicked through)
- [ ] **No Connect/reconnect button is rendered on any deployment yet** — the token-expiry path is
      now wired to the existing Embedded Signup control, but `NEXT_PUBLIC_META_APP_ID` and
      `NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID` remain unset on Vercel. This still needs the Meta app +
      a v4 Embedded Signup Configuration ID (see "Meta setup still required").
