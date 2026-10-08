-- Inventory integrity, FEFO allocation and linked returns. Historical rows
-- are preserved; no expiry or sale allocation is invented for old stock.
begin;

alter table public.inventory_products
  add column creation_key text,
  add column creation_payload jsonb;
create unique index inventory_products_creation_key_uq
  on public.inventory_products(organization_id, creation_key) where creation_key is not null;
alter table public.inventory_purchases add column request_payload jsonb;
alter table public.inventory_sales add column request_payload jsonb;
alter table public.inventory_transactions
  add column request_payload jsonb,
  add column batch_id uuid references public.inventory_purchases(id) on delete restrict;

create table public.inventory_batch_allocations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  product_id uuid not null,
  transaction_id bigint not null references public.inventory_transactions(id) on delete restrict,
  purchase_id uuid references public.inventory_purchases(id) on delete restrict,
  quantity_change integer not null check(quantity_change <> 0),
  returned_quantity integer not null default 0 check(returned_quantity >= 0 and returned_quantity <= abs(quantity_change)),
  foreign key (product_id, organization_id) references public.inventory_products(id, organization_id) on delete restrict,
  foreign key (branch_id, organization_id) references public.branches(id, organization_id) on delete restrict
);
create index inventory_batch_allocations_transaction_idx on public.inventory_batch_allocations(transaction_id);
alter table public.inventory_batch_allocations enable row level security;
alter table public.inventory_batch_allocations force row level security;
create policy inventory_batch_allocations_read on public.inventory_batch_allocations
  for select to authenticated using (
    organization_id = any(app.current_user_org_ids()) and branch_id = any(app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );
revoke all on public.inventory_batch_allocations from anon, authenticated;
grant select on public.inventory_batch_allocations to authenticated;
grant all on public.inventory_batch_allocations to service_role;

create table public.inventory_returns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  product_id uuid not null,
  sale_id uuid not null references public.inventory_sales(id) on delete restrict,
  quantity integer not null check(quantity > 0),
  restock boolean not null,
  base_amount_minor bigint not null check(base_amount_minor >= 0),
  gst_amount_minor bigint not null check(gst_amount_minor >= 0),
  refund_amount_minor bigint not null check(refund_amount_minor = base_amount_minor + gst_amount_minor),
  discount_minor bigint not null check(discount_minor >= 0),
  total_cost_minor bigint not null check(total_cost_minor >= 0),
  currency char(3) not null,
  payment_method text not null check(payment_method in ('cash','upi','card','bank_transfer','cheque')),
  return_date date not null,
  reason text not null check(length(btrim(reason)) between 1 and 500),
  idempotency_key text not null,
  request_payload jsonb not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(organization_id, idempotency_key),
  foreign key (product_id, organization_id) references public.inventory_products(id, organization_id) on delete restrict,
  foreign key (branch_id, organization_id) references public.branches(id, organization_id) on delete restrict
);
create index inventory_returns_sale_idx on public.inventory_returns(sale_id);
create index inventory_returns_branch_date_idx on public.inventory_returns(organization_id, branch_id, return_date);
alter table public.inventory_returns enable row level security;
alter table public.inventory_returns force row level security;
create policy inventory_returns_read on public.inventory_returns
  for select to authenticated using (
    organization_id = any(app.current_user_org_ids()) and branch_id = any(app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );
revoke all on public.inventory_returns from anon, authenticated;
grant select on public.inventory_returns to authenticated;
grant all on public.inventory_returns to service_role;

-- Only catalogue fields can be written through the Data API. Stock, cost,
-- identity and branch changes belong exclusively to authorized RPCs.
revoke insert, update, delete on public.inventory_products from authenticated;
grant update(name, category, sku, description, supplier, purchase_price_minor,
  selling_price_minor, gst_enabled, gst_percent, low_stock_threshold, expiry_date,
  status, image_path) on public.inventory_products to authenticated;

create or replace function app.inventory_unique_sku() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.sku is not distinct from old.sku then return new; end if;
  new.sku := nullif(btrim(new.sku), '');
  if new.sku is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      new.organization_id::text || ':' || new.branch_id::text || ':sku:' || lower(new.sku), 0));
    if exists(select 1 from public.inventory_products p where p.organization_id = new.organization_id
      and p.branch_id = new.branch_id and p.deleted_at is null and p.id <> new.id
      and lower(btrim(p.sku)) = lower(new.sku)) then
      raise exception 'This SKU is already used by another product in this branch.' using errcode = '23505';
    end if;
  end if;
  return new;
