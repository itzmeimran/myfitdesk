-- Inventory, Expenses, GST configuration and Leads — four new modules,
-- integrated into the existing tenancy/RLS/audit conventions rather than
-- inventing new ones. See CLAUDE.md's "Decisions already made" section for
-- why tax/GST was excluded from the original schema; this migration is the
-- first time it's actually built, and it stays fully backward compatible —
-- every new column on an existing table is nullable/defaulted so no existing
-- gym, plan or payment changes behaviour unless GST is explicitly turned on.
--
-- Scope decisions made while designing this (see the implementation plan):
--   * Inventory products are branch-scoped, exactly like members/payments/
--     plans — not a shared org-wide catalogue with per-branch stock. A
--     multi-branch gym re-enters a product once per branch; this avoids a
--     second, different tenancy shape existing anywhere in the app.
--   * Stock is never a bare editable number. Every change to
--     inventory_products.current_stock happens as a side effect of a row in
--     inventory_transactions, written by one of three SECURITY DEFINER
--     functions below (record_inventory_purchase / record_inventory_sale /
--     record_inventory_adjustment) — mirrors sell_membership_write's
--     "one Postgres function = one atomic operation" pattern (0056) exactly,
--     for the same reason: a crash between "update stock" and "write the
--     ledger row" must not be possible.
--   * Cost basis is moving weighted-average cost per product
--     (average_cost_minor), recomputed on every purchase and snapshotted
--     onto each sale as unit_cost_minor/total_cost_minor at the moment of
--     sale — so a later purchase's price never rewrites a past sale's COGS.
--   * Expenses are owner-only (select/insert/update/delete) — one level more
--     sensitive than payments, matching how Financial Reports/Subscription/
--     Activity are already owner-only in this app.
--   * Leads are owner+staff (branch-scoped), no trainer access — matches the
--     spec's own Phase 10 permission breakdown, which never mentions trainer
--     access to leads.
--   * Categories (inventory products, expenses) are free-text with UI-side
--     suggestions, not a new lookup table — the same choice this app already
--     made for city/state in the P4.6 pass ("do not hardcode a curated
--     list"), and it sidesteps a categories table's own RLS/migration cost
--     for a field that's really just a label.

-- ─────────────────────────────────────────────────────────────────────────
-- 1. GST configuration — additive columns on existing tables
-- ─────────────────────────────────────────────────────────────────────────
alter table public.organizations
  add column gst_enabled boolean not null default false,
  add column gst_default_percent numeric(5,2) not null default 18
    check (gst_default_percent >= 0 and gst_default_percent <= 100);

alter table public.membership_plans
  add column gst_enabled boolean not null default false,
  add column gst_percent numeric(5,2)
    check (gst_percent is null or (gst_percent >= 0 and gst_percent <= 100));

-- Nullable and unused unless a plan with gst_enabled is actually sold: a
-- payment's amount_minor keeps meaning exactly what it always has (the full
-- amount collected). base_amount_minor/gst_amount_minor only get populated
-- so revenue and tax stay separately identifiable when GST is on, per the
-- request's own "do not store only the final amount" rule.
alter table public.payments
  add column base_amount_minor bigint check (base_amount_minor is null or base_amount_minor >= 0),
  add column gst_percent numeric(5,2)
    check (gst_percent is null or (gst_percent >= 0 and gst_percent <= 100)),
  add column gst_amount_minor bigint check (gst_amount_minor is null or gst_amount_minor >= 0);

-- ─────────────────────────────────────────────────────────────────────────
-- 2. Inventory — products, purchases, sales, the stock ledger
-- ─────────────────────────────────────────────────────────────────────────
create table public.inventory_products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  name text not null,
  category text,
  sku text,
  description text,
  supplier text,
  -- Reference prices shown on the product form / prefilled into the
  -- purchase & sale forms. A purchase or sale can still be recorded at a
  -- different price; those are what actually get charged/costed.
  purchase_price_minor bigint not null default 0 check (purchase_price_minor >= 0),
  selling_price_minor bigint not null default 0 check (selling_price_minor >= 0),
  currency char(3) not null default 'INR',
  gst_enabled boolean not null default false,
  gst_percent numeric(5,2) check (gst_percent is null or (gst_percent >= 0 and gst_percent <= 100)),
  -- Never written directly by the app — only by the three functions below,
  -- as a side effect of a row in inventory_transactions.
  current_stock integer not null default 0 check (current_stock >= 0),
  average_cost_minor bigint not null default 0 check (average_cost_minor >= 0),
  low_stock_threshold integer not null default 5 check (low_stock_threshold >= 0),
  expiry_date date,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (branch_id, organization_id) references branches (id, organization_id) on delete restrict,
  unique (id, organization_id)
);
create index inventory_products_branch_idx on public.inventory_products (organization_id, branch_id, status);
create trigger set_updated_at before update on public.inventory_products
  for each row execute function app.set_updated_at();

