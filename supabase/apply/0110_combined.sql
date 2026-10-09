-- Product-sale invoices and multi-line sales.
--
-- Before this, a product sale was exactly one product on one row of
-- `inventory_sales`, with no document and no way to sell two things to one
-- customer as one transaction. This adds:
--
--   1. `inventory_invoices` — one header per customer transaction (customer,
--      payment, date, totals, a gapless number). Product-sale invoices have
--      their own series (`INV-2026-0001`), separate from membership payment
--      receipts, because the two books are reconciled differently.
--   2. `inventory_sales.invoice_id` — each cart line stays an
--      `inventory_sales` row, so stock, batches, cost-of-goods snapshots,
--      returns and every report keep working per line, unchanged.
--   3. `record_inventory_invoice` — writes the header and every line in ONE
--      transaction by calling the existing, already-verified
--      `record_inventory_sale` once per line. Nothing about how stock is
--      deducted or cost is snapshotted is re-implemented.
--   4. A backfill that gives every existing sale its own invoice, oldest
--      first, so any past sale can be reprinted.
--
-- Invoices are written only through the function below: there is no insert,
-- update or delete policy for any client role.

begin;

create table public.inventory_invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  invoice_number text not null,
  member_id uuid,
  -- Snapshots, not joins: an invoice is a document, so a member being renamed
  -- or changing number later must not rewrite what was issued.
  customer_name text,
  customer_code text,
  customer_phone text,
  payment_method text not null check (payment_method in ('cash', 'upi', 'card', 'bank_transfer', 'cheque')),
  sale_date date not null,
  notes text,
  subtotal_minor bigint not null default 0 check (subtotal_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  base_amount_minor bigint not null default 0 check (base_amount_minor >= 0),
  gst_amount_minor bigint not null default 0 check (gst_amount_minor >= 0),
  total_minor bigint not null default 0 check (total_minor >= 0),
  currency char(3) not null default 'INR',
  idempotency_key text,
  request_payload jsonb,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, branch_id, invoice_number),
  foreign key (branch_id, organization_id) references public.branches (id, organization_id) on delete restrict,
  foreign key (member_id, organization_id) references public.members (id, organization_id) on delete set null (member_id)
);

create unique index inventory_invoices_idempotency_uq
  on public.inventory_invoices (organization_id, idempotency_key)
  where idempotency_key is not null;
create index inventory_invoices_branch_date_idx
  on public.inventory_invoices (organization_id, branch_id, sale_date desc, created_at desc);

alter table public.inventory_sales add column invoice_id uuid;
alter table public.inventory_sales
  add constraint inventory_sales_invoice_fk
  foreign key (invoice_id, organization_id) references public.inventory_invoices (id, organization_id) on delete restrict;
create index inventory_sales_invoice_idx on public.inventory_sales (invoice_id) where invoice_id is not null;

alter table public.inventory_invoices enable row level security;
alter table public.inventory_invoices force row level security;
create policy inventory_invoices_select on public.inventory_invoices for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );

