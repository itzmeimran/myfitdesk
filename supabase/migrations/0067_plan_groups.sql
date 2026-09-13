-- ─────────────────────────────────────────────────────────────────────────
-- Groups → Plans hierarchy, and group-scoped concurrent enrollment.
--
-- New: `plan_groups` (Main Gym / Zumba / Cardio / …, owner-created, under
-- the gym exactly like membership_plans already is). Every plan now belongs
-- to a group; every subscription snapshots which group it was sold under
-- (same reasoning as plan_name_snapshot — the group a term belongs to must
-- never silently change if the plan is later reassigned).
--
-- The invasive part: `no_overlapping_terms` used to be scoped to just
-- `member_id`, so a member could only ever hold ONE live term at a time —
-- buying a second plan while the first was still active always cancelled
-- it. That is now scoped to `(member_id, group_id)`, so a member can hold
-- one live term PER GROUP concurrently (Main Gym + Zumba + Cardio, each on
-- its own timeline) while a second purchase *within the same group* still
-- behaves exactly as before (supersede-with-confirmation). Existing gyms
-- that never create a second group are completely unaffected — every
-- existing plan/subscription is backfilled onto one auto-created "General"
-- group per gym, so the old single-group behavior continues by construction
-- for anyone who doesn't use Groups.
-- ─────────────────────────────────────────────────────────────────────────

create table plan_groups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  gym_id uuid not null,
  name text not null,
  status text not null default 'active' check (status in ('active', 'archived')),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (gym_id, organization_id) references gyms (id, organization_id) on delete restrict,
  unique (id, organization_id),
  unique (organization_id, gym_id, name)
);

alter table plan_groups enable row level security;
alter table plan_groups force row level security;

-- Same shape as plans_select/plans_write_owner (membership_plans) — any
-- signed-in org member can see the catalogue's grouping, only an owner can
-- create/edit/archive a group.
create policy plan_groups_select on plan_groups for select to authenticated
  using (organization_id = any (app.current_user_org_ids()));
create policy plan_groups_write_owner on plan_groups for all to authenticated
  using (app.is_owner(organization_id))
  with check (app.is_owner(organization_id));

create trigger set_updated_at before update on plan_groups
  for each row execute function app.set_updated_at();
create trigger audit_plan_groups after insert or update or delete on plan_groups
  for each row execute function app.write_audit();

