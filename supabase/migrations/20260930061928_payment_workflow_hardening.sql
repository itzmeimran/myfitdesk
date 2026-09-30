-- Manual payment workflow hardening.
--
-- MyFitDesk records an offline payment after the gym has verified it. A
-- method such as UPI is descriptive only; gateway-originated rows retain
-- their existing pending/settlement lifecycle through payments.provider.

-- Explicit owner-managed payment capabilities. Existing staff keep their
-- previously available record permission; edit/void are opt-in. Trainers
-- remain denied. Owners are always allowed by the helper functions below.
-- Backfill the permission only when the column is first introduced. This
-- preserves the app's previous staff behavior without re-enabling a
-- permission an owner later revoked if the SQL is inspected/re-run.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'staff_memberships'
      and column_name = 'can_record_payments'
  ) then
    alter table public.staff_memberships
      add column can_record_payments boolean not null default false;
    update public.staff_memberships
    set can_record_payments = true
    where role = 'staff';
  end if;
end;
$$;

alter table public.staff_memberships
  add column if not exists can_edit_payments boolean not null default false,
  add column if not exists can_void_payments boolean not null default false;

create or replace function app.can_record_payments(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.staff_memberships sm
    where sm.user_id = (select auth.uid())
      and sm.organization_id = p_org
      and coalesce(sm.access_status, 'active') = 'active'
      and (sm.role = 'owner' or (sm.role = 'staff' and sm.can_record_payments))
  )
$$;

create or replace function app.can_edit_payments(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.staff_memberships sm
    where sm.user_id = (select auth.uid())
      and sm.organization_id = p_org
      and coalesce(sm.access_status, 'active') = 'active'
      and (sm.role = 'owner' or (sm.role = 'staff' and sm.can_edit_payments))
  )
$$;

create or replace function app.can_void_payments(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.staff_memberships sm
    where sm.user_id = (select auth.uid())
      and sm.organization_id = p_org
      and coalesce(sm.access_status, 'active') = 'active'
      and (sm.role = 'owner' or (sm.role = 'staff' and sm.can_void_payments))
  )
$$;

revoke execute on function app.can_record_payments(uuid) from public, anon;
revoke execute on function app.can_edit_payments(uuid) from public, anon;
revoke execute on function app.can_void_payments(uuid) from public, anon;
grant execute on function app.can_record_payments(uuid) to authenticated, service_role;
grant execute on function app.can_edit_payments(uuid) to authenticated, service_role;
grant execute on function app.can_void_payments(uuid) to authenticated, service_role;

drop policy if exists payments_insert on public.payments;
create policy payments_insert on public.payments
  for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.can_record_payments(organization_id)
    and recorded_by = (select auth.uid())
  );

alter table public.payments
  add column if not exists note text,
  add column if not exists idempotency_key uuid,
  add column if not exists duplicate_override boolean not null default false,
  add column if not exists edit_reason text,
  add column if not exists edited_by uuid references auth.users(id),
  add column if not exists edited_at timestamptz,
  add column if not exists void_reason text,
  add column if not exists voided_by uuid references auth.users(id),
  add column if not exists voided_at timestamptz;

create unique index if not exists payments_org_idempotency_uq
  on public.payments (organization_id, idempotency_key)
  where idempotency_key is not null;

