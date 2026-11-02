-- Read-only deployment checks for 0161 (team member face and fingerprint enrolment). One result table.
-- Behaviour on a real device is a separate test: see STAFF-DEVICE-ENROLLMENT-HANDOFF.md.
with f(name, oid) as (values
 ('holder', to_regprocedure('app.biometric_holder_active(uuid,uuid,uuid)')),
 ('staff_ready', to_regprocedure('app.biometric_existing_staff_credential_target_ready(uuid,uuid)')),
 ('queue', to_regprocedure('public.queue_staff_biometric_command(text,uuid,uuid,integer)')),
 ('list', to_regprocedure('public.list_staff_devices(uuid)')),
 ('remove', to_regprocedure('public.remove_staff_door_access(uuid,uuid)')),
 ('guard', to_regprocedure('app.biometric_command_identity_guard()')),
 ('claim', to_regprocedure('public.claim_next_biometric_command(text)')),
 ('authorize', to_regprocedure('public.authorize_biometric_handback(text,text)')),
 ('prep', to_regprocedure('public.prepare_biometric_handback(text,text)')),
 ('prep_type', to_regprocedure('public.prepare_biometric_handback_for_type(text,text,integer,integer)')),
 ('validate', to_regprocedure('public.validate_biometric_handback(text,bigint)')),
 ('complete', to_regprocedure('app.complete_biometric_command_before_install(text,bigint,integer,text)')),
 ('batch', to_regprocedure('app.biometric_batch_allowed(uuid,uuid)'))
), d as (select name, oid, case when oid is null then '' else pg_get_functiondef(oid) end def from f)
select check_name, case when coalesce(ok,false) then 'PASS' else 'FAIL' end result from (values
 ('holder helper and staff readiness helper exist', (select count(*) from d where name in ('holder','staff_ready') and oid is not null)=2),
 ('owner-facing functions exist', (select count(*) from d where name in ('queue','list','remove') and oid is not null)=3),
 ('insert guard admits a team member for the enrolment commands, never set_validity',
   (select def like '%new.kind in (''upsert_user'', ''authorize_user'', ''enroll_face'', ''enroll_fingerprint'')%'
        and def like '%app.biometric_holder_active(null, e.staff_membership_id, e.organization_id)%'
        and def like '%new.kind in (''upsert_user'', ''set_validity'') and new.member_id is not null%' from d where name='guard')),
 ('dispatcher keeps a team member''s enrolment commands only while enabled and not disabled',
   (select def like '%e.enabled and app.biometric_holder_active(null,e.staff_membership_id,e.organization_id)%' from d where name='claim')),
 ('dispatcher only recomputes a date window for a member',
   (select def like '%v_dev.push_dialect=''acc'' and v_cmd.member_id is not null%' from d where name='claim')),
 ('dispatcher still keeps the member rules and the removal proof',
   (select def like '%m.deleted_at is null or c.kind in (''delete_user'',''delete_authorization'')%'
        and def like '%insert into app.biometric_removal_checks%' from d where name='claim')),
 ('all four hand-back functions use the holder helper',
   (select count(*) from d where name in ('authorize','prep','prep_type','validate') and def like '%app.biometric_holder_active(%')=4),
 ('hand-back functions no longer require a member row',
   (select count(*) from d where name in ('authorize','prep','prep_type','validate') and def like '%join public.members%')=0),
 ('completion locates the identity without a member',
   (select def like '%member_id is not distinct from v_cmd.member_id%' from d where name='complete')),
 ('a team member is never in the combined new-member reply',
   (select def like '%select p_member is not null and exists%' from d where name='batch')),
 ('helpers closed to every client role',
   (select not has_function_privilege('anon',oid,'execute') and not has_function_privilege('authenticated',oid,'execute')
        and not has_function_privilege('service_role',oid,'execute') from d where name='holder')
   and (select not has_function_privilege('authenticated',oid,'execute') and not has_function_privilege('service_role',oid,'execute') from d where name='staff_ready')),
 ('owner-facing functions: signed-in only, not anon',
   (select bool_and(has_function_privilege('authenticated',oid,'execute') and not has_function_privilege('anon',oid,'execute')) from d where name in ('queue','list','remove'))),
 ('hand-back and dispatcher functions still service-role only',
   (select bool_and(has_function_privilege('service_role',oid,'execute') and not has_function_privilege('anon',oid,'execute')
        and not has_function_privilege('authenticated',oid,'execute')) from d where name in ('claim','prep','prep_type','validate'))),
 -- 0136 closed this one to every role on purpose (superseded by prepare_biometric_handback_for_type).
 ('retired authorize hand-back function stays closed to every role',
   (select not has_function_privilege('anon',oid,'execute') and not has_function_privilege('authenticated',oid,'execute')
        and not has_function_privilege('service_role',oid,'execute') from d where name='authorize'))
) as c(check_name, ok)
order by result, check_name;