create table public.inventory_purchases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  product_id uuid not null,
  quantity integer not null check (quantity > 0),
  unit_cost_minor bigint not null check (unit_cost_minor >= 0),
  total_cost_minor bigint not null check (total_cost_minor >= 0),
  gst_percent numeric(5,2) check (gst_percent is null or (gst_percent >= 0 and gst_percent <= 100)),
  gst_amount_minor bigint not null default 0 check (gst_amount_minor >= 0),
  currency char(3) not null default 'INR',
  supplier text,
  -- Optional per the spec — a purchase can be logged without a specific date.
  purchase_date date,
  reference text,
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (branch_id, organization_id) references branches (id, organization_id) on delete restrict,
  foreign key (product_id, organization_id) references inventory_products (id, organization_id) on delete restrict
);
create index inventory_purchases_branch_date_idx
  on public.inventory_purchases (organization_id, branch_id, created_at desc);

create table public.inventory_sales (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  product_id uuid not null,
  member_id uuid,
  quantity integer not null check (quantity > 0),
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  gst_percent numeric(5,2) check (gst_percent is null or (gst_percent >= 0 and gst_percent <= 100)),
  gst_amount_minor bigint not null default 0 check (gst_amount_minor >= 0),
  base_amount_minor bigint not null check (base_amount_minor >= 0),
  final_amount_minor bigint not null check (final_amount_minor >= 0),
  -- Snapshotted from inventory_products.average_cost_minor at the moment of
  -- sale (the COGS basis) — never recomputed later, so a subsequent purchase
  -- at a different price cannot rewrite a past sale's recorded profit.
  unit_cost_minor bigint not null check (unit_cost_minor >= 0),
  total_cost_minor bigint not null check (total_cost_minor >= 0),
  currency char(3) not null default 'INR',
  payment_method text not null check (payment_method in ('cash', 'upi', 'card', 'bank_transfer', 'cheque')),
  sale_date date not null default current_date,
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (branch_id, organization_id) references branches (id, organization_id) on delete restrict,
  foreign key (product_id, organization_id) references inventory_products (id, organization_id) on delete restrict,
  foreign key (member_id, organization_id) references members (id, organization_id) on delete set null
);
create index inventory_sales_branch_date_idx
  on public.inventory_sales (organization_id, branch_id, sale_date desc);

-- The stock ledger. Append-only — nothing in this app ever updates or
-- deletes a row here (no update/delete RLS policy exists at all, see below),
-- so it is, on its own, the full stock history the request asks for.
create table public.inventory_transactions (
  id bigserial primary key,
  organization_id uuid not null,
  branch_id uuid not null,
  product_id uuid not null,
  transaction_type text not null
    check (transaction_type in ('purchase', 'sale', 'adjustment', 'damaged', 'expired', 'return')),
  quantity_change integer not null check (quantity_change <> 0),
  stock_before integer not null check (stock_before >= 0),
  stock_after integer not null check (stock_after >= 0),
  unit_cost_minor bigint,
  reference_table text check (reference_table is null or reference_table in ('inventory_purchases', 'inventory_sales')),
  reference_id uuid,
  -- Mandatory for adjustment/damaged/expired/return (enforced in
  -- record_inventory_adjustment below); null for purchase/sale, which carry
  -- their own reference row instead.
  reason text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (branch_id, organization_id) references branches (id, organization_id) on delete restrict,
  foreign key (product_id, organization_id) references inventory_products (id, organization_id) on delete restrict
);
create index inventory_transactions_product_idx
  on public.inventory_transactions (organization_id, branch_id, product_id, created_at desc);

