-- Read-only verification. Select the intended project explicitly before running.
-- Dev: pgedlnxuuelmtpmbkdwm. Production: clbphruocsqsmklmrloq.
with functions as (
 select routine, to_regprocedure(routine) is not null installed,
   case when to_regprocedure(routine) is not null then has_function_privilege('authenticated',routine,'execute') else false end authenticated_can_execute
 from (values
  ('public.create_inventory_product(uuid,uuid,jsonb,text)'),
  ('public.record_inventory_purchase(uuid,uuid,uuid,integer,bigint,numeric,text,date,text,text,date,boolean,text,text,text)'),
  ('public.record_inventory_sale(uuid,uuid,uuid,uuid,integer,bigint,bigint,numeric,text,date,text,text)'),
  ('public.record_inventory_adjustment(uuid,uuid,uuid,text,integer,text,integer,text,uuid)'),
  ('public.record_inventory_return(uuid,uuid,integer,boolean,text,text,text)'),
  ('public.attach_inventory_receipt(uuid,uuid,text)'),
  ('public.inventory_dashboard_stats(uuid,uuid)')
 ) r(routine)
), tables as (
 select c.relname,c.relrowsecurity,c.relforcerowsecurity
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relname in ('inventory_returns','inventory_batch_allocations')
), duplicates as (
 select organization_id,branch_id,lower(btrim(sku)) normalized_sku,count(*)
 from public.inventory_products where sku is not null and btrim(sku)<>'' and deleted_at is null
 group by organization_id,branch_id,lower(btrim(sku)) having count(*)>1
)
select jsonb_build_object(
 'functions',(select jsonb_agg(to_jsonb(f)) from functions f),
 'private_ledger_tables',(select jsonb_agg(to_jsonb(t)) from tables t),
 'stock_update_denied',not has_column_privilege('authenticated','public.inventory_products','current_stock','update'),
 'cost_update_denied',not has_column_privilege('authenticated','public.inventory_products','average_cost_minor','update'),
 'catalogue_edit_allowed',has_column_privilege('authenticated','public.inventory_products','name','update'),
 'direct_product_insert_denied',not has_table_privilege('authenticated','public.inventory_products','insert'),
 'sku_trigger_installed',exists(select 1 from pg_trigger where tgname='inventory_unique_sku' and not tgisinternal),
 'historical_duplicate_sku_groups',(select count(*) from duplicates),
 'stock_batch_mismatches',(select count(*) from public.inventory_products p where p.current_stock < (select coalesce(sum(ip.remaining_quantity),0) from public.inventory_purchases ip where ip.product_id=p.id))
) inventory_0109_checks;
