-- Device removal and recovery both use the membership's inclusive IST dates.
create or replace function app.k90_membership_current(p_member_id uuid, p_now timestamptz)
returns boolean language sql stable security definer set search_path = pg_catalog as $$
  with day as (select (p_now at time zone 'Asia/Kolkata')::date as today)
  select exists (
    select 1
    from public.members m
    join public.member_subscriptions s on s.member_id = m.id and s.organization_id = m.organization_id
    cross join day
    where m.id = p_member_id and m.status = 'active' and m.deleted_at is null
      and s.status = 'active' and s.deleted_at is null
      and day.today between s.start_date and s.end_date
      and not app.k90_membership_frozen(m.id, day.today)
  );
$$;
-- Device removal and recovery both use the membership's inclusive IST dates.
create or replace function app.k90_membership_current(p_member_id uuid, p_now timestamptz)
returns boolean language sql stable security definer set search_path = pg_catalog as $$
  with day as (select (p_now at time zone 'Asia/Kolkata')::date as today)
  select exists (
    select 1
    from public.members m
    join public.member_subscriptions s on s.member_id = m.id and s.organization_id = m.organization_id
    cross join day
    where m.id = p_member_id and m.status = 'active' and m.deleted_at is null
      and s.status = 'active' and s.deleted_at is null
      and day.today between s.start_date and s.end_date
      and not app.k90_membership_frozen(m.id, day.today)
  );
$$;