-- ─────────────────────────────────────────────────────────────────────────
-- 3. Expenses
-- ─────────────────────────────────────────────────────────────────────────
create table public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  category text not null,
  amount_minor bigint not null check (amount_minor >= 0),
  gst_enabled boolean not null default false,
  gst_percent numeric(5,2) check (gst_percent is null or (gst_percent >= 0 and gst_percent <= 100)),
  currency char(3) not null default 'INR',
  frequency text not null check (frequency in ('weekly', 'monthly', 'yearly')),
  start_date date not null,
  end_date date,
  vendor text,
  description text,
  active boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (branch_id, organization_id) references branches (id, organization_id) on delete restrict,
  check (end_date is null or end_date >= start_date)
);
create index recurring_expenses_active_idx
  on public.recurring_expenses (organization_id, branch_id) where active;
create trigger set_updated_at before update on public.recurring_expenses
  for each row execute function app.set_updated_at();

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  category text not null,
  amount_minor bigint not null check (amount_minor >= 0),
  gst_enabled boolean not null default false,
  gst_percent numeric(5,2) check (gst_percent is null or (gst_percent >= 0 and gst_percent <= 100)),
  gst_amount_minor bigint not null default 0 check (gst_amount_minor >= 0),
  total_amount_minor bigint not null check (total_amount_minor >= 0),
  currency char(3) not null default 'INR',
  expense_date date not null,
  vendor text,
  payment_method text check (payment_method is null or payment_method in ('cash', 'upi', 'card', 'bank_transfer', 'cheque')),
  description text,
  notes text,
  is_recurring_generated boolean not null default false,
  recurring_expense_id uuid references public.recurring_expenses(id) on delete set null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (branch_id, organization_id) references branches (id, organization_id) on delete restrict
);
create index expenses_branch_date_idx on public.expenses (organization_id, branch_id, expense_date desc);
create index expenses_category_idx on public.expenses (organization_id, branch_id, category);
create trigger set_updated_at before update on public.expenses
  for each row execute function app.set_updated_at();

-- Dedupe for the recurring-expense cron, identical shape to
-- reminder_dispatches (0048): a dispatch row is claimed (inserted) BEFORE
-- the expense it represents is created, and the unique index is what makes
-- the claim exclusive — a duplicate cron run finds the row already there
-- and generates nothing twice.
create table public.recurring_expense_dispatches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  recurring_expense_id uuid not null references public.recurring_expenses(id) on delete cascade,
  -- The period this occurrence is for, not the day the job ran — e.g.
  -- '2026-09' (monthly), '2026-W37' (weekly), '2026' (yearly). Stable across
  -- a catch-up run the same way reminder_dispatches.due_date is.
  period_key text not null,
  expense_id uuid references public.expenses(id) on delete set null,
  status text not null default 'generated' check (status in ('generated', 'failed')),
  error_message text,
  created_at timestamptz not null default now()
);
create unique index recurring_expense_dispatches_unique
  on public.recurring_expense_dispatches (recurring_expense_id, period_key);
create index recurring_expense_dispatches_org_idx
  on public.recurring_expense_dispatches (organization_id, created_at desc);

-- ─────────────────────────────────────────────────────────────────────────
-- 4. Leads
-- ─────────────────────────────────────────────────────────────────────────
create table public.leads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  name text not null,
  phone_e164 text,
  email citext,
  age integer check (age is null or (age > 0 and age < 120)),
  gender text check (gender is null or gender in ('male', 'female', 'other')),
  source text not null
    check (source in ('walk_in', 'instagram', 'facebook', 'website', 'whatsapp', 'referral', 'advertisement', 'other')),
  interested_plan_id uuid,
  interested_service text,
  assigned_staff_id uuid references public.staff_memberships(id) on delete set null,
  status text not null default 'new'
    check (status in ('new', 'contacted', 'follow_up', 'trial', 'converted', 'lost')),
  expected_joining_date date,
  follow_up_date date,
  notes text,
  last_contacted_at timestamptz,
  converted_at timestamptz,
  converted_member_id uuid,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (branch_id, organization_id) references branches (id, organization_id) on delete restrict,
  foreign key (interested_plan_id, organization_id) references membership_plans (id, organization_id) on delete set null,
  foreign key (converted_member_id, organization_id) references members (id, organization_id) on delete set null
);
create index leads_branch_status_idx on public.leads (organization_id, branch_id, status);
create index leads_followup_idx on public.leads (organization_id, branch_id, follow_up_date)
  where follow_up_date is not null and status not in ('converted', 'lost');
create trigger set_updated_at before update on public.leads
  for each row execute function app.set_updated_at();

