# Daily Expiry Watch tracking

Implemented locally on 2026-10-17 in FitDeskApp (backend) and the neighboring FitDeskAndroid repository. No remote database, deployment, push, or APK workflow was changed. Existing unrelated working-tree edits were preserved.

Delivery update, 2026-10-17: the owner reported executing migration 0117 in **dev `pgedlnxuuelmtpmbkdwm`** and authorized pushing this feature to both `dev` branches for review. The remote migration has not been independently verified; do not reapply or edit 0117. Production remains untouched. Android's existing push workflow starts the preview build automatically.

## Audit and integration

The Android entry point was `src/screens/ExpiryWatchScreen.tsx`, with `useExpiryWatchData`, `ReminderButton`, and `shared/expiry-watch-queries.ts`. Its Send action used the real Cloud API; its adjacent WhatsApp icon opened an untracked manual chat. The old completion flag covered an entire subscription, including API acceptance.

The feature reuses `organizations`, `branches` (including timezone), `members`, `member_subscriptions` and plan snapshots, active `staff_memberships`, `whatsapp_integrations`, `whatsapp_messages`, the existing queue/credit/template services, and the signature-verified webhook. `reminder_dispatches` tracks email dispatches and cannot represent independent manual/Cloud WhatsApp stages without changing that unrelated channel. There is no new member, gym, subscription, or message queue table.

The Android presentation reuses PageLayout/PageHero/HeroStats, FilterTabs, SelectField, Input, Button/IconButton, Sheet, MemberAvatar, the shared skeletons/toaster, and the existing ink/paper/rust/Space Grotesk/mono tokens. Today opens by default. Summary cards, four counted tabs, search, contact/expiry filters, paginated expired/upcoming lists, and a member timeline are wired to persisted data. Multiple stages on the current page share a membership header.

## Scheduling and persistence

Migration **0117_daily_expiry_reminder_tracking.sql** adds:

- `expiry_reminder_settings`: owner-managed staff schedule. Defaults to `[3,1,0]`; the app also offers `[3,2,1,0]` and `[7,3,1,0]`. The RPC supports distinct offsets from 0 to 14.
- `expiry_reminders`: one identity per subscription, expiry date, reminder type and scheduled date, with contact status, case outcome, channel, actual contact/sender snapshot, follow-up time, message link and optimistic version.
- `expiry_reminder_events`: attempts, confirmations, delivery progress, corrections, closure and renewal outcomes. Clients have read access only; private functions/triggers write the audit trail.

An expiry on October 20 produces independent records for October 17, 19 and 20. Completion on the 17th cannot complete the 19th. Schedule generation runs on membership/member/configuration changes and once during migration backfill. Screen reads never insert records. Dates before the subscription starts are excluded.

The paginated read calculates today from `now() AT TIME ZONE branches.timezone`; timestamps are UTC instants. Outstanding records whose scheduled date has passed remain missed indefinitely. Late completion changes the actual timestamp and preserves the scheduled date. Lists and counts are server calculated, with a maximum page size of 50 (the app requests 20). Timeline pages contain 30 events. Expired/upcoming member views return one membership row rather than one row per reminder stage.

Expiry/start-date edits, freezing, cancellation, deletion, member transfer, and contiguous early renewal synchronize cases. A later active/frozen term in the same plan group beginning no later than the day after the previous term suppresses that old expiry. This follows the existing continuous-coverage renewal model; a deliberately gapped booking or another concurrent plan group does not hide a real expiry. Superseded/renewed records and their events remain in history. Reversing a renewal can reactivate the previous schedule. The next membership has its own stages.

No new cron job is installed. An open Android screen checks for a local-day change without querying the server every minute; Realtime, foreground/navigation and deliberate refresh update ordinary data. Previously loaded dashboard pages use the existing encrypted offline cache. Mutations still require a connection.

## Manual versus Cloud WhatsApp

Manual **Send** and the adjacent WhatsApp icon open the existing prepared `wa.me` message. An `opened` event is an attempt, never a completion. A pointer containing only the reminder ID and version is stored per environment, user and gym. On return, or after process restart, the app fetches fresh authorized state and asks “Did you send the reminder to this member?”

