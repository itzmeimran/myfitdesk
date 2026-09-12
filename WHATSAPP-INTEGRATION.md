# WhatsApp Integration — working document

Where the Meta WhatsApp Cloud API + Embedded Signup integration stands, what is broken, and what to
do next. **Keep the tracker at the bottom current** — tick items as they land and say how each was
verified, the same way [AUDIT-BACKLOG.md](AUDIT-BACKLOG.md) does.

The build history (what each pass added, and why) lives in CLAUDE.md under "WhatsApp Business
integration (migration `0006`)", "Bulk Communication" (`0059`) and "WhatsApp made production-ready"
(`0062`). This file is the audit and the plan, not a rebuild of that history.

## Target flow

**Gym owner:** Settings → WhatsApp → "Connect WhatsApp" → Meta Embedded Signup → log in / authorize
Meta → select or create WhatsApp Business assets → pick the gym's number → authorize MyFitDesk →
back in MyFitDesk → configuration stored automatically → shows "Connected".

**Sending:** gym's WhatsApp number → Meta Cloud API → MyFitDesk backend → member's WhatsApp.

## Audit — 2026-09-12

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

- **Settings → WhatsApp** (`src/app/dashboard/settings/whatsapp/page.tsx`), linked from the
  Settings card. Owner-only. Shows business name, number, WABA ID, Phone Number ID, status,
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

### 🟡 Partially done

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

### ❌ Not done

- **Phone number registration** — no `POST /{phone_number_id}/register` (PIN) step after Embedded
  Signup. A newly onboarded number generally cannot send on Cloud API until registered.
- **Business Portfolio / Business ID** — not captured or stored.
- **Token refresh / expiry monitoring** — `token_expires_at` is stored, nothing reads it.
- **Scale beyond ~100:** per-gym limit is 30 sends/minute, and `/api/cron/whatsapp-queue` has no
  schedule in `vercel.json`, so each daily run gets roughly 30 reminders per gym out and leaves the
  rest for the next day. 1,000 / 5,000 messages is not realistic today. Sends inside a batch are
  sequential and no `maxDuration` is set.
- **Automated payment-receipt and payment-due WhatsApp messages.**

### ⚠️ Needs fixing (bugs)

1. **Webhook status updates always fail — verified.** Meta sends `timestamp` as Unix seconds
   (`"1694512345"`); `src/app/api/webhooks/whatsapp/route.ts` writes it straight into the
   `sent_at` / `delivered_at` / `read_at` `timestamptz` columns. On the live database
   `pg_input_is_valid('1694512345','timestamptz')` is **false**. The update's error is never
   checked, so sent/delivered/read/failed would silently never be recorded. Fix: convert
   `new Date(Number(ts) * 1000).toISOString()` in `server/webhook.ts`, and check the update error.
2. **Cron reminders will very likely all fail on credits.** `consume_whatsapp_credits` and
   `purchase_whatsapp_credits` (migration `0062`, lines ~214 and ~275) let the cron in only when
   `session_user = 'service_role'`. Through Supabase's API the connection user is `authenticator`
   (confirmed the role exists live), so the check never passes and every queued reminder fails as
   "Not authorized". The local-replica test that passed it connected as `service_role` directly,
   which hides this. Not proven through PostgREST yet — reason from how Supabase connects. Fix:
   check the JWT role (`auth.role()` / `request.jwt.claims ->> 'role'`) instead, via a new
   migration.
3. **Token handling may be wrong for Embedded Signup.** The code treats the code-exchange result as
   a user token and re-exchanges it with `fb_exchange_token` for a 60-day one
   (`graph-client.ts#getLongLivedToken`). Embedded Signup's exchange normally returns a business
   integration system-user token; the extra step may fail or be pointless. Test against a real
   account.
4. **Credits can be added for free** by any owner (`addWhatsAppCredits`, up to 100,000 per call).
5. **Stuck `processing` rows** never return to the queue.
6. **Reminders reach members who already renewed.**
7. **`0062` not recorded in the migration history** — apply future WhatsApp migrations through
   `apply_migration` so the history matches reality.
8. **Unverified:** the queue claim is an `update … .select().limit(n)`. Confirm PostgREST honours the
   limit on an UPDATE without an `order`; if it doesn't, one run claims every queued row at once.
   `bulk_communication_recipients` uses the same shape.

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

1. Fix the three first-use blockers: webhook timestamps, the cron credit authorization check, phone
   `/register`.
2. Finish the Meta setup, add the env vars on Vercel, connect one real test gym, send one template
   end to end and watch the status webhook land.
3. Make unattended sending safe: recover stuck `processing` rows, schedule the queue route,
   skip members with a booked renewal, make status updates order-safe.
4. Decide credit pricing; replace the free top-up with a real purchase; decide on refunds for
   failed sends.
5. Wire payment receipts and payment-due reminders; store Business ID and act on token expiry.

## Tracker

Tick items as they land and record how each was verified.

- [x] **Audit** — 2026-09-12. Code read on `main` at `2c8b496`; live DB queried read-only
  (counts, migration state, `pg_input_is_valid` for bug 1, function source for bug 2, privileges).
- [ ] Bug 1 — webhook Unix timestamps converted; update errors checked
- [ ] Bug 2 — credit functions authorize the cron by JWT role, not `session_user`
- [ ] Phone number `/register` step after Embedded Signup
- [ ] Bug 3 — token exchange confirmed against a real Embedded Signup account
- [ ] Meta App, Embedded Signup config, webhook, App Review, System User token (owner)
- [ ] Env vars on Vercel (owner)
- [ ] First real connect + template send + status webhook, verified in the DB
- [ ] Stuck `processing` recovery
- [ ] `/api/cron/whatsapp-queue` scheduled (or another drain trigger)
- [ ] Expiry reminders skip members with a booked renewal (WhatsApp and email crons)
- [ ] Status webhooks order-safe (never downgrade `read` → `delivered`)
- [ ] Queue claim limit confirmed on PostgREST (bug 8)
- [ ] Real credit purchase replaces free top-up; refund policy decided
- [ ] Payment receipt + payment-due WhatsApp triggers
- [ ] Business ID stored; token expiry monitored
- [ ] `0062` reconciled with the migration history