-- ─────────────────────────────────────────────────────────────────────────
-- 5. Atomic stock-mutating functions — mirrors sell_membership_write (0056):
-- one Postgres function per operation so "update the product row" and
-- "write the ledger row" can never be split by a crash. Every function
-- re-verifies org/branch/role itself (SECURITY DEFINER bypasses RLS
-- entirely), the same three-part check the RLS policies below would have
-- made.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.record_inventory_purchase(
  p_organization_id uuid,
  p_branch_id uuid,
  p_product_id uuid,
  p_quantity integer,
  p_unit_cost_minor bigint,
  p_gst_percent numeric,
  p_supplier text,
  p_purchase_date date,
  p_reference text,
  p_notes text
) returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_stock_before integer;
  v_avg_cost_before bigint;
  v_stock_after integer;
  v_avg_cost_after bigint;
  v_total_cost bigint;
  v_gst_amount bigint;
  v_purchase_id uuid;
begin
  if not (
    p_organization_id = any (app.current_user_org_ids())
    and p_branch_id = any (app.current_user_branch_ids())
    and app.is_owner(p_organization_id)
  ) then
    raise exception 'Not authorized to record a purchase for this branch.' using errcode = '42501';
  end if;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Enter a quantity greater than zero.' using errcode = '22023';
  end if;
  if p_unit_cost_minor is null or p_unit_cost_minor < 0 then
    raise exception 'Unit cost cannot be negative.' using errcode = '22023';
  end if;

  select current_stock, average_cost_minor into v_stock_before, v_avg_cost_before
  from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id and branch_id = p_branch_id
  for update;

  if not found then
    raise exception 'Product not found.' using errcode = 'P0002';
  end if;

  v_stock_after := v_stock_before + p_quantity;
  -- Moving weighted average: (existing value + incoming value) / new total
  -- quantity. v_stock_after is >= 1 here (p_quantity > 0), so this never
  -- divides by zero.
  v_avg_cost_after := round(
    ((v_stock_before * v_avg_cost_before) + (p_quantity * p_unit_cost_minor))::numeric / v_stock_after
  );
  v_total_cost := p_quantity * p_unit_cost_minor;
  v_gst_amount := case when p_gst_percent is not null then round(v_total_cost * p_gst_percent / 100.0) else 0 end;

  insert into public.inventory_purchases (
    organization_id, branch_id, product_id, quantity, unit_cost_minor, total_cost_minor,
    gst_percent, gst_amount_minor, supplier, purchase_date, reference, notes, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, p_quantity, p_unit_cost_minor, v_total_cost,
    p_gst_percent, v_gst_amount, p_supplier, p_purchase_date, p_reference, p_notes, auth.uid()
  ) returning id into v_purchase_id;

  insert into public.inventory_transactions (
    organization_id, branch_id, product_id, transaction_type, quantity_change,
    stock_before, stock_after, unit_cost_minor, reference_table, reference_id, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, 'purchase', p_quantity,
    v_stock_before, v_stock_after, p_unit_cost_minor, 'inventory_purchases', v_purchase_id, auth.uid()
  );

  update public.inventory_products
  set current_stock = v_stock_after, average_cost_minor = v_avg_cost_after
  where id = p_product_id and organization_id = p_organization_id;

  return v_purchase_id;
end;
$$;

create or replace function public.record_inventory_sale(
  p_organization_id uuid,
  p_branch_id uuid,
  p_product_id uuid,
  p_member_id uuid,
  p_quantity integer,
  p_unit_price_minor bigint,
  p_discount_minor bigint,
  p_gst_percent numeric,
  p_payment_method text,
  p_sale_date date,
  p_notes text
) returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_stock_before integer;
  v_avg_cost bigint;
  v_stock_after integer;
  v_base_amount bigint;
  v_gst_amount bigint;
  v_final_amount bigint;
  v_total_cost bigint;
  v_sale_id uuid;
