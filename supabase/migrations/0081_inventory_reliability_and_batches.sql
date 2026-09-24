-- Inventory reliability and batch-expiry pass.
--
-- This is deliberately additive. Product-level expiry_date remains untouched
-- for backwards compatibility; receipt-level expiry and remaining_quantity
-- are the source for new batch-aware warnings. The existing three inventory
-- RPC names remain the only stock mutation API.

-- These columns already exist in production (the Expenses receipt feature),
-- but older local migration histories did not include their additive DDL.
alter table public.expenses
  add column if not exists receipt_url text,
  add column if not exists receipt_path text;

alter table public.inventory_purchases
  add column if not exists expiry_date date,
  add column if not exists remaining_quantity integer,
  add column if not exists expense_id uuid references public.expenses(id) on delete set null,
  add column if not exists receipt_path text,
  add column if not exists idempotency_key text;

update public.inventory_purchases
set remaining_quantity = quantity
where remaining_quantity is null;

alter table public.inventory_purchases
  alter column remaining_quantity set not null;

alter table public.inventory_purchases
  drop constraint if exists inventory_purchases_remaining_quantity_check;
alter table public.inventory_purchases
  add constraint inventory_purchases_remaining_quantity_check
  check (remaining_quantity >= 0 and remaining_quantity <= quantity) not valid;
alter table public.inventory_purchases
  validate constraint inventory_purchases_remaining_quantity_check;

alter table public.inventory_sales
  add column if not exists idempotency_key text;

alter table public.inventory_transactions
  add column if not exists idempotency_key text;

create unique index if not exists inventory_purchases_idempotency_uq
  on public.inventory_purchases (organization_id, idempotency_key)
  where idempotency_key is not null;
create unique index if not exists inventory_sales_idempotency_uq
  on public.inventory_sales (organization_id, idempotency_key)
  where idempotency_key is not null;
create unique index if not exists inventory_transactions_idempotency_uq
  on public.inventory_transactions (organization_id, idempotency_key)
  where idempotency_key is not null;
create index if not exists inventory_purchases_expiry_remaining_idx
  on public.inventory_purchases (organization_id, branch_id, product_id, expiry_date)
  where remaining_quantity > 0 and expiry_date is not null;
create index if not exists inventory_purchases_expense_idx
  on public.inventory_purchases (expense_id)
  where expense_id is not null;

-- Existing purchases predate remaining_quantity. Reconcile them to the
-- product's authoritative current_stock by consuming the oldest receipts
-- first. Positive adjustments/returns that exceed purchased units stay as
-- unbatched stock; no historical expiry is invented for them.
do $$
declare
  v_product record;
  v_purchase record;
  v_to_consume integer;
  v_take integer;
begin
  for v_product in
    select p.id, p.current_stock, coalesce(sum(ip.quantity), 0)::integer as purchased
    from public.inventory_products p
    left join public.inventory_purchases ip on ip.product_id = p.id and ip.organization_id = p.organization_id
    group by p.id, p.current_stock
  loop
    v_to_consume := greatest(v_product.purchased - v_product.current_stock, 0);
    for v_purchase in
      select id, quantity
      from public.inventory_purchases
      where product_id = v_product.id
      order by coalesce(purchase_date, created_at::date), created_at, id
    loop
      exit when v_to_consume <= 0;
      v_take := least(v_purchase.quantity, v_to_consume);
      update public.inventory_purchases
      set remaining_quantity = quantity - v_take
      where id = v_purchase.id;
      v_to_consume := v_to_consume - v_take;
    end loop;
  end loop;
end
$$;

-- Drop only the old signatures so callers continue using the same RPC name
-- with optional appended arguments. Defaults keep older clients compatible.
drop function if exists public.record_inventory_purchase(
  uuid, uuid, uuid, integer, bigint, numeric, text, date, text, text
);

