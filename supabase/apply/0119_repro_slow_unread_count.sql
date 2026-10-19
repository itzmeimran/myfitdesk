-- Reproduces the slow unread-notification count seen on Prod on 2026-10-17.
--
-- SAFE TO RUN: everything it seeds is rolled back. The block ends by raising an
-- exception on purpose, and that exception message IS the result (the SQL
-- Editor shows it as an error; ignore the red colour). Run on DEV only.
--
-- What it does, inside one transaction:
--   1. picks the first owner on this database,
--   2. seeds ~700 notifications and ~590 read marks for that owner, which is
--      the size of The Oxygen Gym's data on Prod,
--   3. times public.unread_notification_count() as that owner under RLS, the
--      exact call the dashboard makes on every page load,
--   4. times writing one read mark as that owner (the guard trigger path),
--   5. rolls it all back.
--
-- Expected BEFORE migration 0119: several seconds for step 3 (Prod: ~4300 ms
-- for 587 read marks). Expected AFTER: a few milliseconds.
-- Timing grows with the number of read marks, so raise v_notifs / v_reads to
-- see it get worse.

do $$
declare
  v_notifs int := 700;
  v_reads  int := 590;
  v_owner uuid; v_org uuid;
  t0 timestamptz; t1 timestamptz; t2 timestamptz; t3 timestamptz;
  v_count int; v_new uuid;
  v_policy text;
begin
  select user_id, organization_id into v_owner, v_org
    from public.staff_memberships where role = 'owner' and access_status = 'active'
    order by created_at limit 1;
  if v_owner is null then raise exception 'No active owner found on this database.'; end if;

  select string_agg(policyname, ', ') into v_policy from pg_policies
    where schemaname = 'public' and tablename = 'notification_reads';

  insert into public.notifications (organization_id, type, title, description)
    select v_org, 'member_added', 'repro ' || g, 'repro' from generate_series(1, v_notifs) g;

  insert into public.notification_reads (notification_id, user_id)
    select id, v_owner from public.notifications
     where organization_id = v_org and title like 'repro %' limit v_reads;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;

  t0 := clock_timestamp();
  select public.unread_notification_count(v_org) into v_count;
  t1 := clock_timestamp();

  -- one more notification (created as the table owner would be), then mark it
  -- read as the owner, to time the write-side guard.
  reset role;
  insert into public.notifications (organization_id, type, title, description)
    values (v_org, 'member_added', 'repro extra', 'repro') returning id into v_new;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  t2 := clock_timestamp();
  insert into public.notification_reads (notification_id, user_id) values (v_new, v_owner);
  t3 := clock_timestamp();

  raise exception E'\n=== REPRO RESULT (rolled back) ===\nread marks seeded: %\nunread_notification_count() returned % in % ms\nwriting one read mark took % ms\npolicies on notification_reads: %\n(Prod measured 4325 ms for the count with 587 read marks.)',
    v_reads, v_count,
    round(extract(milliseconds from t1 - t0)::numeric, 1),
    round(extract(milliseconds from t3 - t2)::numeric, 1),
    v_policy;
end $$;