end $$;
revoke all on function app.inventory_unique_sku() from public, anon, authenticated;
create trigger inventory_unique_sku before insert or update of sku on public.inventory_products
for each row execute function app.inventory_unique_sku();

drop function public.record_inventory_adjustment(uuid,uuid,uuid,text,integer,text,integer,text);
create function public.record_inventory_adjustment(
  p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_transaction_type text,
  p_quantity_change integer, p_reason text, p_actual_stock integer default null,
  p_idempotency_key text default null, p_batch_id uuid default null
) returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_product public.inventory_products%rowtype;
  v_existing public.inventory_transactions%rowtype;
  v_change integer;
  v_id bigint;
  v_left integer;
  v_take integer;
  v_batch record;
  v_request jsonb := jsonb_build_object('branch',p_branch_id,'product',p_product_id,'type',p_transaction_type,
    'quantity',p_quantity_change,'actual',p_actual_stock,'reason',p_reason,'batch',p_batch_id);
begin
  if not (p_organization_id = any(app.current_user_org_ids()) and p_branch_id = any(app.current_user_branch_ids())
    and app.is_owner(p_organization_id)) then raise exception 'Not authorized to adjust this stock.' using errcode='42501'; end if;
  if p_transaction_type is null or p_transaction_type not in ('adjustment','damaged','expired') then
    raise exception 'For a customer return, open the original sale and record a return or refund.';
  end if;
  if nullif(btrim(p_reason),'') is null or length(p_reason) > 500 then raise exception 'Enter a reason for this stock change.'; end if;
  if p_idempotency_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_organization_id::text || ':adjustment:' || p_idempotency_key,0));
    select * into v_existing from public.inventory_transactions where organization_id=p_organization_id and idempotency_key=p_idempotency_key;
    if found then
      if v_existing.product_id <> p_product_id or v_existing.branch_id <> p_branch_id
        or v_existing.created_by is distinct from auth.uid() or v_existing.request_payload is distinct from v_request then
        raise exception 'This submission was already used for another adjustment.';
      end if;
      return v_existing.id;
    end if;
  end if;
  select * into v_product from public.inventory_products where id=p_product_id and organization_id=p_organization_id
    and branch_id=p_branch_id and deleted_at is null for update;
  if not found then raise exception 'Product not found.'; end if;
  if p_transaction_type='adjustment' then
    if p_actual_stock is null or p_actual_stock < 0 or p_actual_stock > 100000 then raise exception 'Enter a valid actual stock count.'; end if;
    v_change := p_actual_stock-v_product.current_stock;
  else
    if p_quantity_change is null or p_quantity_change <= 0 or p_quantity_change > 100000 then raise exception 'Enter a valid quantity.'; end if;
    v_change := -p_quantity_change;
    if p_batch_id is null then raise exception 'Choose the batch being written off, or Unbatched stock.'; end if;
  end if;
  if v_change=0 then raise exception 'The stock count is unchanged.'; end if;
  if v_product.current_stock+v_change < 0 then raise exception 'There is not enough stock for this change.'; end if;
  -- The zero UUID represents explicitly selected unbatched stock; NULL on a
  -- count correction means automatic allocation, never a guessed expiry batch.
  if p_batch_id='00000000-0000-0000-0000-000000000000'::uuid then
    select greatest(v_product.current_stock-coalesce(sum(remaining_quantity),0),0)::integer into v_left
      from public.inventory_purchases where product_id=p_product_id and organization_id=p_organization_id;
    if abs(v_change)>v_left then raise exception 'The quantity exceeds the unbatched stock.'; end if;
    if p_transaction_type='expired' and (v_product.expiry_date is null or v_product.expiry_date >= (now() at time zone 'Asia/Kolkata')::date) then
      raise exception 'This unbatched stock has not expired. Use Damaged or Correction when appropriate.';
    end if;
  elsif p_batch_id is not null then
    select * into v_batch from public.inventory_purchases where id=p_batch_id and product_id=p_product_id
      and organization_id=p_organization_id and branch_id=p_branch_id for update;
    if not found or v_batch.remaining_quantity < abs(v_change) then raise exception 'The quantity exceeds the selected batch.'; end if;
    if p_transaction_type='expired' and (v_batch.expiry_date is null or v_batch.expiry_date >= (now() at time zone 'Asia/Kolkata')::date) then
      raise exception 'This batch has not expired. Use Damaged or Correction when appropriate.';
    end if;
  end if;
  insert into public.inventory_transactions(organization_id,branch_id,product_id,transaction_type,quantity_change,
    stock_before,stock_after,unit_cost_minor,reason,idempotency_key,request_payload,batch_id,created_by)
  values(p_organization_id,p_branch_id,p_product_id,p_transaction_type,v_change,v_product.current_stock,
    v_product.current_stock+v_change,v_product.average_cost_minor,btrim(p_reason),p_idempotency_key,v_request,
    nullif(p_batch_id,'00000000-0000-0000-0000-000000000000'::uuid),auth.uid()) returning id into v_id;
  v_left := abs(v_change);
  if v_change<0 and p_batch_id is distinct from '00000000-0000-0000-0000-000000000000'::uuid then
    for v_batch in select id,remaining_quantity from public.inventory_purchases where product_id=p_product_id
      and organization_id=p_organization_id and branch_id=p_branch_id and remaining_quantity>0
      and (p_batch_id is null or id=p_batch_id) order by expiry_date nulls last,purchase_date,created_at,id for update
    loop
      exit when v_left=0;
      v_take:=least(v_left,v_batch.remaining_quantity);
      update public.inventory_purchases set remaining_quantity=remaining_quantity-v_take where id=v_batch.id;
      insert into public.inventory_batch_allocations(organization_id,branch_id,product_id,transaction_id,purchase_id,quantity_change)
        values(p_organization_id,p_branch_id,p_product_id,v_id,v_batch.id,-v_take);
      v_left:=v_left-v_take;
    end loop;
  end if;
  if v_left>0 then
    insert into public.inventory_batch_allocations(organization_id,branch_id,product_id,transaction_id,purchase_id,quantity_change)
      values(p_organization_id,p_branch_id,p_product_id,v_id,null,case when v_change>0 then v_left else -v_left end);
  end if;
  update public.inventory_products set current_stock=current_stock+v_change where id=p_product_id;
  return v_id;