create function public.record_inventory_purchase(
  p_organization_id uuid,
  p_branch_id uuid,
  p_product_id uuid,
  p_quantity integer,
  p_unit_cost_minor bigint,
  p_gst_percent numeric,
  p_supplier text,
  p_purchase_date date,
  p_reference text,
  p_notes text,
  p_expiry_date date default null,
  p_record_expense boolean default false,
  p_payment_method text default null,
  p_idempotency_key text default null,
  p_receipt_path text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stock_before integer;
  v_avg_cost_before bigint;
  v_stock_after integer;
  v_avg_cost_after bigint;
  v_total_cost bigint;
  v_gst_amount bigint;
  v_purchase_id uuid;
  v_expense_id uuid;
  v_product_name text;
  v_currency character(3);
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
  if p_gst_percent is not null and (p_gst_percent < 0 or p_gst_percent > 100) then
    raise exception 'GST percent must be between 0 and 100.' using errcode = '22023';
  end if;
  if p_expiry_date is not null and p_purchase_date is not null and p_expiry_date < p_purchase_date then
    raise exception 'Expiry date cannot be before the purchase date.' using errcode = '22023';
  end if;
  if p_payment_method is not null and p_payment_method not in ('cash', 'upi', 'card', 'bank_transfer', 'cheque') then
    raise exception 'Choose a valid payment method.' using errcode = '22023';
  end if;

  if p_idempotency_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_organization_id::text || ':purchase:' || p_idempotency_key, 0)
    );
    select id into v_purchase_id
    from public.inventory_purchases
    where organization_id = p_organization_id and idempotency_key = p_idempotency_key;
    if found then
      if p_receipt_path is not null then
        update public.inventory_purchases
        set receipt_path = p_receipt_path
        where id = v_purchase_id and organization_id = p_organization_id;
        update public.expenses e
        set receipt_url = p_receipt_path, receipt_path = p_receipt_path
        from public.inventory_purchases ip
        where ip.id = v_purchase_id and ip.expense_id = e.id
          and e.organization_id = p_organization_id;
      end if;
      return v_purchase_id;
    end if;
  end if;

  select current_stock, average_cost_minor, name, currency
  into v_stock_before, v_avg_cost_before, v_product_name, v_currency
  from public.inventory_products
  where id = p_product_id
    and organization_id = p_organization_id
    and branch_id = p_branch_id
    and deleted_at is null
  for update;
  if not found then raise exception 'Product not found.' using errcode = 'P0002'; end if;

  v_stock_after := v_stock_before + p_quantity;
  v_avg_cost_after := round(
    ((v_stock_before * v_avg_cost_before) + (p_quantity * p_unit_cost_minor))::numeric / v_stock_after
  );
  v_total_cost := p_quantity * p_unit_cost_minor;
  v_gst_amount := case when p_gst_percent is not null
    then round(v_total_cost * p_gst_percent / 100.0) else 0 end;

  if p_record_expense then
    insert into public.expenses (
      organization_id, branch_id, category, amount_minor, gst_enabled, gst_percent,
      gst_amount_minor, total_amount_minor, currency, expense_date, vendor,
      payment_method, description, notes, created_by
    ) values (
      p_organization_id, p_branch_id, 'Inventory Purchase', v_total_cost,
      p_gst_percent is not null, p_gst_percent, v_gst_amount, v_total_cost + v_gst_amount,
      v_currency, coalesce(p_purchase_date, current_date), p_supplier, p_payment_method,
      'Inventory purchase: ' || v_product_name, p_notes, auth.uid()
    ) returning id into v_expense_id;
  end if;

  insert into public.inventory_purchases (
    organization_id, branch_id, product_id, quantity, remaining_quantity,
    unit_cost_minor, total_cost_minor, gst_percent, gst_amount_minor, supplier,
    purchase_date, expiry_date, reference, notes, expense_id, receipt_path,
    idempotency_key, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, p_quantity, p_quantity,
    p_unit_cost_minor, v_total_cost, p_gst_percent, v_gst_amount, p_supplier,
    p_purchase_date, p_expiry_date, p_reference, p_notes, v_expense_id,
    p_receipt_path, p_idempotency_key, auth.uid()
  ) returning id into v_purchase_id;

  insert into public.inventory_transactions (
    organization_id, branch_id, product_id, transaction_type, quantity_change,
    stock_before, stock_after, unit_cost_minor, reference_table, reference_id,
    idempotency_key, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, 'purchase', p_quantity,
    v_stock_before, v_stock_after, p_unit_cost_minor, 'inventory_purchases',
    v_purchase_id, p_idempotency_key, auth.uid()
  );

  update public.inventory_products
  set current_stock = v_stock_after, average_cost_minor = v_avg_cost_after
  where id = p_product_id and organization_id = p_organization_id;
  return v_purchase_id;
end;
$$;

drop function if exists public.record_inventory_sale(
  uuid, uuid, uuid, uuid, integer, bigint, bigint, numeric, text, date, text
);