begin
  -- Selling stock is a payments-adjacent action (it collects real money),
  -- so it follows payments_insert's own rule: owner or staff, never a
  -- trainer.
  if not (
    p_organization_id = any (app.current_user_org_ids())
    and p_branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(p_organization_id)
  ) then
    raise exception 'Not authorized to record a sale for this branch.' using errcode = '42501';
  end if;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Enter a quantity greater than zero.' using errcode = '22023';
  end if;
  if p_payment_method not in ('cash', 'upi', 'card', 'bank_transfer', 'cheque') then
    raise exception 'Choose a valid payment method.' using errcode = '22023';
  end if;

  select current_stock, average_cost_minor into v_stock_before, v_avg_cost
  from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id and branch_id = p_branch_id
  for update;

  if not found then
    raise exception 'Product not found.' using errcode = 'P0002';
  end if;

  if v_stock_before < p_quantity then
    raise exception 'Only % left in stock — cannot sell %.', v_stock_before, p_quantity
      using errcode = '23514';
  end if;

  v_stock_after := v_stock_before - p_quantity;
  v_base_amount := greatest((p_quantity * p_unit_price_minor) - coalesce(p_discount_minor, 0), 0);
  v_gst_amount := case when p_gst_percent is not null then round(v_base_amount * p_gst_percent / 100.0) else 0 end;
  v_final_amount := v_base_amount + v_gst_amount;
  v_total_cost := v_avg_cost * p_quantity;

  insert into public.inventory_sales (
    organization_id, branch_id, product_id, member_id, quantity, unit_price_minor, discount_minor,
    gst_percent, gst_amount_minor, base_amount_minor, final_amount_minor, unit_cost_minor,
    total_cost_minor, payment_method, sale_date, notes, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, p_member_id, p_quantity, p_unit_price_minor,
    coalesce(p_discount_minor, 0), p_gst_percent, v_gst_amount, v_base_amount, v_final_amount,
    v_avg_cost, v_total_cost, p_payment_method, coalesce(p_sale_date, current_date), p_notes, auth.uid()
  ) returning id into v_sale_id;

  insert into public.inventory_transactions (
    organization_id, branch_id, product_id, transaction_type, quantity_change,
    stock_before, stock_after, unit_cost_minor, reference_table, reference_id, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, 'sale', -p_quantity,
    v_stock_before, v_stock_after, v_avg_cost, 'inventory_sales', v_sale_id, auth.uid()
  );

  update public.inventory_products
  set current_stock = v_stock_after
  where id = p_product_id and organization_id = p_organization_id;

  return v_sale_id;
end;
$$;

create or replace function public.record_inventory_adjustment(
  p_organization_id uuid,
  p_branch_id uuid,
  p_product_id uuid,
  p_transaction_type text,
  p_quantity_change integer,
  p_reason text
) returns bigint
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_stock_before integer;
  v_avg_cost bigint;
  v_stock_after integer;
  v_transaction_id bigint;
begin
  if not (
    p_organization_id = any (app.current_user_org_ids())
    and p_branch_id = any (app.current_user_branch_ids())
    and app.is_owner(p_organization_id)
  ) then
    raise exception 'Not authorized to adjust stock for this branch.' using errcode = '42501';
  end if;

  if p_transaction_type not in ('adjustment', 'damaged', 'expired', 'return') then
    raise exception 'Invalid adjustment type.' using errcode = '22023';
  end if;

  if p_quantity_change is null or p_quantity_change = 0 then
    raise exception 'Enter a non-zero quantity change.' using errcode = '22023';
  end if;

  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'A reason is required for a stock adjustment.' using errcode = '22023';
  end if;

  select current_stock, average_cost_minor into v_stock_before, v_avg_cost
  from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id and branch_id = p_branch_id
  for update;

  if not found then
    raise exception 'Product not found.' using errcode = 'P0002';
  end if;

  v_stock_after := v_stock_before + p_quantity_change;
  if v_stock_after < 0 then
    raise exception 'This would take stock below zero (currently %).', v_stock_before
      using errcode = '23514';
  end if;

  insert into public.inventory_transactions (
    organization_id, branch_id, product_id, transaction_type, quantity_change,
    stock_before, stock_after, unit_cost_minor, reason, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, p_transaction_type, p_quantity_change,
    v_stock_before, v_stock_after, v_avg_cost, p_reason, auth.uid()
  ) returning id into v_transaction_id;

  update public.inventory_products
  set current_stock = v_stock_after
  where id = p_product_id and organization_id = p_organization_id;

  return v_transaction_id;
end;
$$;

-- Both revokes, per the lesson recorded in 0038/0040/0052/0056: Supabase's
-- default privileges add an EXPLICIT anon grant on function creation,
-- independent of the separate grant to PUBLIC — revoking only one leaves
-- the other standing.
revoke execute on function public.record_inventory_purchase(
  uuid, uuid, uuid, integer, bigint, numeric, text, date, text, text
) from public, anon;
grant execute on function public.record_inventory_purchase(
  uuid, uuid, uuid, integer, bigint, numeric, text, date, text, text
) to authenticated, service_role;

