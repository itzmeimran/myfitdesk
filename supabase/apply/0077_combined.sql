-- ===========================================================================
-- PASTE-READY: WhatsApp credit pricing update (migration 0077)
--
-- Generated verbatim from
-- supabase/migrations/0077_whatsapp_credit_rate_increase.sql with a
-- transaction wrapper added. If that migration changes, regenerate this file
-- rather than editing it here.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste the whole file ->
--   Run. Then run supabase/apply/0077_verify.sql and read its PASS/FAIL table.
--   Run 0078_combined.sql + 0078_verify.sql right after -- the two are meant
--   to land together (0078 is what stops this exact drift from silently
--   under-charging again).
--
-- WHAT IT FIXES
--   whatsapp_credit_rates (migration 0062) seeded utility=1, marketing=3.
--   The app's own code (src/features/whatsapp/credits.ts DEFAULT_RATES) and
--   every UI screen already assume utility=5, marketing=12 -- but nothing
--   ever updated the live table on this deployment, so every WhatsApp send
--   was still being charged the OLD 1/3 rate while the UI displayed the NEW
--   5/12 rate. Symptom observed live: a balance of 25,000 dropped to 24,999
--   (1 credit) after a utility-category send that should have cost 5.
--
-- WHAT IT TOUCHES
--   whatsapp_credit_rates -- two UPDATEs (utility, marketing) + an idempotent
--   upsert so a fresh database also seeds the correct values. No table/
--   function/policy is created, dropped or altered. authentication is
--   deliberately left at 1 -- only utility/marketing were asked to change.
--
-- SAFE TO RE-RUN. Both the UPDATEs and the upsert are idempotent.
-- ===========================================================================

begin;

-- WhatsApp credit pricing update: utility 1 -> 5, marketing 3 -> 12.
-- whatsapp_credit_rates (migration 0062) has no client write policy at all --
-- it is MyFitDesk-wide pricing reference data, updated only by a migration
-- like this one, never by the app. authentication is left unchanged (1);
-- only utility/marketing were asked to change.
update public.whatsapp_credit_rates
set credits_cost = 5, updated_at = now()
where category = 'utility';

update public.whatsapp_credit_rates
set credits_cost = 12, updated_at = now()
where category = 'marketing';

-- Also correct the seed values themselves, so a fresh database (a new
-- deployment, or the local-replica test harness rebuilding from migration
-- 0001 onward) starts with the real prices instead of the superseded 1/3.
insert into public.whatsapp_credit_rates (category, credits_cost) values
  ('utility', 5),
  ('marketing', 12)
on conflict (category) do update set credits_cost = excluded.credits_cost;

commit;
