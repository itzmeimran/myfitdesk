-- Audit finding C-2 (critical): any staff member could reset or delete the
-- invoice counter, which both corrupts the gym's invoice numbering and — via
-- the partial unique index payments_invoice_number_uq — makes every
-- subsequent cash/card payment at that branch fail to insert with a
-- duplicate-key error. Verified against the live project: a staff token
-- updated 2 document_sequences rows.
--
-- The hole is `document_sequences_write`, a `for all` policy granted to
-- app.is_owner_or_staff(). It exists because next_invoice_number() is
-- SECURITY INVOKER — it runs as the caller, so it needed the caller to hold
-- write access on the table.
--
-- So the policy cannot simply be dropped: that would break every payment.
-- The allocator becomes SECURITY DEFINER first (it is the only thing that
-- should ever touch this table), and only then does the blanket write policy
-- go away. This leaves document_sequences in the same shape as
-- payment_provider_events: RLS on, reachable only by the service role and by
-- this one definer function.
--
-- Also sets an explicit search_path on both allocators, which the Supabase
-- security advisor flags on every SECURITY DEFINER function and which is
-- mandatory once they run as the owner (audit finding L-6, partially).

-- 1. The allocator runs as its owner (postgres), like complete_gym_signup.
--    Body is unchanged from migration 0009 apart from the security clauses.
create or replace function public.next_invoice_number(
  p_organization_id uuid,
  p_branch_id uuid,
  p_prefix text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_value bigint;
  v_padding smallint;
begin
  insert into document_sequences (organization_id, branch_id, doc_type, period_key, prefix, next_value)
  values (p_organization_id, p_branch_id, 'invoice', 'ALL', p_prefix, 1)
  on conflict (organization_id, branch_id, doc_type, period_key)
  do update set next_value = document_sequences.next_value + 1, prefix = excluded.prefix
  returning next_value, padding into v_value, v_padding;

  return p_prefix || '-' || to_char(now(), 'YYYY') || '-' || lpad(v_value::text, v_padding, '0');
end;
$$;

-- The platform allocator has the same shape. It is only ever called by the
-- service client (which bypasses RLS), so this changes no behaviour — it just
-- stops it depending on that being true forever, and clears the same advisor
-- warning.
create or replace function public.next_platform_invoice_number()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_value bigint;
  v_padding smallint;
begin
  insert into platform_document_sequences (doc_type, prefix, next_value)
  values ('platform_invoice', 'MFD', 1)
  on conflict (doc_type)
  do update set next_value = platform_document_sequences.next_value + 1
  returning next_value, padding into v_value, v_padding;

  return 'MFD-' || to_char(now(), 'YYYY') || '-' || lpad(v_value::text, v_padding, '0');
end;
$$;

-- 2. Now that nothing needs caller-side write access, remove it.
drop policy if exists document_sequences_write on public.document_sequences;

-- The select policy stays: it is read-only, org-scoped, and harmless. Nothing
-- in the app reads it today, but a future "what invoice number are we on?"
-- screen is a reasonable thing for an owner to want, and leaving it costs
-- nothing. Write access is the part that was dangerous.

-- 3. Neither allocator should be callable directly by a signed-in user — the
--    app only ever reaches them through a server action. Revoking anon keeps
--    them off the public REST surface entirely (audit finding L-5's family).
revoke execute on function public.next_invoice_number(uuid, uuid, text) from anon;
revoke execute on function public.next_platform_invoice_number() from anon, authenticated;
