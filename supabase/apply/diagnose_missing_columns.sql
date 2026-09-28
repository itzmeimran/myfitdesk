-- ===========================================================================
-- DIAGNOSTIC: does whatsapp_messages actually have every column the
-- Message History query selects?
--
-- Strictly READ-ONLY. Safe to re-run any time.
--
-- The app's query (listWhatsAppMessagePage) selects:
--   id, member_id, phone_number_e164, template_name, category, status,
--   created_at, sent_at, delivered_at, read_at, origin, recipient_role,
--   notification_type, credits_used, error_code, error_message,
--   meta_message_id, attempts, max_attempts, next_attempt_at, sender_mode
--
-- If PostgREST can't find even ONE of these columns, the whole select fails
-- with a 42703 error -- and the app's own error handling silently converts
-- that into "0 messages, page 1 of 1", which is indistinguishable in the UI
-- from there genuinely being no messages. This checks for exactly that gap.
-- ===========================================================================

with required(col) as (
  values ('id'), ('member_id'), ('phone_number_e164'), ('template_name'),
         ('category'), ('status'), ('created_at'), ('sent_at'),
         ('delivered_at'), ('read_at'), ('origin'), ('recipient_role'),
         ('notification_type'), ('credits_used'), ('error_code'),
         ('error_message'), ('meta_message_id'), ('attempts'),
         ('max_attempts'), ('next_attempt_at'), ('sender_mode'), ('direction')
),
present as (
  select column_name from information_schema.columns
   where table_schema = 'public' and table_name = 'whatsapp_messages'
)
select r.col as required_column,
       case when p.column_name is not null then 'present' else '*** MISSING ***' end as status
  from required r
  left join present p on p.column_name = r.col
 order by (p.column_name is null) desc, r.col;
