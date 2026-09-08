-- Audit findings L-1 and L-2 (low).
--
-- M-2 (the rejecter written into `confirmed_by`) was fixed separately in
-- migration `0051` by another session, with dedicated `rejected_by` /
-- `rejected_at` columns. This migration originally carried its own version
-- of that fix; it is dropped here rather than shipped alongside, since two
-- column pairs for one transition is worse than either alone.
--
-- ─────────────────────────────────────────────────────────────────────────
-- L-1: the invoice prefix is rewritten on every allocation
-- ─────────────────────────────────────────────────────────────────────────
--
-- `next_invoice_number` upserts with `prefix = excluded.prefix`, and the
-- prefix its callers pass is derived from the organization's CURRENT name
-- (deriveInvoicePrefix in features/payments/invoice-number.ts). So renaming
-- a gym mid-sequence changes the prefix of every subsequent number while
-- the counter keeps running: IY-2026-0041, IY-2026-0042, then a rename, then
-- NG-2026-0043. One invoice book, two identities, and no way to tell from a
-- number which gym issued it.
--
-- The stored prefix now wins: it is written when the sequence row is first
-- created and never overwritten, and the returned number is built from the
-- stored value rather than from the argument. A rename no longer reaches
-- numbers already in flight.
--
-- ─────────────────────────────────────────────────────────────────────────
-- L-2: the year is printed but the sequence never resets
-- ─────────────────────────────────────────────────────────────────────────
--
-- `period_key` has been the literal 'ALL' since 0009, so one counter runs
-- for the life of the branch — while the number printed a year taken from
-- `now()`. On 1 January the year in the string changes and the counter does
-- not, so 2027 opens at IY-2027-0043. The year looks like it scopes the
-- sequence and does not scope anything.
--
-- Made real: `period_key` is now the calendar year, so each year opens its
-- own book at 0001 — which is what the format has been claiming all along.
-- The year is resolved in the ORGANIZATION's own timezone, not the server's:
-- `to_char(now(), 'YYYY')` would roll the book over at 05:30 IST on 1
-- January for an Asia/Kolkata gym, which is the same class of bug P0.1
-- fixed across the dashboard and M-11 fixed in the reminders cron.
--
-- The existing 'ALL' rows are seeded forward below so this year's numbering
-- CONTINUES rather than restarting into numbers already issued.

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
  v_prefix text;
  v_year text;
begin
  -- The gym's own calendar year. Falls back to UTC only if the
  -- organization has somehow gone missing, which cannot happen for a real
  -- payment (branch_id is a composite FK back to it).
  select to_char(timezone(coalesce(o.default_timezone, 'UTC'), now()), 'YYYY')
    into v_year
  from public.organizations o
  where o.id = p_organization_id;
  v_year := coalesce(v_year, to_char(timezone('UTC', now()), 'YYYY'));

  insert into document_sequences (organization_id, branch_id, doc_type, period_key, prefix, next_value)
  values (p_organization_id, p_branch_id, 'invoice', v_year, p_prefix, 1)
  on conflict (organization_id, branch_id, doc_type, period_key)
  -- L-1: `prefix` is deliberately NOT in the update list. Whatever named
  -- this year's book keeps naming it; a rename is picked up by next year's
  -- row, which is the only point at which changing it is safe.
  do update set next_value = document_sequences.next_value + 1
  returning next_value, padding, prefix into v_value, v_padding, v_prefix;

  return v_prefix || '-' || v_year || '-' || lpad(v_value::text, v_padding, '0');
end;
$$;

-- Carry every existing counter into its organization's current year, so the
-- first number issued after this migration is the one that would have been
-- issued anyway. `next_value` holds the LAST number used (0009's upsert
-- returns the post-increment value), so copying it means the next
-- allocation returns next_value + 1 — continuous, no collision with an
-- invoice already sent, and no gap.
--
-- The 'ALL' rows are left in place rather than deleted: they are the record
-- of where each branch's lifetime count reached, and nothing reads them
-- once period_key is a year.
insert into document_sequences (organization_id, branch_id, doc_type, period_key, prefix, next_value, padding)
select
  d.organization_id,
  d.branch_id,
  d.doc_type,
  to_char(timezone(coalesce(o.default_timezone, 'UTC'), now()), 'YYYY'),
  d.prefix,
  d.next_value,
  d.padding
from document_sequences d
join public.organizations o on o.id = d.organization_id
where d.doc_type = 'invoice'
  and d.period_key = 'ALL'
on conflict (organization_id, branch_id, doc_type, period_key)
do update set next_value = greatest(document_sequences.next_value, excluded.next_value);

-- Grants are unchanged from 0047: service_role only. Re-stated because
-- `create or replace function` keeps existing grants, and stating them is
-- cheaper than assuming that stays true.
revoke execute on function public.next_invoice_number(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.next_invoice_number(uuid, uuid, text) to service_role;