create function public.record_inventory_sale(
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
  p_notes text,
  p_idempotency_key text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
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
  v_batch record;
  v_to_consume integer;
  v_take integer;
begin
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
  if p_unit_price_minor is null or p_unit_price_minor < 0 then
    raise exception 'Selling price cannot be negative.' using errcode = '22023';
  end if;
  if coalesce(p_discount_minor, 0) < 0 or coalesce(p_discount_minor, 0) > p_quantity * p_unit_price_minor then
    raise exception 'Discount cannot exceed the subtotal.' using errcode = '22023';
  end if;
  if p_gst_percent is not null and (p_gst_percent < 0 or p_gst_percent > 100) then
    raise exception 'GST percent must be between 0 and 100.' using errcode = '22023';
  end if;
  if p_payment_method not in ('cash', 'upi', 'card', 'bank_transfer', 'cheque') then
    raise exception 'Choose a valid payment method.' using errcode = '22023';
  end if;

  if p_idempotency_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_organization_id::text || ':sale:' || p_idempotency_key, 0)
    );
    select id into v_sale_id from public.inventory_sales
    where organization_id = p_organization_id and idempotency_key = p_idempotency_key;
    if found then return v_sale_id; end if;
  end if;

  select current_stock, average_cost_minor into v_stock_before, v_avg_cost
  from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id
    and branch_id = p_branch_id and deleted_at is null
  for update;
  if not found then raise exception 'Product not found.' using errcode = 'P0002'; end if;
  if v_stock_before < p_quantity then
    raise exception 'Only % units are currently available.', v_stock_before using errcode = '23514';
  end if;

  v_stock_after := v_stock_before - p_quantity;
  v_base_amount := (p_quantity * p_unit_price_minor) - coalesce(p_discount_minor, 0);
  v_gst_amount := case when p_gst_percent is not null
    then round(v_base_amount * p_gst_percent / 100.0) else 0 end;
  v_final_amount := v_base_amount + v_gst_amount;
  v_total_cost := v_avg_cost * p_quantity;

  insert into public.inventory_sales (
    organization_id, branch_id, product_id, member_id, quantity, unit_price_minor,
    discount_minor, gst_percent, gst_amount_minor, base_amount_minor,
    final_amount_minor, unit_cost_minor, total_cost_minor, payment_method,
    sale_date, notes, idempotency_key, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, p_member_id, p_quantity,
    p_unit_price_minor, coalesce(p_discount_minor, 0), p_gst_percent,
    v_gst_amount, v_base_amount, v_final_amount, v_avg_cost, v_total_cost,
    p_payment_method, coalesce(p_sale_date, current_date), p_notes,
    p_idempotency_key, auth.uid()
  ) returning id into v_sale_id;

  insert into public.inventory_transactions (
    organization_id, branch_id, product_id, transaction_type, quantity_change,
    stock_before, stock_after, unit_cost_minor, reference_table, reference_id,
    idempotency_key, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, 'sale', -p_quantity,
    v_stock_before, v_stock_after, v_avg_cost, 'inventory_sales', v_sale_id,
    p_idempotency_key, auth.uid()
  );

  v_to_consume := p_quantity;
  for v_batch in
    select id, remaining_quantity
    from public.inventory_purchases
    where organization_id = p_organization_id and branch_id = p_branch_id
      and product_id = p_product_id and remaining_quantity > 0
    order by coalesce(purchase_date, created_at::date), created_at, id
    for update
  loop
    exit when v_to_consume <= 0;
    v_take := least(v_batch.remaining_quantity, v_to_consume);
    update public.inventory_purchases
    set remaining_quantity = remaining_quantity - v_take
    where id = v_batch.id;
    v_to_consume := v_to_consume - v_take;
  end loop;

  update public.inventory_products set current_stock = v_stock_after
  where id = p_product_id and organization_id = p_organization_id;
  return v_sale_id;
end;
$$;

drop function if exists public.record_inventory_adjustment(uuid, uuid, uuid, text, integer, text);

