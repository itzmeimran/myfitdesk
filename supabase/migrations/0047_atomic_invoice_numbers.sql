-- Audit finding M-1 (medium): invoice numbers are neither gapless nor
-- guaranteed.
--
-- Two separate problems, one cause — allocation and the write that uses the
-- number were never in the same transaction:
--
--   1. NOT GAPLESS. recordPaymentCore and confirmPayment both called
--      next_invoice_number() and *then* wrote the payment. A failed insert,
--      a guarded update that matched nothing (a double submit, or a gateway
--      webhook settling the same payment a moment earlier), or any error in
--      between consumed a number that no document will ever carry. An
--      invoice sequence with holes in it is exactly what a numbering
--      requirement exists to prevent. The gateway webhook already had the
--      right shape — guarded update first, allocate only for a row it
--      actually moved — but that only narrows the window, it does not close
--      it: the allocate-then-attach pair is still two statements.
--
--   2. NOT GUARANTEED. 14 succeeded payments in the live database carry no
--      invoice number at all. allocateInvoiceNumber() returns null rather
--      than throwing, deliberately (a payment must never fail over a
--      numbering hiccup) — but nothing ever went back for them.
--
-- Fixed by making "allocate a number and put it on this payment" a single
-- statement. attach_invoice_number() does both inside one function body, so
-- the sequence increment and the payment's number commit or roll back
-- together; there is no longer a moment where a number exists and the
-- document does not.
--
-- SECURITY DEFINER is load-bearing here, not incidental: since 0025 a staff
-- member can INSERT a payment but cannot UPDATE one (confirming is
-- owner-only). Without definer rights, "insert, then attach the number"
-- would silently leave every staff-recorded cash payment unnumbered — the
-- RLS-filtered update returns zero rows rather than an error. The function
-- writes exactly one column and re-checks the caller's organization itself.

create or replace function public.attach_invoice_number(
  p_payment_id uuid,
  p_prefix text
)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_branch uuid;
  v_status text;
  v_existing text;
  v_number text;
begin
  -- FOR UPDATE serialises two callers racing to number the same payment
  -- (a double submit, or a webhook and an owner's confirm arriving
  -- together); the loser then sees v_existing set and returns it.
  select organization_id, branch_id, status, invoice_number
    into v_org, v_branch, v_status, v_existing
  from public.payments
  where id = p_payment_id
  for update;

  if not found then
    return null;
  end if;

  -- The caller must belong to the payment's organization. auth.uid() is
  -- null for the service role — the payments webhook and the reminders
  -- cron, which have no signed-in user and already bypass RLS entirely —
  -- so that case is allowed through rather than being handed a membership
  -- check it can never satisfy.
  if (select auth.uid()) is not null
     and not (v_org = any (app.current_user_org_ids())) then
    raise exception 'attach_invoice_number: not a member of that organization'
      using errcode = '42501';
  end if;

  -- Only a settled payment gets a number. A pending or rejected one must
  -- not consume one it will never use — that is problem 1 above.
  if v_status <> 'succeeded' then
    return null;
  end if;

  if v_existing is not null then
    return v_existing;
  end if;

  v_number := public.next_invoice_number(v_org, v_branch, p_prefix);

  update public.payments
  set invoice_number = v_number
  where id = p_payment_id;

  return v_number;
end;
$$;

-- Both revokes, per the lesson recorded in 0038/0040.
revoke execute on function public.attach_invoice_number(uuid, text) from public, anon;
grant execute on function public.attach_invoice_number(uuid, text) to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────
-- Backfill: every already-succeeded payment that never got a number.
--
-- Ordered by paid_at (then created_at, then id, so the order is total and
-- the result is reproducible), so the numbers issued read in the order the
-- money actually arrived rather than in whatever order Postgres returns
-- rows. They continue from each branch's current next_value — these are new
-- numbers now, not retrospective ones slotted into the past, because the
-- numbers that would have been theirs were never issued to anything.
--
-- Runs as the migration's own role, so RLS and the caller check above do
-- not apply. Safe to re-run: the where clause excludes anything already
-- numbered.
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  r record;
  v_prefix text;
  v_number text;
  v_count integer := 0;
begin
  for r in
    select p.id, p.organization_id, p.branch_id, o.name as org_name
    from public.payments p
    join public.organizations o on o.id = p.organization_id
    where p.status = 'succeeded'
      and p.invoice_number is null
    order by p.paid_at, p.created_at, p.id
  loop
    -- Mirrors deriveInvoicePrefix() in src/features/payments/invoice-number.ts:
    -- the first alphanumeric of each word, upper-cased, first 4 characters,
    -- falling back to 'INV'. Kept in step by hand, same as the rest of this
    -- schema's hand-authored types.
    v_prefix := coalesce(
      nullif(
        left(upper(array_to_string(
          array(select left(w, 1) from unnest(regexp_split_to_array(r.org_name, '[^A-Za-z0-9]+')) as w where w <> ''),
          ''
        )), 4),
        ''
      ),
      'INV'
    );

    v_number := public.next_invoice_number(r.organization_id, r.branch_id, v_prefix);
    update public.payments set invoice_number = v_number where id = r.id;
    v_count := v_count + 1;
  end loop;

  raise notice 'attach_invoice_number backfill: numbered % previously unnumbered succeeded payments', v_count;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- With allocation now only ever reached through attach_invoice_number(),
-- no application code calls next_invoice_number() directly any more
-- (verified across src/ — the only remaining caller is the function above
-- and this migration). C-2 kept the `authenticated` grant on it precisely
-- because payments broke without it; that is no longer true, and leaving it
-- would let any staff token burn invoice numbers in a loop — the same
-- till-jamming shape C-2 closed from the other side, since
-- payments.invoice_number is uniquely indexed per branch.
--
-- attach_invoice_number() is SECURITY DEFINER and owned by the migration
-- role, so it keeps calling this regardless of the caller's own grants.
--
-- Both revokes, per 0038/0040. Confirm afterwards with:
--   select has_function_privilege('authenticated',
--     'public.next_invoice_number(uuid,uuid,text)', 'execute');  -- expect false
--   select has_function_privilege('service_role',
--     'public.next_invoice_number(uuid,uuid,text)', 'execute');  -- expect true
revoke execute on function public.next_invoice_number(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.next_invoice_number(uuid, uuid, text) to service_role;