**Yes, Mark Sent** writes `manual_sent`, the authenticated sender/name snapshot, and the database timestamp. **Not Sent** or dismissal clears the pointer and leaves the record pending. A failed save retains the pointer for retry. Duplicate confirmations return existing completion information. The sender or owner can correct a manual confirmation with a reason; only the owner can archive a case. Audit events survive either operation. An outstanding reminder can be assigned a next-day follow-up.

The credit/cloud icon keeps the existing authorized Cloud API send, templates, consent checks, credit charging, refund rules and queue recovery. Its identity includes the selected reminder's offset, including overdue stages. Database claims serialize simultaneous sends before any credit charge or external API call. The worker rechecks current case eligibility before dispatch/recovery and skips completed, closed or renewed cases.

The tracker distinguishes `queued`, `accepted`, webhook-confirmed `sent`, `delivered`, and `failed`. Existing message-log `sent` remains API acceptance; new `sent_confirmed_at` is written by the signed webhook. Protected delivery-evidence columns cannot be forged through ordinary authenticated message updates. Accepted requests do not count as completed or delivered. Failure cannot overwrite verified delivery. Manual and Cloud attempts share the timeline with distinct labels. Existing message logs are imported without updating the live queue or touching credits.

**The staff tracking schedule does not change the automatic sending schedule.** Existing gyms may already use the configured daily pre-expiry ladder and independent expiry-day/day-after automation. Those messages are tracked at their actual stages, including additional legacy offsets. Installation never enables automation or adds sends. The staff schedule picker deliberately describes staff reminders; automatic message settings remain authoritative.

Notifications and the legacy web Expiry Watch completion flag now read today's tracked stage. Their send controls describe an API response as Accepted. The Android dashboard also listens for other staff's persisted updates.

## Isolation and concurrency

Composite organization foreign keys protect reminder relationships. RLS checks active owner/staff access and branch scope; trainers and unrelated gyms cannot read reminders or events. Tables deny direct client writes. Public RPCs and the dashboard view use security invoker; the private schema contains narrowly scoped, auth-checked mutations with fixed empty search paths. Service-only dispatch eligibility is unavailable to authenticated clients. Manual operations serialize on the member/case and use optimistic versions; unique stage identities prevent repeated schedule insertion.

## Files created and modified

Paths below are relative to their named repository.

FitDeskApp created:

- `supabase/migrations/0117_daily_expiry_reminder_tracking.sql`
- `supabase/apply/0117_combined.sql` (identical delivered SQL copy)
- `supabase/apply/0117_verify.sql` (read-only catalog verification)
- `src/features/expiry-watch/tracking-types.ts`
- `src/features/expiry-watch/tracking-actions.ts`
- `scripts/test-expiry-reminder-tracking-db.mjs`
- `docs/daily-expiry-reminder-tracking.md`

FitDeskApp modified:

- `AGENTS.md`
- `src/core/db/database.types.ts`
- `src/app/api/mobile/actions/registry.ts`
- `src/app/api/webhooks/whatsapp/route.ts`
- `src/features/expiry-watch/actions.ts`
- `src/features/expiry-watch/queries.ts`
- `src/features/expiry-watch/components/SendReminderButton.tsx`
- `src/features/whatsapp/messaging-service.ts`
- `src/features/whatsapp/queue.ts`
- `scripts/test-whatsapp-queue.mjs` (fixtures include the existing gym-access guard, plus new stale-reminder dispatch tests)

FitDeskAndroid created:

- `src/screens/ExpiryReminderDashboard.tsx`
- `src/features/expiry-watch/tracking-types.ts` (shared contract copy)
- `src/features/expiry-watch/useReminderDashboard.ts`
- `src/features/expiry-watch/useManualReminder.ts`
- `src/features/expiry-watch/__tests__/useManualReminder.test.tsx`

FitDeskAndroid modified:

- `AGENTS.md`, `TODO.md`
- `src/screens/ExpiryWatchScreen.tsx` (stable navigation entry point)
- `src/screens/NotificationsScreen.tsx`
- `src/features/notifications/useNotificationsData.ts`
- `src/features/expiry-watch/ReminderButton.tsx`
- `src/shared/expiry-watch-queries.ts`
- `src/components/Skeleton.tsx`
- `src/components/PageLayout.tsx` (optional wrapped stat labels for narrow screens)
- `src/lib/webApi.ts`
- `src/lib/offline/store.ts`