create function public.record_inventory_adjustment(
  p_organization_id uuid,
  p_branch_id uuid,
  p_product_id uuid,
  p_transaction_type text,
  p_quantity_change integer,
  p_reason text,
  p_actual_stock integer default null,
  p_idempotency_key text default null
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stock_before integer;
  v_avg_cost bigint;
  v_stock_after integer;
  v_effective_change integer;
  v_transaction_id bigint;
  v_batch record;
  v_to_consume integer;
  v_take integer;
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
  if p_transaction_type = 'adjustment' and (p_reason is null or btrim(p_reason) = '') then
    raise exception 'A reason is required for a stock correction.' using errcode = '22023';
  end if;

  if p_idempotency_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_organization_id::text || ':adjustment:' || p_idempotency_key, 0)
    );
    select id into v_transaction_id from public.inventory_transactions
    where organization_id = p_organization_id and idempotency_key = p_idempotency_key;
    if found then return v_transaction_id; end if;
  end if;

  select current_stock, average_cost_minor into v_stock_before, v_avg_cost
  from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id
    and branch_id = p_branch_id and deleted_at is null
  for update;
  if not found then raise exception 'Product not found.' using errcode = 'P0002'; end if;

  if p_transaction_type = 'adjustment' then
    if p_actual_stock is null or p_actual_stock < 0 then
      raise exception 'Enter the actual stock count.' using errcode = '22023';
    end if;
    v_effective_change := p_actual_stock - v_stock_before;
  else
    if p_quantity_change is null or p_quantity_change = 0 then
      raise exception 'Enter a quantity greater than zero.' using errcode = '22023';
    end if;
    v_effective_change := case
      when p_transaction_type in ('damaged', 'expired') then -abs(p_quantity_change)
      else abs(p_quantity_change)
    end;
  end if;
  if v_effective_change = 0 then
    raise exception 'The new stock count is unchanged.' using errcode = '22023';
  end if;
  v_stock_after := v_stock_before + v_effective_change;
  if v_stock_after < 0 then
    raise exception 'Only % units are currently available.', v_stock_before using errcode = '23514';
  end if;

  insert into public.inventory_transactions (
    organization_id, branch_id, product_id, transaction_type, quantity_change,
    stock_before, stock_after, unit_cost_minor, reason, idempotency_key, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, p_transaction_type,
    v_effective_change, v_stock_before, v_stock_after, v_avg_cost,
    nullif(btrim(p_reason), ''), p_idempotency_key, auth.uid()
  ) returning id into v_transaction_id;

  if v_effective_change < 0 then
    v_to_consume := abs(v_effective_change);
    for v_batch in
      select id, remaining_quantity
      from public.inventory_purchases
      where organization_id = p_organization_id and branch_id = p_branch_id
        and product_id = p_product_id and remaining_quantity > 0
      order by coalesce(purchase_date, created_at::date), created_at, id
      for update
    loop
      exit when v_to_consume <= 0;
      v_take := least(v_batch.remaining_quantity, v_to_consume);
      update public.inventory_purchases
      set remaining_quantity = remaining_quantity - v_take
      where id = v_batch.id;
      v_to_consume := v_to_consume - v_take;
    end loop;
  end if;

  update public.inventory_products set current_stock = v_stock_after
  where id = p_product_id and organization_id = p_organization_id;
  return v_transaction_id;
end;
$$;

revoke execute on function public.record_inventory_purchase(
  uuid, uuid, uuid, integer, bigint, numeric, text, date, text, text, date, boolean, text, text, text
) from public, anon;
grant execute on function public.record_inventory_purchase(
  uuid, uuid, uuid, integer, bigint, numeric, text, date, text, text, date, boolean, text, text, text
) to authenticated, service_role;

revoke execute on function public.record_inventory_sale(
  uuid, uuid, uuid, uuid, integer, bigint, bigint, numeric, text, date, text, text
) from public, anon;
grant execute on function public.record_inventory_sale(
  uuid, uuid, uuid, uuid, integer, bigint, bigint, numeric, text, date, text, text
) to authenticated, service_role;

revoke execute on function public.record_inventory_adjustment(
  uuid, uuid, uuid, text, integer, text, integer, text
) from public, anon;
grant execute on function public.record_inventory_adjustment(
  uuid, uuid, uuid, text, integer, text, integer, text
) to authenticated, service_role;

-- A "delete" is now permanent only for a genuinely unused zero-stock
-- catalogue row. Anything with history must be archived instead.
create or replace function public.delete_inventory_product(
  p_organization_id uuid,
  p_product_id uuid
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.inventory_products%rowtype;
begin
  if not (p_organization_id = any (app.current_user_org_ids()) and app.is_owner(p_organization_id)) then
    raise exception 'Not authorized to delete this product.' using errcode = '42501';
  end if;
  select * into v_product from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id and deleted_at is null
  for update;
  if not found then raise exception 'Product not found.' using errcode = 'P0002'; end if;
  if v_product.current_stock <> 0 or exists (
    select 1 from public.inventory_transactions
    where organization_id = p_organization_id and product_id = p_product_id
  ) then
    raise exception 'This product has stock history. Archive it to preserve reports.' using errcode = '23503';
  end if;
  delete from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id;
  return v_product.image_path;
end;
$$;

revoke execute on function public.delete_inventory_product(uuid, uuid) from public, anon;
grant execute on function public.delete_inventory_product(uuid, uuid) to authenticated, service_role;
