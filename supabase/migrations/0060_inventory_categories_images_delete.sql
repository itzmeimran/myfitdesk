-- Inventory: a fixed category list, a product image, and deleting a product.
--
-- 1. `category` was free text with <datalist> suggestions. It is now one of
--    five fixed values, stored as a lowercase key (the label lives in
--    src/features/inventory/categories.ts). Any existing free-text value is
--    mapped onto the nearest key rather than rejected, and a missing one
--    becomes 'other', so the constraint can be added to a populated table.
--
-- 2. `image_path` — the R2 object key of the product's compressed photo
--    ({organization_id}/inventory/{product_id}.webp). A bare key, never a
--    URL: the bucket is private and a display URL is a short-lived presigned
--    GET minted per render, same model as member avatars.
--
-- 3. Deleting a product is a SOFT delete (`deleted_at`). The product is
--    referenced `on delete restrict` by inventory_purchases, inventory_sales
--    and inventory_transactions, and those rows are real financial history
--    (COGS, the stock ledger, Financial Reports) that must survive — so the
--    row stays, hidden from every product list, while its image is removed
--    from R2 by the server action once this function commits.
--    delete_inventory_product() writes any remaining stock off through a
--    genuine ledger row first, so inventory value never silently drops
--    without a trace in Stock Movement.

-- ── 1. Category ─────────────────────────────────────────────────────────────
update public.inventory_products
set category = case
  when category is null or btrim(category) = '' then 'other'
  when lower(category) in ('supplements', 'apparels', 'snacks', 'equipments', 'other') then lower(category)
  when lower(category) ~ '(supplement|protein|whey|creatine|pre-workout|preworkout|vitamin|mineral|bcaa|mass gainer)' then 'supplements'
  when lower(category) ~ '(apparel|merchandise|t-shirt|tshirt|shirt|cloth|wear|shoe)' then 'apparels'
  when lower(category) ~ '(snack|beverage|drink|bar|food)' then 'snacks'
  when lower(category) ~ '(equipment|accessor|glove|belt|band|strap|shaker|bottle)' then 'equipments'
  else 'other'
end;

alter table public.inventory_products
  alter column category set default 'other',
  alter column category set not null,
  add constraint inventory_products_category_check
    check (category in ('supplements', 'apparels', 'snacks', 'equipments', 'other'));

-- ── 2. Image ────────────────────────────────────────────────────────────────
alter table public.inventory_products
  add column image_path text check (image_path is null or length(image_path) <= 300);

-- ── 3. Soft delete ──────────────────────────────────────────────────────────
alter table public.inventory_products add column deleted_at timestamptz;

create index inventory_products_live_idx on public.inventory_products (organization_id, branch_id)
  where deleted_at is null;

-- A deleted product must never take another purchase, sale or adjustment.
-- One trigger on the ledger covers all three record_inventory_* functions
-- (each of them inserts exactly one inventory_transactions row), so none of
-- them has to be redefined. The raise rolls the whole function call back,
-- including the purchase/sale row it inserted just before.
create or replace function app.inventory_refuse_deleted_product()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if exists (
    select 1 from public.inventory_products
    where id = new.product_id and organization_id = new.organization_id and deleted_at is not null
  ) then
    raise exception 'This product has been deleted.' using errcode = 'P0002';
  end if;
  return new;
end;
$$;

create trigger inventory_transactions_refuse_deleted
  before insert on public.inventory_transactions
  for each row execute function app.inventory_refuse_deleted_product();

-- Owner-only. Returns the image key the caller should now remove from R2
-- (null if the product had none, or was already deleted — so a double
-- submit removes nothing twice and reports nothing wrong).
create or replace function public.delete_inventory_product(
  p_organization_id uuid,
  p_product_id uuid
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_branch_id uuid;
  v_stock integer;
  v_avg_cost bigint;
  v_image_path text;
  v_deleted_at timestamptz;
begin
  select branch_id, current_stock, average_cost_minor, image_path, deleted_at
    into v_branch_id, v_stock, v_avg_cost, v_image_path, v_deleted_at
  from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id
  for update;

  if not found then
    raise exception 'Product not found.' using errcode = 'P0002';
  end if;

  if not (
    p_organization_id = any (app.current_user_org_ids())
    and v_branch_id = any (app.current_user_branch_ids())
    and app.is_owner(p_organization_id)
  ) then
    raise exception 'Only an owner can delete a product.' using errcode = '42501';
  end if;

  if v_deleted_at is not null then
    return null;
  end if;

  if v_stock > 0 then
    insert into public.inventory_transactions (
      organization_id, branch_id, product_id, transaction_type, quantity_change,
      stock_before, stock_after, unit_cost_minor, reason, created_by
    ) values (
      p_organization_id, v_branch_id, p_product_id, 'adjustment', -v_stock,
      v_stock, 0, v_avg_cost, 'Product deleted — remaining stock written off', auth.uid()
    );
  end if;

  update public.inventory_products
  set current_stock = 0, status = 'inactive', image_path = null, deleted_at = now()
  where id = p_product_id and organization_id = p_organization_id;

  return v_image_path;
end;
$$;

-- Both revokes — see 0038/0040/0052/0056.
revoke execute on function public.delete_inventory_product(uuid, uuid) from public, anon;
grant execute on function public.delete_inventory_product(uuid, uuid) to authenticated, service_role;