-- Numbering: one counter per branch and calendar year, in the gym's own
-- timezone, in `document_sequences` under its own doc_type. Row-locked by the
-- upsert, so two people selling at once never share or skip a number, and
-- because it runs inside the same transaction as the sale, a failed sale
-- gives its number back.
create or replace function app.next_product_invoice_number(
  p_organization_id uuid,
  p_branch_id uuid,
  p_year text
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_value bigint;
  v_padding smallint;
  v_prefix text;
begin
  insert into public.document_sequences (organization_id, branch_id, doc_type, period_key, prefix, next_value, padding)
  values (p_organization_id, p_branch_id, 'product_invoice', p_year, 'INV', 1, 4)
  on conflict (organization_id, branch_id, doc_type, period_key)
  do update set next_value = public.document_sequences.next_value + 1
  returning next_value, padding, prefix into v_value, v_padding, v_prefix;
  return v_prefix || '-' || p_year || '-' || lpad(v_value::text, v_padding, '0');
end;
$$;
revoke all on function app.next_product_invoice_number(uuid, uuid, text) from public, anon, authenticated;

create or replace function public.record_inventory_invoice(
  p_organization_id uuid,
  p_branch_id uuid,
  p_member_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_payment_method text,
  p_sale_date date,
  p_notes text,
  p_lines jsonb,
  p_idempotency_key text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_date date := coalesce(p_sale_date, (now() at time zone 'Asia/Kolkata')::date);
  v_invoice_id uuid;
  v_existing public.inventory_invoices%rowtype;
  v_request jsonb;
  v_member record;
  v_name text := nullif(btrim(coalesce(p_customer_name, '')), '');
  v_phone text := nullif(btrim(coalesce(p_customer_phone, '')), '');
  v_code text;
  v_year text;
  v_number text;
  v_line record;
  v_sale_id uuid;
  v_currency character(3);
  v_count integer;
begin
  if not (
    p_organization_id = any (app.current_user_org_ids())
    and p_branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(p_organization_id)
  ) then
    raise exception 'Not authorized to record a sale for this branch.' using errcode = '42501';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'Add at least one product to the sale.' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_lines);
  if v_count < 1 then raise exception 'Add at least one product to the sale.' using errcode = '22023'; end if;
  if v_count > 50 then raise exception 'A sale can have at most 50 products.' using errcode = '22023'; end if;
  if p_payment_method is null or p_payment_method not in ('cash', 'upi', 'card', 'bank_transfer', 'cheque') then
    raise exception 'Choose a valid payment method.' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p_idempotency_key, '')), '') is null or length(p_idempotency_key) > 150 then
    raise exception 'Start a new sale.' using errcode = '22023';
  end if;
  if v_name is not null and length(v_name) > 120 then
    raise exception 'Customer name is too long.' using errcode = '22023';
  end if;
  if v_phone is not null and v_phone !~ '^\+?[0-9]{8,15}$' then
    raise exception 'Enter a valid customer phone number.' using errcode = '22023';
  end if;
  if v_date > v_today then raise exception 'Sale date cannot be in the future.' using errcode = '22023'; end if;

  v_request := jsonb_build_object('branch', p_branch_id, 'member', p_member_id, 'name', v_name,
    'phone', v_phone, 'method', p_payment_method, 'date', v_date, 'notes', p_notes, 'lines', p_lines);

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_organization_id::text || ':invoice:' || p_idempotency_key, 0)
  );
  select * into v_existing from public.inventory_invoices
  where organization_id = p_organization_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.branch_id <> p_branch_id or v_existing.created_by is distinct from auth.uid()
      or v_existing.request_payload is distinct from v_request then
      raise exception 'This submission was already used for a different sale. Start a new sale.' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;

  if p_member_id is not null then
    select first_name, last_name, member_code, phone_e164 into v_member
    from public.members
    where id = p_member_id and organization_id = p_organization_id
      and branch_id = p_branch_id and deleted_at is null;
    if not found then raise exception 'Choose a member from this branch.' using errcode = '22023'; end if;
    v_name := btrim(v_member.first_name || ' ' || coalesce(v_member.last_name, ''));
    v_code := v_member.member_code;
    v_phone := coalesce(v_member.phone_e164, v_phone);
  end if;

  select o.default_currency, to_char(timezone(coalesce(o.default_timezone, 'UTC'), now()), 'YYYY')
    into v_currency, v_year
  from public.organizations o where o.id = p_organization_id;
  v_number := app.next_product_invoice_number(p_organization_id, p_branch_id, v_year);

  insert into public.inventory_invoices (
    organization_id, branch_id, invoice_number, member_id, customer_name, customer_code,
    customer_phone, payment_method, sale_date, notes, currency, idempotency_key,
    request_payload, created_by
  ) values (
    p_organization_id, p_branch_id, v_number, p_member_id, v_name, v_code,
    v_phone, p_payment_method, v_date, nullif(btrim(coalesce(p_notes, '')), ''),
    coalesce(v_currency, 'INR'), p_idempotency_key, v_request, auth.uid()
  ) returning id into v_invoice_id;

  -- One line = one ordinary, fully-checked sale. record_inventory_sale does the
  -- stock lock, the expired-batch and oversell checks, the batch allocation and
  -- the cost snapshot; any line that fails raises and rolls back the lot,
  -- including the invoice number allocated above.
  for v_line in
    select ordinality as idx, value as line from jsonb_array_elements(p_lines) with ordinality
  loop
    if jsonb_typeof(v_line.line) <> 'object' then
      raise exception 'Check the products in this sale.' using errcode = '22023';
    end if;
    v_sale_id := public.record_inventory_sale(
      p_organization_id, p_branch_id,
      (v_line.line ->> 'product_id')::uuid,
      p_member_id,
      (v_line.line ->> 'quantity')::integer,
      (v_line.line ->> 'unit_price_minor')::bigint,
      coalesce((v_line.line ->> 'discount_minor')::bigint, 0),
      (v_line.line ->> 'gst_percent')::numeric,
      p_payment_method, v_date,
      nullif(btrim(coalesce(p_notes, '')), ''),
      p_idempotency_key || ':' || v_line.idx
    );
    update public.inventory_sales set invoice_id = v_invoice_id where id = v_sale_id;
  end loop;

  update public.inventory_invoices i set
    subtotal_minor = t.subtotal, discount_minor = t.discount, base_amount_minor = t.base,
    gst_amount_minor = t.gst, total_minor = t.total
  from (
    select coalesce(sum(quantity::bigint * unit_price_minor), 0) as subtotal,
           coalesce(sum(discount_minor), 0) as discount,
           coalesce(sum(base_amount_minor), 0) as base,
           coalesce(sum(gst_amount_minor), 0) as gst,
           coalesce(sum(final_amount_minor), 0) as total
    from public.inventory_sales where invoice_id = v_invoice_id
  ) t
  where i.id = v_invoice_id;

  return v_invoice_id;
