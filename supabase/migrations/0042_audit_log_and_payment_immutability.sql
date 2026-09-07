-- Audit finding H-9 (high): there was no audit log anywhere in 41 migrations,
-- and payments_confirm_owner is FOR UPDATE with no column restriction, so an
-- owner could rewrite amount_minor, paid_at or status on an already-settled,
-- invoiced and receipted payment with no trace. Measured live: an owner token
-- rewrote the amount on 160 succeeded payments and reverted 5 refunds.
--
-- Owners are trusted operators, so this is a governance gap rather than an
-- attack: staff record payments and the owner can alter them untraceably, so
-- the product cannot support a staff-theft investigation, a member's disputed
-- receipt, or any future tax requirement — and an accidental bulk update has
-- no recovery path.

create table if not exists public.audit_log (
  id bigserial primary key,
  organization_id uuid not null,
  -- Null when no signed-in user did this: a webhook running as the service
  -- role, or a scheduled job. That absence is itself informative.
  actor_id uuid,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  table_name text not null,
  record_id uuid,
  before jsonb,
  after jsonb,
  -- Only the columns whose value actually changed, so an UPDATE row can be
  -- read at a glance without diffing two blobs.
  changed_fields text[],
  at timestamptz not null default now()
);

create index if not exists audit_log_org_at_idx on public.audit_log (organization_id, at desc);
create index if not exists audit_log_record_idx on public.audit_log (table_name, record_id, at desc);

alter table public.audit_log enable row level security;

-- Owners may READ their own organization's trail. There is deliberately no
-- insert, update or delete policy for any client role: an audit trail a user
-- can write to, edit or erase is not an audit trail. Only the SECURITY
-- DEFINER trigger below writes it. Verified: an owner token deletes 0 rows,
-- updates 0 rows, and is refused when forging one.
drop policy if exists audit_log_select_owner on public.audit_log;
create policy audit_log_select_owner on public.audit_log
  for select to authenticated
  using (organization_id = any (app.current_user_org_ids()) and app.is_owner(organization_id));

create or replace function app.write_audit()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_org uuid;
  v_before jsonb;
  v_after jsonb;
  v_changed text[];
begin
  if tg_op = 'DELETE' then
    v_before := to_jsonb(old); v_after := null; v_org := (to_jsonb(old) ->> 'organization_id')::uuid;
  elsif tg_op = 'INSERT' then
    v_before := null; v_after := to_jsonb(new); v_org := (to_jsonb(new) ->> 'organization_id')::uuid;
  else
    v_before := to_jsonb(old); v_after := to_jsonb(new); v_org := (to_jsonb(new) ->> 'organization_id')::uuid;
    select coalesce(array_agg(key), '{}') into v_changed
    from jsonb_each(v_after) e(key, value)
    where v_before -> e.key is distinct from e.value;

    -- Nothing actually changed (a no-op UPDATE); recording it is noise.
    if v_changed = '{}' then return null; end if;
  end if;

  insert into audit_log (organization_id, actor_id, action, table_name, record_id, before, after, changed_fields)
  values (
    v_org, auth.uid(), tg_op, tg_table_name,
    coalesce((v_after ->> 'id'), (v_before ->> 'id'))::uuid,
    v_before, v_after, v_changed
  );
  return null;
end;
$$;

-- AFTER triggers: the row is already in its final shape, and returning null
-- from an AFTER trigger cannot affect the write.
drop trigger if exists audit_payments on public.payments;
create trigger audit_payments after insert or update or delete on public.payments
  for each row execute function app.write_audit();

drop trigger if exists audit_member_subscriptions on public.member_subscriptions;
create trigger audit_member_subscriptions after insert or update or delete on public.member_subscriptions
  for each row execute function app.write_audit();

drop trigger if exists audit_membership_plans on public.membership_plans;
create trigger audit_membership_plans after insert or update or delete on public.membership_plans
  for each row execute function app.write_audit();

drop trigger if exists audit_staff_memberships on public.staff_memberships;
create trigger audit_staff_memberships after insert or update or delete on public.staff_memberships
  for each row execute function app.write_audit();

-- The other half of H-9: stop the rewrite happening in the first place.
--
-- Verified against the whole codebase before adding this: NO code path updates
-- any of these columns on an existing payment. Every update in the app touches
-- only status plus settlement metadata (confirmed_by/at, refunded_by/at,
-- invoice_number, provider*, payment_link*). So this breaks nothing today and
-- makes "a settled payment's money cannot be quietly restated" structural.
--
-- postgres is exempt so a future migration or a deliberate, considered data
-- correction is still possible — that is meant to require dropping to SQL,
-- which is exactly the friction this is for.
create or replace function app.payments_money_is_immutable()
returns trigger
language plpgsql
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

drop trigger if exists payments_money_immutable on public.payments;
create trigger payments_money_immutable before update on public.payments
  for each row execute function app.payments_money_is_immutable();

create or replace function public.prune_audit_log(p_keep_days integer default 730)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_deleted integer;
begin
  delete from audit_log where at < now() - make_interval(days => greatest(p_keep_days, 30));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- Both revokes, per the lesson recorded in 0038/0040.
revoke execute on function public.prune_audit_log(integer) from public, anon, authenticated;
grant execute on function public.prune_audit_log(integer) to service_role;
