-- Read-mostly check for migration 0119. Everything is rolled back: the block
-- ends with an intentional exception whose message is the result. DEV first.
do $$
declare
  r record;
  v_owner uuid; v_org uuid; v_n uuid;
  visible_normal int; visible_isolated int; visible_after_restore int;
  anon_exec boolean; auth_exec boolean; svc_exec boolean; pol text;
begin
  -- Find an owner whose gym is allowed to be flagged for deletion (a gym with
  -- AutoPay set up refuses it), trying each in turn without keeping any change.
  for r in select user_id, organization_id from public.staff_memberships
           where role = 'owner' and access_status = 'active' order by created_at loop
    begin
      update public.organizations set deletion_requested_at = now() where id = r.organization_id;
      update public.organizations set deletion_requested_at = null where id = r.organization_id;
      v_owner := r.user_id; v_org := r.organization_id; exit;
    exception when others then null;
    end;
  end loop;
  if v_owner is null then raise exception 'No owner whose gym can be flagged for deletion on this database.'; end if;

  insert into public.notifications (organization_id, type, title) values (v_org, 'member_added', 'verify 0119') returning id into v_n;
  insert into public.notification_reads (notification_id, user_id) values (v_n, v_owner);

  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into visible_normal from public.notification_reads where notification_id = v_n;
  reset role;

  update public.organizations set deletion_requested_at = now() where id = v_org;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into visible_isolated from public.notification_reads where notification_id = v_n;
  reset role;

  update public.organizations set deletion_requested_at = null where id = v_org;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into visible_after_restore from public.notification_reads where notification_id = v_n;
  reset role;

  select has_function_privilege('anon', 'app.notification_gym_isolated(uuid)', 'execute'),
         has_function_privilege('authenticated', 'app.notification_gym_isolated(uuid)', 'execute'),
         has_function_privilege('service_role', 'app.notification_gym_isolated(uuid)', 'execute')
    into anon_exec, auth_exec, svc_exec;
  select qual into pol from pg_policies where tablename = 'notification_reads' and policyname = 'gym_deletion_child_isolation';

  raise exception E'\n=== 0119 VERIFY (rolled back) ===\n[%] read mark visible to owner normally (expect 1): %\n[%] hidden while gym is isolated for deletion (expect 0): %\n[%] visible again after deletion is cancelled (expect 1): %\n[%] anon cannot execute helper (expect false): %\n[%] authenticated + service_role can execute (expect true,true): %,%\npolicy: %',
    case when visible_normal = 1 then 'PASS' else 'FAIL' end, visible_normal,
    case when visible_isolated = 0 then 'PASS' else 'FAIL' end, visible_isolated,
    case when visible_after_restore = 1 then 'PASS' else 'FAIL' end, visible_after_restore,
    case when not anon_exec then 'PASS' else 'FAIL' end, anon_exec,
    case when auth_exec and svc_exec then 'PASS' else 'FAIL' end, auth_exec, svc_exec, pol;
end $$;