-- Close the narrow race where two staff submit the same member/amount/method
-- before either request can observe the other's row. An advisory transaction
-- lock serialises only matching candidates; once acquired, the second request
-- can see the first committed row and receives a unique-violation response.
-- A trigger is used instead of a new unique index because historical data can
-- legitimately contain same-amount instalments in the same time bucket, and
-- a unique index would make this backwards-compatible migration fail on them.
create or replace function app.guard_recent_duplicate_payment()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.provider is not null
     or new.duplicate_override
     or new.status not in ('succeeded', 'pending_confirmation') then
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      new.organization_id::text || ':' || new.member_id::text || ':' ||
      new.amount_minor::text || ':' || new.method,
      0
    )
  );

  if exists (
    select 1
    from public.payments p
    where p.organization_id = new.organization_id
      and p.member_id = new.member_id
      and p.amount_minor = new.amount_minor
      and p.method = new.method
      and p.status in ('succeeded', 'pending_confirmation')
      and not p.duplicate_override
      and p.created_at >= statement_timestamp() - interval '5 minutes'
  ) then
    raise exception 'A matching payment was recorded moments ago.'
      using errcode = '23505', constraint = 'payments_recent_duplicate_guard';
  end if;

  return new;
end;
$$;

drop trigger if exists guard_recent_duplicate_payment on public.payments;
create trigger guard_recent_duplicate_payment
  before insert on public.payments
  for each row execute function app.guard_recent_duplicate_payment();

alter table public.payments drop constraint if exists payments_status_check;
alter table public.payments add constraint payments_status_check
  check (status in ('pending_confirmation', 'succeeded', 'cancelled', 'refunded', 'voided'));

alter table public.payments drop constraint if exists payments_method_check;
alter table public.payments add constraint payments_method_check
  check (method in ('cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other'));

alter table public.payments drop constraint if exists payments_void_metadata_check;
alter table public.payments
  add constraint payments_void_metadata_check check (
    (status = 'voided' and void_reason is not null and voided_by is not null and voided_at is not null)
    or status <> 'voided'
  );

-- Store the actor's role at the time of the action, rather than deriving it
-- later after a promotion/demotion has changed the staff row.
alter table public.audit_log add column if not exists actor_role text;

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
  v_actor_role text;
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

    if v_changed = '{}' then return null; end if;
  end if;

  select sm.role into v_actor_role
  from public.staff_memberships sm
  where sm.organization_id = v_org and sm.user_id = auth.uid()
  order by sm.created_at
  limit 1;

  insert into audit_log (
    organization_id, actor_id, actor_role, action, table_name,
    record_id, before, after, changed_fields
  ) values (
    v_org, auth.uid(), v_actor_role, tg_op, tg_table_name,
    coalesce((v_after ->> 'id'), (v_before ->> 'id'))::uuid,
    v_before, v_after, v_changed
  );
  return null;
end;
$$;

-- Member archive/restore was already a soft status/deleted_at update, but
-- members were the one financial-history-bearing entity missing this audit
-- trigger.
drop trigger if exists audit_members on public.members;
create trigger audit_members
  after insert or update or delete on public.members
  for each row execute function app.write_audit();

-- Corrections are deliberately limited to succeeded, manually recorded
-- rows. Member/subscription/organization reassignment is not an edit: void
-- the mistaken row and record the correct one instead.
create or replace function public.edit_recorded_payment(
  p_payment_id uuid,
  p_amount_minor bigint,
  p_method text,
  p_paid_at timestamptz,
  p_reference text,
  p_note text,
  p_reason text
)
returns public.payments
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_payment public.payments;
  v_agreed_minor bigint;
  v_other_paid_minor bigint;
