-- Post-check for migration 0119 on PROD. READ-ONLY: it writes nothing. The block
-- ends with an intentional exception, and that message is the result (the SQL
-- Editor shows it in red; that is expected).
--
-- Run it AFTER 0119_notification_reads_isolation_perf.sql. Expected:
--   * every CHECK line says PASS,
--   * each user's reads_visible is the same as BEFORE (numbers below), because
--     no gym is under deletion, so the new rule must hide exactly nothing,
--   * the Oxygen Gym owner (c7ab28e5 | e339d2fe) goes from ~4114 ms to well
--     under 500 ms.
--
-- BEFORE (measured on Prod 2026-10-19, same block, before 0119):
--   0cdb691b|0eb94570|owner|unread=0  |reads_visible=121|966ms
--   57604a71|e339d2fe|staff|unread=522|reads_visible=56 |504ms
--   646a1bee|f8437dab|owner|unread=51 |reads_visible=21 |160ms
--   a7dc1984|0eb94570|staff|unread=63 |reads_visible=20 |144ms
--   a7dc1984|64e3fad0|owner|unread=5  |reads_visible=20 |23ms
--   c7ab28e5|e339d2fe|owner|unread=97 |reads_visible=589|4114ms
-- "unread" can legitimately drift a little if new notifications arrived since.

do $$
declare
  r record; out text := ''; v_unread int; v_vis int; t0 timestamptz; ms numeric;
  v_policy text; v_flagged int; v_jobs int;
  anon_x boolean; auth_x boolean; svc_x boolean; fn_def text;
begin
  select qual into v_policy from pg_policies
    where schemaname = 'public' and tablename = 'notification_reads' and policyname = 'gym_deletion_child_isolation';
  select count(*) into v_flagged from public.organizations where deletion_requested_at is not null;
  select count(*) into v_jobs from public.gym_deletion_jobs where state in ('quarantined', 'purging', 'completed');

  select has_function_privilege('anon', 'app.notification_gym_isolated(uuid)', 'execute'),
         has_function_privilege('authenticated', 'app.notification_gym_isolated(uuid)', 'execute'),
         has_function_privilege('service_role', 'app.notification_gym_isolated(uuid)', 'execute')
    into anon_x, auth_x, svc_x;
  select pg_get_functiondef('app.notification_gym_isolated(uuid)'::regprocedure) into fn_def;

  for r in select m.user_id, m.organization_id, m.role from public.staff_memberships m
           where m.access_status = 'active'
             and exists (select 1 from public.notification_reads x where x.user_id = m.user_id)
           order by m.user_id, m.organization_id loop
    perform set_config('request.jwt.claims', json_build_object('sub', r.user_id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    t0 := clock_timestamp();
    select public.unread_notification_count(r.organization_id) into v_unread;
    ms := extract(milliseconds from clock_timestamp() - t0);
    select count(*) into v_vis from public.notification_reads;
    reset role;
    out := out || E'\n' || left(r.user_id::text, 8) || '|' || left(r.organization_id::text, 8) || '|' || r.role
        || '|unread=' || v_unread || '|reads_visible=' || v_vis || '|' || round(ms) || 'ms';
  end loop;

  raise exception E'\n=== 0119 PROD CHECK (read-only) ===\nCHECK [%] policy now uses the cheap helper: %\nCHECK [%] helper exists and is security definer: %\nCHECK [%] anon cannot execute it (expect false): %\nCHECK [%] authenticated + service_role can (expect true,true): %,%\nINFO  gyms flagged for deletion: %, deletion jobs: % (both were 0 before)\n--- per user, compare with the BEFORE list at the top of this file ---%',
    case when v_policy like '%notification_gym_isolated%' and v_policy not like '%gym_row_isolated%' then 'PASS' else 'FAIL' end, v_policy,
    case when fn_def ilike '%security definer%' then 'PASS' else 'FAIL' end, 'ok',
    case when not anon_x then 'PASS' else 'FAIL' end, anon_x,
    case when auth_x and svc_x then 'PASS' else 'FAIL' end, auth_x, svc_x,
    v_flagged, v_jobs, out;
end $$;