end;
$$;

-- Both revokes, then the grant: Supabase's default privileges give anon its own
-- explicit EXECUTE, so revoking from PUBLIC alone leaves the door open.
revoke all on function public.record_inventory_invoice(uuid, uuid, uuid, text, text, text, date, text, jsonb, text) from public, anon;
grant execute on function public.record_inventory_invoice(uuid, uuid, uuid, text, text, text, date, text, jsonb, text) to authenticated, service_role;

-- Backfill: every existing sale becomes a one-line invoice, oldest first within
-- each branch, numbered in the year it was recorded. The sale-row audit trigger
-- is paused for the duration — pointing a thousand historical rows at their
-- invoice is bookkeeping, not an edit anyone should have to read in the trail.
do $$
declare
  r record;
  v_id uuid;
  v_number text;
  v_audit boolean := exists (
    select 1 from pg_trigger where tgname = 'audit_inventory_sales' and tgrelid = 'public.inventory_sales'::regclass
  );
begin
  if v_audit then alter table public.inventory_sales disable trigger audit_inventory_sales; end if;
  for r in
    select s.id, s.organization_id, s.branch_id, s.member_id, s.payment_method, s.sale_date, s.notes,
           s.quantity, s.unit_price_minor, s.discount_minor, s.base_amount_minor, s.gst_amount_minor,
           s.final_amount_minor, s.currency, s.created_by, s.created_at,
           m.first_name, m.last_name, m.member_code, m.phone_e164,
           o.default_timezone
    from public.inventory_sales s
    join public.organizations o on o.id = s.organization_id
    left join public.members m on m.id = s.member_id and m.organization_id = s.organization_id
    where s.invoice_id is null
    order by s.organization_id, s.branch_id, s.created_at, s.id
  loop
    v_number := app.next_product_invoice_number(
      r.organization_id, r.branch_id,
      to_char(timezone(coalesce(r.default_timezone, 'UTC'), r.created_at), 'YYYY')
    );
    insert into public.inventory_invoices (
      organization_id, branch_id, invoice_number, member_id, customer_name, customer_code, customer_phone,
      payment_method, sale_date, notes, subtotal_minor, discount_minor, base_amount_minor,
      gst_amount_minor, total_minor, currency, created_by, created_at
    ) values (
      r.organization_id, r.branch_id, v_number, r.member_id,
      nullif(btrim(coalesce(r.first_name, '') || ' ' || coalesce(r.last_name, '')), ''),
      r.member_code, r.phone_e164, r.payment_method, r.sale_date, r.notes,
      r.quantity::bigint * r.unit_price_minor, r.discount_minor, r.base_amount_minor,
      r.gst_amount_minor, r.final_amount_minor, r.currency, r.created_by, r.created_at
    ) returning id into v_id;
    update public.inventory_sales set invoice_id = v_id where id = r.id;
  end loop;
  if v_audit then alter table public.inventory_sales enable trigger audit_inventory_sales; end if;
end;
$$;

do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'write_audit') then
    create trigger audit_inventory_invoices after insert or update or delete on public.inventory_invoices
      for each row execute function app.write_audit();
  end if;
end;
$$;

commit;