begin
  if auth.uid() is null then raise exception 'Authentication required.' using errcode = '42501'; end if;
  if p_amount_minor <= 0 then raise exception 'Amount must be greater than zero.' using errcode = '22023'; end if;
  if p_paid_at > now() then raise exception 'Payment date cannot be in the future.' using errcode = '22023'; end if;
  if p_method not in ('cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other') then
    raise exception 'Unsupported payment method.' using errcode = '22023';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'A reason is required for a payment correction.' using errcode = '22023';
  end if;

  select * into v_payment from public.payments where id = p_payment_id for update;
  if not found or v_payment.organization_id <> all(app.current_user_org_ids()) then
    raise exception 'Payment not found.' using errcode = 'P0002';
  end if;
  if not app.can_edit_payments(v_payment.organization_id) then
    raise exception 'You are not allowed to edit payments.' using errcode = '42501';
  end if;
  if not app.is_owner(v_payment.organization_id)
     and v_payment.recorded_by is distinct from auth.uid() then
    raise exception 'Payment not found.' using errcode = 'P0002';
  end if;
  if v_payment.branch_id <> all(app.current_user_branch_ids()) then
    raise exception 'Payment not found.' using errcode = 'P0002';
  end if;
  if v_payment.provider is not null or v_payment.status <> 'succeeded' then
    raise exception 'Only successful manually recorded payments can be edited.' using errcode = '22023';
  end if;

  if v_payment.subscription_id is not null then
    select ms.agreed_price_minor into v_agreed_minor
    from public.member_subscriptions ms
    where ms.id = v_payment.subscription_id
      and ms.organization_id = v_payment.organization_id;

    select coalesce(sum(p.amount_minor), 0) into v_other_paid_minor
    from public.payments p
    where p.subscription_id = v_payment.subscription_id
      and p.organization_id = v_payment.organization_id
      and p.status = 'succeeded'
      and p.id <> v_payment.id;

    if v_agreed_minor is not null and v_other_paid_minor + p_amount_minor > v_agreed_minor then
      raise exception 'The corrected amount would exceed this membership''s agreed price.' using errcode = '22023';
    end if;
  end if;

  update public.payments
  set amount_minor = p_amount_minor,
      method = p_method,
      paid_at = p_paid_at,
      reference = nullif(btrim(p_reference), ''),
      note = nullif(btrim(p_note), ''),
      edit_reason = btrim(p_reason),
      edited_by = auth.uid(),
      edited_at = now(),
      base_amount_minor = case when amount_minor = p_amount_minor then base_amount_minor else null end,
      gst_percent = case when amount_minor = p_amount_minor then gst_percent else null end,
      gst_amount_minor = case when amount_minor = p_amount_minor then gst_amount_minor else null end
  where id = p_payment_id
  returning * into v_payment;

  return v_payment;
end;
$$;

create or replace function public.void_recorded_payment(
  p_payment_id uuid,
  p_reason text
)
returns public.payments
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_payment public.payments;
begin
  if auth.uid() is null then raise exception 'Authentication required.' using errcode = '42501'; end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'A reason is required to void a payment.' using errcode = '22023';
  end if;

  select * into v_payment from public.payments where id = p_payment_id for update;
  if not found or v_payment.organization_id <> all(app.current_user_org_ids()) then
    raise exception 'Payment not found.' using errcode = 'P0002';
  end if;
  if not app.can_void_payments(v_payment.organization_id) then
    raise exception 'You are not allowed to void payments.' using errcode = '42501';
  end if;
  if not app.is_owner(v_payment.organization_id)
     and v_payment.recorded_by is distinct from auth.uid() then
    raise exception 'Payment not found.' using errcode = 'P0002';
  end if;
  if v_payment.branch_id <> all(app.current_user_branch_ids()) then
    raise exception 'Payment not found.' using errcode = 'P0002';
  end if;
  if v_payment.provider is not null or v_payment.status <> 'succeeded' then
    raise exception 'Only successful manually recorded payments can be voided.' using errcode = '22023';
  end if;

  update public.payments
  set status = 'voided',
      void_reason = btrim(p_reason),
      voided_by = auth.uid(),
      voided_at = now()
  where id = p_payment_id
  returning * into v_payment;

  return v_payment;
end;
$$;

revoke execute on function public.edit_recorded_payment(uuid, bigint, text, timestamptz, text, text, text)
  from public, anon;
revoke execute on function public.void_recorded_payment(uuid, text)
  from public, anon;
grant execute on function public.edit_recorded_payment(uuid, bigint, text, timestamptz, text, text, text)
  to authenticated, service_role;
grant execute on function public.void_recorded_payment(uuid, text)
  to authenticated, service_role;