revoke execute on function public.record_inventory_sale(
  uuid, uuid, uuid, uuid, integer, bigint, bigint, numeric, text, date, text
) from public, anon;
grant execute on function public.record_inventory_sale(
  uuid, uuid, uuid, uuid, integer, bigint, bigint, numeric, text, date, text
) to authenticated, service_role;

revoke execute on function public.record_inventory_adjustment(
  uuid, uuid, uuid, text, integer, text
) from public, anon;
grant execute on function public.record_inventory_adjustment(
  uuid, uuid, uuid, text, integer, text
) to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────
-- 6. RLS — enabled + forced on every new table, default deny
-- ─────────────────────────────────────────────────────────────────────────
alter table public.inventory_products enable row level security;
alter table public.inventory_products force row level security;
create policy inventory_products_select on public.inventory_products for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );
create policy inventory_products_write_owner on public.inventory_products for all to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner(organization_id)
  )
  with check (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner(organization_id)
  );

alter table public.inventory_purchases enable row level security;
alter table public.inventory_purchases force row level security;
-- No insert/update/delete policy for any client role: writes happen only
-- through record_inventory_purchase (SECURITY DEFINER), so a stock change
-- can never be recorded without its ledger row.
create policy inventory_purchases_select on public.inventory_purchases for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );

alter table public.inventory_sales enable row level security;
alter table public.inventory_sales force row level security;
create policy inventory_sales_select on public.inventory_sales for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );

alter table public.inventory_transactions enable row level security;
alter table public.inventory_transactions force row level security;
create policy inventory_transactions_select on public.inventory_transactions for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );

alter table public.expenses enable row level security;
alter table public.expenses force row level security;
create policy expenses_all_owner on public.expenses for all to authenticated
  using (organization_id = any (app.current_user_org_ids()) and app.is_owner(organization_id))
  with check (organization_id = any (app.current_user_org_ids()) and app.is_owner(organization_id));

alter table public.recurring_expenses enable row level security;
alter table public.recurring_expenses force row level security;
create policy recurring_expenses_all_owner on public.recurring_expenses for all to authenticated
  using (organization_id = any (app.current_user_org_ids()) and app.is_owner(organization_id))
  with check (organization_id = any (app.current_user_org_ids()) and app.is_owner(organization_id));

alter table public.recurring_expense_dispatches enable row level security;
alter table public.recurring_expense_dispatches force row level security;
-- Same shape as reminder_dispatches: owners can read their own gym's
-- generation history; only the cron's service client writes here.
create policy recurring_expense_dispatches_select_owner on public.recurring_expense_dispatches
  for select to authenticated
  using (app.is_owner(organization_id));

alter table public.leads enable row level security;
alter table public.leads force row level security;
create policy leads_select on public.leads for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );
create policy leads_insert on public.leads for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );
create policy leads_update on public.leads for update to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );

-- ─────────────────────────────────────────────────────────────────────────
-- 7. Audit trail — same app.write_audit() trigger every sensitive table in
-- this schema already uses (0042). Skipped on inventory_transactions (it is
-- itself an append-only ledger with no update/delete path) and on
-- recurring_expense_dispatches (system-written, same as reminder_dispatches).
-- ─────────────────────────────────────────────────────────────────────────
create trigger audit_inventory_products after insert or update or delete on public.inventory_products
  for each row execute function app.write_audit();
create trigger audit_inventory_purchases after insert or update or delete on public.inventory_purchases
  for each row execute function app.write_audit();
create trigger audit_inventory_sales after insert or update or delete on public.inventory_sales
  for each row execute function app.write_audit();
create trigger audit_expenses after insert or update or delete on public.expenses
  for each row execute function app.write_audit();
create trigger audit_recurring_expenses after insert or update or delete on public.recurring_expenses
  for each row execute function app.write_audit();
create trigger audit_leads after insert or update or delete on public.leads
  for each row execute function app.write_audit();

-- ─────────────────────────────────────────────────────────────────────────
-- 8. Retention, mirroring prune_audit_log/prune_reminder_dispatches.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.prune_recurring_expense_dispatches(p_keep_days integer default 400)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_deleted integer;
begin
  delete from public.recurring_expense_dispatches
  where created_at < now() - make_interval(days => greatest(p_keep_days, 1));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke execute on function public.prune_recurring_expense_dispatches(integer) from public, anon, authenticated;
grant execute on function public.prune_recurring_expense_dispatches(integer) to service_role;