end $$;

create function public.record_inventory_return(
  p_organization_id uuid, p_sale_id uuid, p_quantity integer, p_restock boolean,
  p_payment_method text, p_reason text, p_idempotency_key text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_sale public.inventory_sales%rowtype;
  v_product public.inventory_products%rowtype;
  v_existing public.inventory_returns%rowtype;
  v_previous record;
  v_base bigint;
  v_gst bigint;
  v_discount bigint;
  v_cost bigint;
  v_return_id uuid;
  v_transaction_id bigint;
  v_allocation record;
  v_left integer;
  v_take integer;
  v_request jsonb:=jsonb_build_object('sale',p_sale_id,'quantity',p_quantity,'restock',p_restock,'method',p_payment_method,'reason',p_reason);
begin
  if not (p_organization_id=any(app.current_user_org_ids()) and app.is_owner(p_organization_id)) then
    raise exception 'Only an owner can record a return or refund.' using errcode='42501';
  end if;
  if p_quantity is null or p_quantity<=0 or p_quantity>100000 or p_restock is null
    or nullif(btrim(p_reason),'') is null or length(p_reason)>500
    or p_payment_method is null or p_payment_method not in ('cash','upi','card','bank_transfer','cheque')
    or nullif(btrim(p_idempotency_key),'') is null or length(p_idempotency_key)>200 then raise exception 'Check the return details.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_organization_id::text || ':return:' || p_idempotency_key,0));
  select * into v_existing from public.inventory_returns where organization_id=p_organization_id and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.request_payload<>v_request or v_existing.created_by is distinct from auth.uid()
      or not (v_existing.branch_id=any(app.current_user_branch_ids())) then raise exception 'This submission was already used for another return.'; end if;
    return v_existing.id;
  end if;
  -- Product-before-sale locking matches all stock RPCs and serializes refunds.
  select * into v_sale from public.inventory_sales where id=p_sale_id and organization_id=p_organization_id;
  if not found or not(v_sale.branch_id=any(app.current_user_branch_ids())) then raise exception 'Sale not found.'; end if;
  select * into v_product from public.inventory_products where id=v_sale.product_id and organization_id=p_organization_id for update;
  select * into v_sale from public.inventory_sales where id=p_sale_id and organization_id=p_organization_id for update;
  select coalesce(sum(quantity),0)::integer quantity,coalesce(sum(base_amount_minor),0) base,
    coalesce(sum(gst_amount_minor),0) gst,coalesce(sum(discount_minor),0) discount into v_previous
    from public.inventory_returns where sale_id=p_sale_id;
  if v_previous.quantity+p_quantity>v_sale.quantity then raise exception 'Only % units can still be returned.',v_sale.quantity-v_previous.quantity; end if;
  -- Cumulative rounding makes multiple partial refunds sum exactly to the bill.
  v_base:=round(v_sale.base_amount_minor::numeric*(v_previous.quantity+p_quantity)/v_sale.quantity)-v_previous.base;
  v_gst:=round(v_sale.gst_amount_minor::numeric*(v_previous.quantity+p_quantity)/v_sale.quantity)-v_previous.gst;
  v_discount:=round(v_sale.discount_minor::numeric*(v_previous.quantity+p_quantity)/v_sale.quantity)-v_previous.discount;
  v_cost:=case when p_restock then v_sale.unit_cost_minor*p_quantity else 0 end;
  insert into public.inventory_returns(organization_id,branch_id,product_id,sale_id,quantity,restock,
    base_amount_minor,gst_amount_minor,refund_amount_minor,discount_minor,total_cost_minor,currency,
    payment_method,return_date,reason,idempotency_key,request_payload,created_by)
  values(p_organization_id,v_sale.branch_id,v_sale.product_id,p_sale_id,p_quantity,p_restock,
    v_base,v_gst,v_base+v_gst,v_discount,v_cost,v_sale.currency,p_payment_method,
    (now() at time zone 'Asia/Kolkata')::date,btrim(p_reason),p_idempotency_key,v_request,auth.uid()) returning id into v_return_id;
  if p_restock then
    insert into public.inventory_transactions(organization_id,branch_id,product_id,transaction_type,quantity_change,
      stock_before,stock_after,unit_cost_minor,reference_table,reference_id,reason,idempotency_key,created_by)
    values(p_organization_id,v_sale.branch_id,v_sale.product_id,'return',p_quantity,v_product.current_stock,
      v_product.current_stock+p_quantity,v_sale.unit_cost_minor,'inventory_sales',p_sale_id,btrim(p_reason),
      'return:'||v_return_id::text,auth.uid()) returning id into v_transaction_id;
    update public.inventory_products set current_stock=current_stock+p_quantity,
      average_cost_minor=round((current_stock::numeric*average_cost_minor+v_cost)/(current_stock+p_quantity))
      where id=v_sale.product_id;
  end if;
  v_left:=p_quantity;
  for v_allocation in select a.* from public.inventory_batch_allocations a join public.inventory_transactions t on t.id=a.transaction_id
    where t.reference_table='inventory_sales' and t.reference_id=p_sale_id and t.transaction_type='sale'
      and a.quantity_change<0 and a.returned_quantity<abs(a.quantity_change) order by a.id for update of a
  loop
    exit when v_left=0;
    v_take:=least(v_left,abs(v_allocation.quantity_change)-v_allocation.returned_quantity);
    update public.inventory_batch_allocations set returned_quantity=returned_quantity+v_take where id=v_allocation.id;
    if p_restock then
      if v_allocation.purchase_id is not null then
        update public.inventory_purchases set remaining_quantity=remaining_quantity+v_take where id=v_allocation.purchase_id;
      end if;
      insert into public.inventory_batch_allocations(organization_id,branch_id,product_id,transaction_id,purchase_id,quantity_change)
        values(p_organization_id,v_sale.branch_id,v_sale.product_id,v_transaction_id,v_allocation.purchase_id,v_take);
    end if;
    v_left:=v_left-v_take;
  end loop;
  if p_restock and v_left>0 then
    insert into public.inventory_batch_allocations(organization_id,branch_id,product_id,transaction_id,purchase_id,quantity_change)
      values(p_organization_id,v_sale.branch_id,v_sale.product_id,v_transaction_id,null,v_left);
  end if;
  return v_return_id;
end $$;

create function public.create_inventory_product(
  p_organization_id uuid,p_branch_id uuid,p_values jsonb,p_idempotency_key text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_existing public.inventory_products%rowtype; v_opening integer;
begin
  if not(p_organization_id=any(app.current_user_org_ids()) and p_branch_id=any(app.current_user_branch_ids())
    and app.is_owner(p_organization_id)) then raise exception 'Only an owner can add a product to this branch.' using errcode='42501'; end if;
  if nullif(btrim(p_idempotency_key),'') is null or length(p_idempotency_key)>200 then raise exception 'Start a new product form.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_organization_id::text || ':product:' || p_idempotency_key,0));
  select * into v_existing from public.inventory_products where organization_id=p_organization_id and creation_key=p_idempotency_key;
  if found then
    if v_existing.branch_id<>p_branch_id or v_existing.creation_payload<>p_values
      or v_existing.created_by is distinct from auth.uid() then raise exception 'This submission was already used for a different product.'; end if;
    return v_existing.id;
  end if;
  if nullif(btrim(p_values->>'name'),'') is null or length(p_values->>'name')>120
    or coalesce(p_values->>'category','') not in ('supplements','apparels','snacks','equipments','other') then raise exception 'Check the product name and category.'; end if;
  v_opening:=coalesce((p_values->>'opening_stock')::integer,0);
  if v_opening<0 or v_opening>100000 then raise exception 'Opening stock must be between 0 and 100000.'; end if;
  insert into public.inventory_products(organization_id,branch_id,name,category,sku,description,supplier,
    purchase_price_minor,selling_price_minor,currency,gst_enabled,gst_percent,low_stock_threshold,expiry_date,
    creation_key,creation_payload,created_by)
  select p_organization_id,p_branch_id,btrim(p_values->>'name'),p_values->>'category',p_values->>'sku',p_values->>'description',
    p_values->>'supplier',(p_values->>'purchase_price_minor')::bigint,(p_values->>'selling_price_minor')::bigint,
    o.default_currency,coalesce((p_values->>'gst_enabled')::boolean,false),(p_values->>'gst_percent')::numeric,
    coalesce((p_values->>'low_stock_threshold')::integer,5),(p_values->>'expiry_date')::date,
    p_idempotency_key,p_values,auth.uid() from public.organizations o where o.id=p_organization_id returning id into v_id;
  if v_id is null then raise exception 'Organization not found.'; end if;
  if v_opening>0 then
    perform public.record_inventory_purchase(p_organization_id,p_branch_id,v_id,v_opening,
      (p_values->>'purchase_price_minor')::bigint,null,p_values->>'supplier',(p_values->>'opening_date')::date,
      'Opening stock',p_values->>'opening_notes',(p_values->>'expiry_date')::date,false,null,'opening:'||v_id::text,null);
  end if;
  return v_id;
end $$;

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
  v_existing public.inventory_purchases%rowtype;
  v_request jsonb := jsonb_build_object('branch',p_branch_id,'product',p_product_id,'quantity',p_quantity,
    'cost',p_unit_cost_minor,'gst',p_gst_percent,'supplier',p_supplier,'date',p_purchase_date,
    'reference',p_reference,'notes',p_notes,'expiry',p_expiry_date,'expense',p_record_expense,'method',p_payment_method);
begin
  if not (
    p_organization_id = any (app.current_user_org_ids())
    and p_branch_id = any (app.current_user_branch_ids())
    and app.is_owner(p_organization_id)
  ) then
    raise exception 'Not authorized to record a purchase for this branch.' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity <= 0 or p_quantity > 100000 then
    raise exception 'Enter a quantity greater than zero.' using errcode = '22023';
  end if;
  if p_unit_cost_minor is null or p_unit_cost_minor < 0 then
    raise exception 'Unit cost cannot be negative.' using errcode = '22023';
  end if;
  if p_gst_percent is not null and (p_gst_percent < 0 or p_gst_percent > 100) then
    raise exception 'GST percent must be between 0 and 100.' using errcode = '22023';
  end if;
  if coalesce(p_purchase_date, (now() at time zone 'Asia/Kolkata')::date) > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Purchase date cannot be in the future.'; end if;
  if p_expiry_date is not null and p_expiry_date < coalesce(p_purchase_date, (now() at time zone 'Asia/Kolkata')::date) then
    raise exception 'Expiry date cannot be before the purchase date.' using errcode = '22023';
  end if;
  if p_payment_method is not null and p_payment_method not in ('cash', 'upi', 'card', 'bank_transfer', 'cheque') then
    raise exception 'Choose a valid payment method.' using errcode = '22023';
  end if;

  if p_idempotency_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_organization_id::text || ':purchase:' || p_idempotency_key, 0)
    );
    select * into v_existing
    from public.inventory_purchases
    where organization_id = p_organization_id and idempotency_key = p_idempotency_key;
    if found then
      if v_existing.product_id <> p_product_id or v_existing.branch_id <> p_branch_id
        or v_existing.created_by is distinct from auth.uid()
        or (v_existing.request_payload is not null and v_existing.request_payload <> v_request)
        or (v_existing.request_payload is null and (v_existing.quantity <> p_quantity or v_existing.unit_cost_minor <> p_unit_cost_minor)) then
        raise exception 'This submission was already used for a different purchase. Start a new purchase.' using errcode = '22023';
      end if;
      v_purchase_id := v_existing.id;
      if p_receipt_path is not null then
        if p_receipt_path not in (p_organization_id::text || '/inventory-purchases/' || v_purchase_id::text || '.webp',p_organization_id::text || '/inventory-purchases/' || v_purchase_id::text || '.pdf') then
          raise exception 'Invalid bill attachment.';
        end if;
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

  if p_receipt_path is not null then raise exception 'Save the purchase before attaching a bill.'; end if;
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
      v_currency, coalesce(p_purchase_date, (now() at time zone 'Asia/Kolkata')::date), p_supplier, p_payment_method,
      'Inventory purchase: ' || v_product_name, p_notes, auth.uid()
    ) returning id into v_expense_id;
  end if;

  insert into public.inventory_purchases (
    organization_id, branch_id, product_id, quantity, remaining_quantity,
    unit_cost_minor, total_cost_minor, gst_percent, gst_amount_minor, supplier,
    purchase_date, expiry_date, reference, notes, expense_id, receipt_path, currency,
    idempotency_key, request_payload, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, p_quantity, p_quantity,
    p_unit_cost_minor, v_total_cost, p_gst_percent, v_gst_amount, p_supplier,
    coalesce(p_purchase_date, (now() at time zone 'Asia/Kolkata')::date), p_expiry_date, p_reference, p_notes, v_expense_id,
    p_receipt_path, v_currency, p_idempotency_key, v_request, auth.uid()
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

create function public.inventory_dashboard_stats(p_organization_id uuid,p_branch_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with dates as(select (now() at time zone 'Asia/Kolkata')::date today),
  batch_totals as(
    select product_id,coalesce(sum(remaining_quantity),0) tracked,
      coalesce(sum(remaining_quantity) filter(where expiry_date<(select today from dates)),0) expired,
      coalesce(sum(remaining_quantity) filter(where expiry_date between (select today from dates) and (select today+30 from dates)),0) expiring
    from public.inventory_purchases where organization_id=p_organization_id and branch_id=p_branch_id group by product_id
  ),
  products as(select p.*,least(p.current_stock,coalesce(b.expired,0)+case when p.expiry_date<(select today from dates) then greatest(p.current_stock-coalesce(b.tracked,0),0) else 0 end) expired_stock,
    coalesce(b.expiring,0)+case when p.expiry_date between (select today from dates) and (select today+30 from dates) then greatest(p.current_stock-coalesce(b.tracked,0),0) else 0 end expiring_stock
    from public.inventory_products p left join batch_totals b on b.product_id=p.id where p.organization_id=p_organization_id and p.branch_id=p_branch_id and p.deleted_at is null),
  entries as(
    select sale_date date,final_amount_minor collected,base_amount_minor revenue,total_cost_minor cost
    from public.inventory_sales where organization_id=p_organization_id and branch_id=p_branch_id
      and sale_date between date_trunc('month',(select today from dates))::date and (select today from dates)
    union all
    select return_date,-refund_amount_minor,-base_amount_minor,-total_cost_minor from public.inventory_returns
    where organization_id=p_organization_id and branch_id=p_branch_id
      and return_date between date_trunc('month',(select today from dates))::date and (select today from dates)
  )
  select jsonb_build_object(
    'totalProducts',(select count(*) from products),
    'totalQuantity',(select coalesce(sum(current_stock),0) from products),
    'inventoryValueMinor',(select coalesce(sum(current_stock::bigint*average_cost_minor),0) from products),
    'lowStockCount',(select count(*) from products where status='active' and current_stock-expired_stock<=low_stock_threshold),
    'expiringCount',(select count(*) from products where expiring_stock>0 and current_stock-expired_stock>0),
    'todaysSalesMinor',(select coalesce(sum(collected) filter(where date=(select today from dates)),0) from entries),
    'monthRevenueMinor',(select coalesce(sum(revenue),0) from entries),
    'monthProfitMinor',(select coalesce(sum(revenue-cost),0) from entries),
    'monthLossMinor',(select coalesce(-sum(quantity_change::bigint*coalesce(unit_cost_minor,0)),0) from public.inventory_transactions
      where organization_id=p_organization_id and branch_id=p_branch_id and quantity_change<0
        and transaction_type in ('damaged','expired','adjustment')
        and created_at >= (date_trunc('month',(select today from dates))::date::timestamp at time zone 'Asia/Kolkata')
        and created_at < (((select today from dates)+1)::timestamp at time zone 'Asia/Kolkata'))
  );
$$;

revoke all on function public.record_inventory_purchase(uuid,uuid,uuid,integer,bigint,numeric,text,date,text,text,date,boolean,text,text,text) from public,anon;
revoke all on function public.record_inventory_sale(uuid,uuid,uuid,uuid,integer,bigint,bigint,numeric,text,date,text,text) from public,anon;
revoke all on function public.record_inventory_adjustment(uuid,uuid,uuid,text,integer,text,integer,text,uuid) from public,anon;
revoke all on function public.record_inventory_return(uuid,uuid,integer,boolean,text,text,text) from public,anon;
revoke all on function public.create_inventory_product(uuid,uuid,jsonb,text) from public,anon;
revoke all on function public.inventory_dashboard_stats(uuid,uuid) from public,anon;
grant execute on function public.record_inventory_purchase(uuid,uuid,uuid,integer,bigint,numeric,text,date,text,text,date,boolean,text,text,text) to authenticated,service_role;
grant execute on function public.record_inventory_sale(uuid,uuid,uuid,uuid,integer,bigint,bigint,numeric,text,date,text,text) to authenticated,service_role;
grant execute on function public.record_inventory_adjustment(uuid,uuid,uuid,text,integer,text,integer,text,uuid) to authenticated,service_role;
grant execute on function public.record_inventory_return(uuid,uuid,integer,boolean,text,text,text) to authenticated,service_role;
grant execute on function public.create_inventory_product(uuid,uuid,jsonb,text) to authenticated,service_role;
grant execute on function public.inventory_dashboard_stats(uuid,uuid) to authenticated,service_role;

create function public.attach_inventory_receipt(p_organization_id uuid,p_purchase_id uuid,p_receipt_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_purchase public.inventory_purchases%rowtype;
begin
  if not(p_organization_id=any(app.current_user_org_ids()) and app.is_owner(p_organization_id)) then raise exception 'Only an owner can add a bill.' using errcode='42501'; end if;
  select * into v_purchase from public.inventory_purchases where id=p_purchase_id and organization_id=p_organization_id for update;
  if not found or not(v_purchase.branch_id=any(app.current_user_branch_ids())) then raise exception 'Purchase not found.'; end if;
  if p_receipt_path is null or p_receipt_path not in (p_organization_id::text || '/inventory-purchases/' || p_purchase_id::text || '.webp',p_organization_id::text || '/inventory-purchases/' || p_purchase_id::text || '.pdf') then raise exception 'Invalid bill attachment.'; end if;
  update public.inventory_purchases set receipt_path=p_receipt_path where id=p_purchase_id;
  update public.expenses set receipt_url=p_receipt_path,receipt_path=p_receipt_path where id=v_purchase.expense_id and organization_id=p_organization_id;
end $$;
revoke all on function public.attach_inventory_receipt(uuid,uuid,text) from public,anon;
grant execute on function public.attach_inventory_receipt(uuid,uuid,text) to authenticated,service_role;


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
  v_transaction_id bigint;
  v_expired integer;
  v_tracked integer;
  v_status text;
  v_currency character(3);
  v_expiry date;
  v_existing public.inventory_sales%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_request jsonb := jsonb_build_object('branch',p_branch_id,'product',p_product_id,'member',p_member_id,
    'quantity',p_quantity,'price',p_unit_price_minor,'discount',coalesce(p_discount_minor,0),
    'gst',p_gst_percent,'method',p_payment_method,'date',p_sale_date,'notes',p_notes);
begin
  if not (
    p_organization_id = any (app.current_user_org_ids())
    and p_branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(p_organization_id)
  ) then
    raise exception 'Not authorized to record a sale for this branch.' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity <= 0 or p_quantity > 100000 then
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
  if p_payment_method is null or p_payment_method not in ('cash', 'upi', 'card', 'bank_transfer', 'cheque') then
    raise exception 'Choose a valid payment method.' using errcode = '22023';
  end if;

  if p_idempotency_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_organization_id::text || ':sale:' || p_idempotency_key, 0)
    );
    select * into v_existing from public.inventory_sales
    where organization_id = p_organization_id and idempotency_key = p_idempotency_key;
    if found then
      if v_existing.product_id <> p_product_id or v_existing.branch_id <> p_branch_id
        or v_existing.created_by is distinct from auth.uid()
        or (v_existing.request_payload is not null and v_existing.request_payload <> v_request)
        or (v_existing.request_payload is null and (v_existing.quantity <> p_quantity or v_existing.unit_price_minor <> p_unit_price_minor)) then
        raise exception 'This submission was already used for a different sale. Start a new sale.' using errcode = '22023';
      end if;
      return v_existing.id;
    end if;
  end if;

  select current_stock, average_cost_minor, status, expiry_date, currency into v_stock_before, v_avg_cost, v_status, v_expiry, v_currency
  from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id
    and branch_id = p_branch_id and deleted_at is null
  for update;
  if not found then raise exception 'Product not found.' using errcode = 'P0002'; end if;
  if v_status <> 'active' then raise exception 'Restore this archived product before selling it.'; end if;
  if coalesce(p_sale_date, v_today) > v_today then raise exception 'Sale date cannot be in the future.'; end if;
  if p_member_id is not null and not exists(select 1 from public.members where id = p_member_id
    and organization_id = p_organization_id and branch_id = p_branch_id and deleted_at is null) then
    raise exception 'Choose a member from this branch.' using errcode = '22023';
  end if;
  select coalesce(sum(remaining_quantity) filter(where expiry_date < v_today),0), coalesce(sum(remaining_quantity),0)
  into v_expired,v_tracked from public.inventory_purchases where product_id = p_product_id
    and organization_id = p_organization_id and branch_id = p_branch_id;
  if v_expiry < v_today then v_expired := v_expired + greatest(v_stock_before - v_tracked,0); end if;
  if v_stock_before - v_expired < p_quantity then
    raise exception 'Only % sellable units are available; expired units must be written off.', greatest(v_stock_before - v_expired,0) using errcode = '23514';
  end if;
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
    sale_date, notes, currency, idempotency_key, request_payload, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, p_member_id, p_quantity,
    p_unit_price_minor, coalesce(p_discount_minor, 0), p_gst_percent,
    v_gst_amount, v_base_amount, v_final_amount, v_avg_cost, v_total_cost,
    p_payment_method, coalesce(p_sale_date, v_today), p_notes, v_currency,
    p_idempotency_key, v_request, auth.uid()
  ) returning id into v_sale_id;

  insert into public.inventory_transactions (
    organization_id, branch_id, product_id, transaction_type, quantity_change,
    stock_before, stock_after, unit_cost_minor, reference_table, reference_id,
    idempotency_key, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, 'sale', -p_quantity,
    v_stock_before, v_stock_after, v_avg_cost, 'inventory_sales', v_sale_id,
    p_idempotency_key, auth.uid()
  ) returning id into v_transaction_id;

  v_to_consume := p_quantity;
  for v_batch in
    select id, remaining_quantity
    from public.inventory_purchases
    where organization_id = p_organization_id and branch_id = p_branch_id
      and product_id = p_product_id and remaining_quantity > 0 and (expiry_date is null or expiry_date >= v_today)
    order by expiry_date nulls last, purchase_date, created_at, id
    for update
  loop
    exit when v_to_consume <= 0;
    v_take := least(v_batch.remaining_quantity, v_to_consume);
    update public.inventory_purchases
    set remaining_quantity = remaining_quantity - v_take
    where id = v_batch.id;
    insert into public.inventory_batch_allocations(organization_id,branch_id,product_id,transaction_id,purchase_id,quantity_change)
      values(p_organization_id,p_branch_id,p_product_id,v_transaction_id,v_batch.id,-v_take);
    v_to_consume := v_to_consume - v_take;
  end loop;

  if v_to_consume > 0 then
    insert into public.inventory_batch_allocations(organization_id,branch_id,product_id,transaction_id,purchase_id,quantity_change)
      values(p_organization_id,p_branch_id,p_product_id,v_transaction_id,null,-v_to_consume);
  end if;
  update public.inventory_products set current_stock = v_stock_after
  where id = p_product_id and organization_id = p_organization_id;
  return v_sale_id;
end;
$$;


commit;
