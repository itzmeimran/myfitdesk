-- ===========================================================================
-- PASTE-READY: whatsapp_messages gets its missing UPDATE policy (0091)
--
-- Generated verbatim from
-- supabase/migrations/0091_whatsapp_messages_update_policy.sql with a
-- transaction wrapper added. If that migration changes, regenerate this file
-- rather than editing it here.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste the whole file ->
--   Run. Then run 0091_verify.sql and read its PASS/FAIL table.
--
-- WHAT IT FIXES
--   whatsapp_messages has only ever had SELECT and INSERT policies for
--   `authenticated` (migration 0006) -- never UPDATE. The automatic payment
--   receipt is dispatched inline, synchronously, right after a payment is
--   recorded, using the signed-in owner/staff's own RLS-scoped client (not
--   the service role). With force RLS on and no UPDATE policy, the attempt
--   to mark that row "sent" (status, sent_at, credits_used, meta_message_id,
--   sender_mode) silently updates zero rows -- no error, just a no-op.
--
--   The WhatsApp send to Meta itself still succeeds (it never touches
--   Postgres), so the member genuinely receives the receipt -- but the row
--   is stranded at 'processing' forever: excluded from "This month" stats
--   (which only count sent/delivered/read/failed), and, since the
--   queue-drain cron's stale-lock recovery (migration 0063) reclaims ANY
--   row stuck in 'processing' past its lock window regardless of origin,
--   eligible to be silently picked up and re-sent a SECOND time by the next
--   cron tick -- a real duplicate-message risk, not just a display bug.
--
-- WHAT IT TOUCHES
--   One new RLS policy, whatsapp_messages_update, scoped identically to the
--   table's existing insert/select policies (organization membership +
--   owner-or-staff). This grants nothing an owner/staff session couldn't
--   already do by inserting the row in the first place -- it only lets that
--   same session finish recording what happened to a row it already
--   created.
--
-- SAFE TO RE-RUN. Drops the policy first if it already exists, then
-- recreates it.
--
-- DEPLOY ORDER IS NOT LOAD-BEARING for the app: the code that performs this
-- update already exists and is unconditional -- it simply starts actually
-- persisting once this policy exists, with nothing to redeploy.
-- ===========================================================================

begin;

drop policy if exists whatsapp_messages_update on public.whatsapp_messages;
create policy whatsapp_messages_update on public.whatsapp_messages for update to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
  )
  with check (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
  );

commit;
