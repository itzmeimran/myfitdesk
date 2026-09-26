-- ===========================================================================
-- REPAIR: bulk_communication_runs stranded 'running' by the pre-0072 claim bug
--
-- Only needed on a database where messages sent WHILE claimed_at was missing
-- (i.e. before 0072_combined.sql actually landed on it) — the exact incident
-- from 2026-09-26 on the live project. Run 0072_combined.sql FIRST; this does
-- nothing useful before that (claimed_at wouldn't exist yet to write to).
--
-- WHAT WENT WRONG
--   dispatchQueuedWhatsAppMessage's finishBulkRecipient (src/features/
--   whatsapp/queue.ts) writes bulk_communication_recipients.claimed_at on
--   every status transition, and that UPDATE's error was never checked. On a
--   database missing the column, every one of those writes failed silently:
--   the WhatsApp send itself went through fine (confirmed against real
--   whatsapp_messages rows — status delivered/read, sent_at set, a real
--   meta_message_id), but the recipient row stayed 'pending' forever.
--   refresh_bulk_communication_run only ever recomputes from that table, so
--   it kept seeing "still pending" and never moved the run past 'running' —
--   which is what then made every next broadcast to that same audience fail
--   on bulk_communication_runs_one_active_broadcast ("already in progress").
--
-- WHAT THIS DOES
--   1. For every bulk_communication_recipients row whose linked
--      whatsapp_messages row actually reached a terminal state (sent/
--      delivered/read/failed) but is still sitting at pending/sending,
--      catches the recipient row up to match reality.
--   2. Recomputes every run's aggregate counts and status from the
--      now-corrected recipient rows — the exact logic
--      refresh_bulk_communication_run itself uses — and only touches a run
--      that is still 'running' with zero recipients left outstanding. Run
--      directly here (not via the RPC) because that function only allows the
--      owning owner or service_role to call it, and the SQL Editor runs as
--      neither.
--
-- SAFE TO RE-RUN. Both steps are no-ops against rows that are already
-- correct. Nothing is deleted, no message is re-sent, no credit is touched.
-- A run that is genuinely still in flight (real pending recipients) is left
-- alone — only rows a real terminal message outcome already resolved are
-- touched.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste the whole file ->
--   Run. Read the two result sets: the first lists every recipient row this
--   repaired, the second lists every run this closed out. Zero rows in
--   either means there was nothing to repair.
-- ===========================================================================

begin;

-- 1. Catch up recipient rows the pre-0072 bug left behind.
with terminal as (
  select wm.bulk_recipient_id,
         case when wm.status in ('sent', 'delivered', 'read') then 'sent' else 'failed' end as new_status,
         wm.sent_at,
         wm.meta_message_id,
         wm.error_message
    from public.whatsapp_messages wm
   where wm.bulk_recipient_id is not null
     and wm.status in ('sent', 'delivered', 'read', 'failed')
)
update public.bulk_communication_recipients r
   set status = t.new_status,
       attempted_at = coalesce(r.attempted_at, t.sent_at, now()),
       provider_message_id = coalesce(r.provider_message_id, t.meta_message_id),
       error_message = case
         when t.new_status = 'failed' then coalesce(r.error_message, t.error_message)
         else r.error_message
       end
  from terminal t
 where r.id = t.bulk_recipient_id
   and r.status in ('pending', 'sending')
returning r.id, r.run_id, r.status, r.provider_message_id;

-- 2. Recompute and close out any run this just resolved.
with counts as (
  select run_id,
         count(*) filter (where status = 'sent')             as sent_c,
         count(*) filter (where status in ('failed', 'skipped')) as failed_c,
         count(*) filter (where status in ('pending', 'sending')) as pending_c
    from public.bulk_communication_recipients
   group by run_id
),
credits as (
  select bulk_run_id, coalesce(sum(credits_used), 0) as credits_c
    from public.whatsapp_messages
   where bulk_run_id is not null
   group by bulk_run_id
)
update public.bulk_communication_runs run
   set sent_count = c.sent_c,
       failed_count = c.failed_c,
       queued_count = c.pending_c,
       credits_consumed = coalesce(cr.credits_c, run.credits_consumed),
       status = case
         when c.sent_c = 0 and c.failed_c > 0 then 'failed'
         when c.failed_c > 0 then 'partially_failed'
         else 'completed'
       end,
       completed_at = coalesce(run.completed_at, now())
  from counts c
  left join credits cr on cr.bulk_run_id = c.run_id
 where run.id = c.run_id
   and run.status = 'running'
   and c.pending_c = 0
returning run.id, run.group_id, run.status, run.sent_count, run.failed_count, run.completed_at;

commit;

-- ── Read-only sanity check: nothing should still be stuck afterward ────────
select id, organization_id, branch_id, category, channel, group_id, status, created_at
  from public.bulk_communication_runs
 where status = 'running';
