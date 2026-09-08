-- 0055 — L-6: pin `search_path` on the last two functions that still resolve names
-- against whatever the caller happens to have set.
--
-- 0036 pinned both invoice allocators, which is why the audit recorded L-6 as
-- "partial". Re-scanning every function's *latest* definition leaves exactly
-- these two: both are trigger functions, both are SECURITY INVOKER, and both
-- were written before the pinning convention existed.
--
-- Neither is a privilege-escalation hole today — an invoker function already
-- runs with the caller's own rights, so a shadowed `now()` buys an attacker
-- nothing they could not do directly. They are pinned anyway because the rule
-- this project follows is "every function pins its search_path", and a single
-- unpinned function is what makes the next SECURITY DEFINER one written by
-- copy-paste unpinned too. It also clears the Supabase linter's last
-- `function_search_path_mutable` warnings, so a real one stands out.
--
-- Bodies are byte-for-byte the originals (0001 and 0042); only the function
-- attributes change.

create or replace function app.set_updated_at() returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end $$;

create or replace function app.payments_money_is_immutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user = 'postgres' then return new; end if;

  if new.amount_minor is distinct from old.amount_minor
     or new.currency    is distinct from old.currency
     or new.method      is distinct from old.method
     or new.paid_at     is distinct from old.paid_at
     or new.member_id   is distinct from old.member_id
     or new.branch_id   is distinct from old.branch_id
     or new.organization_id is distinct from old.organization_id
     or new.created_at  is distinct from old.created_at then
    raise exception
      'A recorded payment''s amount, currency, method, date, member, branch or organization cannot be changed. Refund or reject it and record a new payment instead.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
