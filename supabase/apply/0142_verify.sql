-- Read-only check after applying 0142 to the selected project.
select 'allocator_prefers_member_code' as name,
  position('member_code' in pg_get_functiondef('public.allocate_biometric_enrollment(uuid,uuid)'::regprocedure)) > 0 as passed;
