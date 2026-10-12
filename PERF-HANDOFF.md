# Performance handoff — Vercel function/API cost (2026-10-12)

Repo: `itzmeimran/myfitdesk` (Next.js 16 App Router, Supabase, Vercel Hobby, Cloudflare R2).
Branch with all work: `claude/request-performance-optimization-ggd1s1` (pushed; no PR opened).
Project rule (AGENTS.md): FitDeskApp changes normally go to `dev`, never `main`. This branch was the session's designated one; merge/PR into `dev` is the owner's call.
Read `CLAUDE.md` and `AGENTS.md` first. Next.js here has breaking changes; check `node_modules/next/dist/docs/` before writing Next code.

## What the owner saw (Vercel Observability, last 12h)

Functions by Active CPU: `/api/cron/owner-whatsapp-automations` 758 calls/31s, `/dashboard/members/[memberId]` 420/29s, `/dashboard/members` 349/26s, `/dashboard` 60/9s, `/dashboard/notifications` 311/9s, `/dashboard/payments` 62/8s.
External APIs: Supabase prod 5.5K, Supabase dev 5.4K, **Cloudflare R2 5.1K**, graph.facebook.com 12.

## Done (2 commits on the branch)

1. **Members list** (`src/app/dashboard/members/page.tsx`, `src/features/payments/queries.ts`): the outstanding-dues query ran on every load but was only used by the "payment due" filter. It also loaded all active members and sent up to 1000 ids in an `IN()`. Now it runs only when `?pay=due`, via new `listMemberIdsWithPendingPayments` (one narrow query).
2. **Member detail** (`src/app/dashboard/members/[memberId]/page.tsx`): removed ~3 sequential round trips. Member fetch runs alongside the main batch; `getSmartAccessState` and `resolveAutoNotificationState` joined that batch; photos, attendance and `listAutoReceiptStatuses` are one parallel step.
3. **Owner WhatsApp cron** (`src/app/api/cron/owner-whatsapp-automations/route.ts`): early return after the claim RPC when nothing is due; discovery module imported lazily.
4. **R2 traffic**:
   - Members list used to resolve an avatar URL for every fetched member (up to 500) per render. `MemberListItem` now has `avatarRef`; the page resolves URLs only for the visible page.
   - `existsInR2Target` (`src/core/storage/r2-router.ts`) now caches results per server instance (found 10 min, missing 30 s, max 5000 entries), invalidated on upload/remove. Each uncached call is a billed HeadObject.

Checks run: `tsc --noEmit` and `eslint` clean on touched files. NOT run: `next build`, `npm test`, any browser or signed-in check. Speedups are unmeasured.

## Open items / next steps

- **`R2_STORAGE_ROLLOUT_MODE` is `prefer-target` on Vercel.** In that mode every display URL does a HeadObject first, which explains the 5.1K R2 calls. Switching to `target` removes the HEADs but breaks any object not yet in the new bucket. Do NOT switch until a verification (migration/dry-run script or bucket listing) confirms every avatar, ID card, product image and expense receipt exists in the new private/public buckets. Otherwise leave it and watch the R2 count drop.
- **Check owner cron schedule in Supabase**: migration `0108` makes it event-driven. In `cron.job`, `discover-owner-whatsapp-notifications` should have a one-off schedule (like `0 0 1 1 *`), not `* * * * *`. If `* * * * *`, 0108 is not applied on that project (758 calls/12h is roughly every minute). Apply via the repo's `supabase/apply` scripts; allocate migration numbers serially (see AGENTS.md).
- **Realtime refreshes** (`src/core/realtime/use-realtime-invalidation.ts`) re-render whole pages (`router.refresh()`), already throttled to 1 per 5 s. A candidate if `/dashboard` and `/dashboard/notifications` stay hot.
- **Members list** still loads up to 500 members and sums month payments in the app (`getBranchStats`). A proper fix is a Postgres aggregate function, i.e. a migration.
- Supabase call volume (prod 5.5K, dev 5.4K) is mostly normal per-page fan-out; both projects show because the view is "All environments".
- Verify with a real signed-in session: members list avatars still load, "payment due" filter still works, member detail page renders (smart access, WhatsApp receipt state, attendance).

## Setup notes

- `npm ci --ignore-scripts` then `npx tsc --noEmit`, `npx eslint <paths>`.
- Test suites need `--experimental-strip-types` on Node 22 and some need real env values (see CLAUDE.md).
- No Supabase/Vercel access was available in the session; everything above is from code reading plus the two Vercel screenshots.