## Verification

- The actual migration runs in isolated PostgreSQL via PGlite. The test checks default/next stages, opened-but-unconfirmed state, duplicate stale-staff confirmations, sender/audit data, permissioned corrections, missed/late reminders, expiry edits, early renewal, cross-gym matching names/phones, direct-write/trainer/anonymous denial, API acceptance versus verified send/delivery, failed attempts, 550 expired members with stable bounded pages, refresh idempotence, daily opt-in, owner-only archive/settings, forged webhook-evidence denial, and invoker/RLS configuration.
- Android Jest suites: **14/14 passed** across handoff and reminder-message tests. The seven handoff tests cover explicit confirmation, Not Sent/dismissal, process restart with fresh state/version, network retry, double taps, gym switching, and failure to launch WhatsApp.
- WhatsApp queue/credit suite: **38/38 passed** with bundled Node 24. The first Node 22 run hit an existing loader assertion; the fixture also lacked organizations needed by the existing gym-deletion access check. The corrected fixture exercises existing credit/deduplication/retry behavior plus new closed/renewed-stage and recovered-single-send checks.
- Web TypeScript check and focused ESLint passed. Changed Android source was syntax parsed. Android typecheck and full builds were not run, following the repository's standing instruction.
- No live Supabase execution, real concurrent multi-connection load test, physical WhatsApp return/send, live Meta webhook, rendered phone/tablet review, or installed APK acceptance was performed. Simulated stale clients test idempotency; they do not claim a device or live-network test.

## Deployment order and remaining acceptance

1. **Owner reports 0117 applied to dev `pgedlnxuuelmtpmbkdwm`; do not reapply it.** The existing serial prerequisites run through 0116. For later environments, use the SQL Editor or the repository's established selected-file migration procedure. Do not blindly push the complete directory: it contains historical timestamp exceptions and independent remote history.
2. Run `supabase/apply/0117_verify.sql` against the same dev project and inspect RLS/performance advisors. The migration takes a one-time backfill lock/write workload proportional to existing memberships/message history; choose an appropriate maintenance window for a large gym database.
3. Deploy the accompanying backend/mobile action registry, webhook and queue worker to **https://dev.myfitdesk.app**. Apply the migration first: these code paths require its RPCs and delivery-evidence column. Keep existing WhatsApp/cron/Vault credentials and switches. No new configuration secret or scheduled job is required.
4. The owner authorized this feature's `dev` pushes on 2026-10-17. Android's existing push-triggered workflow builds the preview APK; no separate manual workflow is required. Unrelated in-progress batch edits remain local. No new native dependency was added.
5. Test the full manual handoff and restart on Android, real delivery/failure callbacks in an opted-in test gym, two actual staff sessions, cancellation/extension/plan changes, and phone/tablet layout. Confirm the intended backend environment and matching Android configuration.
6. Production **`clbphruocsqsmklmrloq`** migration/deployment requires the owner's approval. Production application requests use **https://www.myfitdesk.app**. Never push the web or Android changes to `main`.

## Web screen (`/dashboard/expiry-watch`)

The web page now shows the same tracker as Android: Today / Pending / Contacted / History plus Expired and Expiring views, search, a contact/expiry filter, a member timeline sheet, and reminder settings. It reads through `loadReminderDashboard` (`features/expiry-watch/web-tracking.ts`), which wraps the shared `getReminderDashboard` and turns stored avatar keys into displayable URLs, and writes through the same `actOnReminder`, `setReminderSchedule` and `sendExpiryWatchReminder` actions. Components: `ReminderTracker.tsx`, `ReminderTimelineSheet.tsx`.

- A deployment without migration 0117 gets an error from the read and falls back to the previous recently-expired / expiring lists, so the page never goes blank.
- Send opens WhatsApp straight from the click (so the browser does not block it), records "opened", then asks for confirmation. Nothing is marked sent until the person says so.
- Verified: `tsc`, focused ESLint, and a fixture render at 1100px and 375px with no horizontal overflow and the settings sheet opening. Not verified: a signed-in pass against dev data (the demo login no longer works from the seed default), so tab, filter, search, timeline, send and confirm round trips are unclicked.
