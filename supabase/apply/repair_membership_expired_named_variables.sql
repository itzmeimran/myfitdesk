-- Repairs WhatsApp queue rows for the before-expiry ladder
-- ("membership_expiry") and the post-expiry notice ("membership_expired")
-- whose stored payload has no `namedVariables` at all.
--
-- That's the root cause of "This message is missing the values it needs to
-- send." on "Retry Now": those two rows were enqueued (or, for the "Hampers
-- wampers" expired-notice row, sent manually from Expiry Watch) before the
-- app code was fixed to build namedVariables for a managed-sender send.
-- Retry Now re-dispatches whatever is already stored in the row's own
-- `payload` column -- it does not recompute anything -- so a stuck row like
-- this can never succeed on its own; it needs its stored payload patched.
--
-- The app-code bugs behind this are already fixed on this branch:
--   - src/features/whatsapp/expiry-reminders.ts (the automated cron path)
--     was already sending namedVariables correctly.
--   - src/features/expiry-watch/actions.ts (Expiry Watch's manual "Send"
--     button) was NOT -- it still sent `namedVariables: undefined` for the
--     "expired" kind, on a stale comment claiming no managed mapping
--     existed yet for membership_expired. That's now fixed too, so a new
--     manual send won't reproduce this. This script only repairs whatever
--     is already stuck in the queue/history from before that fix.
--
-- Safe to run more than once -- it only touches a row whose payload is
-- missing namedVariables, so an already-repaired row is skipped on a
-- second run.

begin;

-- Before-expiry ladder ("membership_expiry" -> date variable)
update public.whatsapp_messages wm
set payload = coalesce(wm.payload, '{}'::jsonb) || jsonb_build_object(
  'variables', coalesce(wm.payload -> 'variables', '[]'::jsonb),
  'namedVariables', jsonb_build_object(
    'name', coalesce(nullif(trim(concat_ws(' ', m.first_name, m.last_name)), ''), 'there'),
    'plan_name', ms.plan_name_snapshot,
    'gym_name', o.name,
    'date', to_char(ms.end_date, 'DD Mon YYYY'),
    'contact_gym_name', o.name
  )
)
from public.member_subscriptions ms
join public.members m on m.id = ms.member_id
join public.organizations o on o.id = wm.organization_id
where wm.template_name = 'membership_expiry'
  and wm.subscription_id = ms.id
  and wm.status in ('failed', 'skipped')
  and (wm.payload -> 'namedVariables') is null;

-- Post-expiry notice ("membership_expired" -> expired_on variable)
update public.whatsapp_messages wm
set payload = coalesce(wm.payload, '{}'::jsonb) || jsonb_build_object(
  'variables', coalesce(wm.payload -> 'variables', '[]'::jsonb),
  'namedVariables', jsonb_build_object(
    'name', coalesce(nullif(trim(concat_ws(' ', m.first_name, m.last_name)), ''), 'there'),
    'plan_name', ms.plan_name_snapshot,
    'gym_name', o.name,
    'expired_on', to_char(ms.end_date, 'DD Mon YYYY'),
    'contact_gym_name', o.name
  )
)
from public.member_subscriptions ms
join public.members m on m.id = ms.member_id
join public.organizations o on o.id = wm.organization_id
where wm.template_name = 'membership_expired'
  and wm.subscription_id = ms.id
  and wm.status in ('failed', 'skipped')
  and (wm.payload -> 'namedVariables') is null;

commit;

-- Verify: every remaining failed/skipped row for these two templates should
-- now show a real namedVariables object (not null). A row still null here
-- has no matching member_subscriptions row (e.g. the term was deleted) and
-- needs a manual look.
select
  id,
  organization_id,
  template_name,
  status,
  error_message,
  payload -> 'namedVariables' as named_variables
from public.whatsapp_messages
where template_name in ('membership_expiry', 'membership_expired')
  and status in ('failed', 'skipped')
order by created_at desc
limit 50;
