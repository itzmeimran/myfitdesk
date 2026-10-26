select 'fingerprint_command' as check_name, app.biometric_command_text_for('acc','enroll_fingerprint','149','Test',0) = E'ENROLL_BIO TYPE=1\tNO=0\tPIN=149\tRETRY=3\tOVERWRITE=1' as passed
union all select 'face_command', app.biometric_command_text_for('acc','enroll_face','148','Test',0) = E'ENROLL_BIO TYPE=9\tNO=0\tPIN=148\tRETRY=3\tOVERWRITE=1'
union all select 'typed_handback', to_regprocedure('public.prepare_biometric_handback_for_type(text,text,integer,integer)') is not null
union all select 'service_only', has_function_privilege('service_role','public.prepare_biometric_handback_for_type(text,text,integer,integer)','EXECUTE') and not has_function_privilege('authenticated','public.prepare_biometric_handback_for_type(text,text,integer,integer)','EXECUTE')
union all select 'completion_handles_finger', position('enroll_fingerprint' in pg_get_functiondef('public.complete_biometric_command(text,bigint,integer,text)'::regprocedure))>0
union all select 'lost_handback_cleanup', position('enroll_fingerprint' in pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure))>0;

