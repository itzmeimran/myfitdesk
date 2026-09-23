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
