-- Read-only. What happened in the most recent combined-reply trial: one row per command, times in IST.
with t as (select * from app.biometric_batch_trials order by created_at desc limit 1)
select (select outcome from t) trial_outcome, c.kind, c.status, c.result_code,
       to_char(c.created_at at time zone 'Asia/Kolkata', 'HH24:MI:SS') clicked,
       to_char(c.sent_at at time zone 'Asia/Kolkata', 'HH24:MI:SS') sent,
       to_char(c.completed_at at time zone 'Asia/Kolkata', 'HH24:MI:SS') done,
       c.batch_lead_id is not null as went_in_combined_reply, left(c.result_detail, 80) detail
  from public.biometric_device_commands c, t
 where c.member_id = t.member_id and c.created_at >= t.created_at and c.kind <> 'sync_users'
 order by c.created_at, case c.kind when 'upsert_user' then 0 when 'authorize_user' then 1 else 2 end;
