-- Standalone bigint sequences used as column defaults (not identity columns),
-- extracted from pg_sequences. Must exist before 0003_tables.sql, since a
-- column default of the form `nextval('x'::regclass)` resolves the sequence
-- at CREATE TABLE parse time.

CREATE SEQUENCE public.admin_audit_log_id_seq AS bigint;
CREATE SEQUENCE public.audit_log_id_seq AS bigint;
CREATE SEQUENCE public.inventory_transactions_id_seq AS bigint;
CREATE SEQUENCE public.query_perf_events_id_seq AS bigint;