-- One RPC, used everywhere a group id needs resolving: pass an explicit
-- group_id straight through, or get-or-create the gym's own "General"
-- default group when none is given (a plain/custom membership with no
-- plan, or an existing plan from before Groups existed). SECURITY DEFINER
-- so it can create the default group the first time it's needed regardless
-- of who's calling (owner selling a membership, staff selling one, the
-- backfill below) without a chicken-and-egg RLS problem.
create or replace function public.resolve_plan_group_id(
  p_organization_id uuid,
  p_gym_id uuid,
  p_group_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_id uuid;
begin
  if p_group_id is not null then
    return p_group_id;
  end if;

  select id into v_id from plan_groups
    where organization_id = p_organization_id and gym_id = p_gym_id and is_default = true
    limit 1;
  if v_id is not null then
    return v_id;
  end if;

  insert into plan_groups (organization_id, gym_id, name, is_default)
  values (p_organization_id, p_gym_id, 'General', true)
  on conflict (organization_id, gym_id, name) do update set is_default = true
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function public.resolve_plan_group_id(uuid, uuid, uuid) from public, anon;
grant execute on function public.resolve_plan_group_id(uuid, uuid, uuid) to authenticated, service_role;

-- ── membership_plans.group_id ──────────────────────────────────────────

alter table membership_plans add column group_id uuid;

do $$
declare g record;
begin
  for g in select id as gym_id, organization_id from gyms loop
    perform public.resolve_plan_group_id(g.organization_id, g.gym_id, null);
  end loop;
end $$;

update membership_plans mp
set group_id = public.resolve_plan_group_id(mp.organization_id, mp.gym_id, null)
where mp.group_id is null;

alter table membership_plans alter column group_id set not null;
alter table membership_plans
  add constraint membership_plans_group_id_org_fkey
  foreign key (group_id, organization_id) references plan_groups (id, organization_id) on delete restrict;
create index membership_plans_group_id_idx on membership_plans (organization_id, group_id);

-- ── member_subscriptions.group_id ──────────────────────────────────────

alter table member_subscriptions add column group_id uuid;

update member_subscriptions ms
set group_id = coalesce(
  (select mp.group_id from membership_plans mp
     where mp.id = ms.plan_id and mp.organization_id = ms.organization_id),
  public.resolve_plan_group_id(
    ms.organization_id,
    (select b.gym_id from branches b where b.id = ms.branch_id and b.organization_id = ms.organization_id),
    null
  )
)
where ms.group_id is null;

alter table member_subscriptions alter column group_id set not null;
alter table member_subscriptions
  add constraint member_subscriptions_group_id_org_fkey
  foreign key (group_id, organization_id) references plan_groups (id, organization_id) on delete restrict;
create index member_subscriptions_group_id_idx on member_subscriptions (organization_id, group_id);

-- The actual unlock: scope the exclusion constraint by group as well as
-- member, so two live terms in DIFFERENT groups no longer conflict.
alter table member_subscriptions drop constraint no_overlapping_terms;
alter table member_subscriptions
  add constraint no_overlapping_terms
  exclude using gist (
    member_id with =,
    group_id with =,
    daterange(start_date, end_date, '[]') with &&
  )
  where (status in ('active', 'frozen') and deleted_at is null);

-- ── payments.renewal_group_id ──────────────────────────────────────────
-- A pending (UPI) renewal reserves days against `no_overlapping_terms`
-- before its term actually exists (migration 0043's renewal-intent design)
-- — that reservation now has to be scoped to the same group the eventual
-- term will belong to, or a pending Zumba renewal would wrongly reserve/
-- chain against a Main Gym term's dates.

alter table payments add column renewal_group_id uuid;
alter table payments
  add constraint payments_renewal_group_id_org_fkey
  foreign key (renewal_group_id, organization_id) references plan_groups (id, organization_id) on delete restrict;

-- ── sell_membership_write: group-aware (migration 0056's atomic RPC) ────
-- New parameter, so the old 13-arg signature is dropped explicitly first —
-- create-or-replace with a changed argument list creates a new overload
-- rather than replacing the old one (the same trap complete_gym_signup's
-- own migration already documents).

drop function if exists public.sell_membership_write(
  uuid, uuid, uuid, uuid, text, date, date, bigint, bigint, text, text, uuid, uuid[]
);

create or replace function public.sell_membership_write(
  p_organization_id uuid,
  p_member_id uuid,
  p_branch_id uuid,
  p_plan_id uuid,
  p_plan_name_snapshot text,
  p_start_date date,
  p_end_date date,
  p_agreed_price_minor bigint,
  p_list_price_minor bigint,
  p_currency text,
  p_price_override_reason text,
  p_trainer_id uuid,
  p_group_id uuid,
  p_superseded_ids uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_new_id uuid;
  v_cancelled_count int;
  v_expected_count int;
begin
  if not (
    p_organization_id = any (app.current_user_org_ids())
    and p_branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(p_organization_id)
  ) then
    raise exception 'Not authorized to sell a membership for this member.' using errcode = '42501';
  end if;

  v_expected_count := coalesce(array_length(p_superseded_ids, 1), 0);
  if v_expected_count > 0 then
    -- group_id in the WHERE clause is defense-in-depth, independent of the
    -- caller's own group-scoped overlap query: this DEFINER function must
    -- never cancel a term outside the group being sold into, even if a
    -- future caller got that filtering wrong.
    update member_subscriptions
    set status = 'cancelled'
    where id = any (p_superseded_ids)
      and organization_id = p_organization_id
      and member_id = p_member_id
      and group_id = p_group_id
      and status in ('active', 'frozen');
    get diagnostics v_cancelled_count = row_count;

    if v_cancelled_count <> v_expected_count then
      raise exception 'This member''s membership changed since it was last checked -- please try again.'
        using errcode = 'P0002';
    end if;
  end if;

  insert into member_subscriptions (
    organization_id, member_id, branch_id, plan_id, plan_name_snapshot,
    start_date, end_date, agreed_price_minor, list_price_minor, currency,
    price_override_reason, trainer_id, group_id
  ) values (
    p_organization_id, p_member_id, p_branch_id, p_plan_id, p_plan_name_snapshot,
    p_start_date, p_end_date, p_agreed_price_minor, p_list_price_minor, p_currency,
    p_price_override_reason, p_trainer_id, p_group_id
  )
  returning id into v_new_id;

  return v_new_id;
end;
$$;

revoke execute on function public.sell_membership_write(
  uuid, uuid, uuid, uuid, text, date, date, bigint, bigint, text, text, uuid, uuid, uuid[]
) from public, anon;
grant execute on function public.sell_membership_write(
  uuid, uuid, uuid, uuid, text, date, date, bigint, bigint, text, text, uuid, uuid, uuid[]
) to authenticated, service_role;
