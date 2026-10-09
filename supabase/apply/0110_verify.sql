-- Read-only. Run after 0110_combined.sql. Every row should say PASS.
-- Before the migration is applied they all read FAIL, so a pass means something.

select check_name, case when pass then 'PASS' else 'FAIL' end as result
from (
  select 'inventory_invoices table exists' as check_name,
         to_regclass('public.inventory_invoices') is not null as pass
  union all select 'inventory_sales.invoice_id column exists',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'inventory_sales' and column_name = 'invoice_id')
  union all select 'record_inventory_invoice() exists',
         to_regprocedure('public.record_inventory_invoice(uuid,uuid,uuid,text,text,text,date,text,jsonb,text)') is not null
  union all select 'anon can NOT execute record_inventory_invoice()',
         coalesce(not has_function_privilege('anon',
           to_regprocedure('public.record_inventory_invoice(uuid,uuid,uuid,text,text,text,date,text,jsonb,text)'), 'execute'), false)
  union all select 'authenticated CAN execute record_inventory_invoice()',
         coalesce(has_function_privilege('authenticated',
           to_regprocedure('public.record_inventory_invoice(uuid,uuid,uuid,text,text,text,date,text,jsonb,text)'), 'execute'), false)
  union all select 'the number allocator is not callable by clients',
         coalesce(not has_function_privilege('authenticated',
           to_regprocedure('app.next_product_invoice_number(uuid,uuid,text)'), 'execute'), false)
  union all select 'row level security is enabled and forced on inventory_invoices',
         coalesce((select relrowsecurity and relforcerowsecurity from pg_class where oid = to_regclass('public.inventory_invoices')), false)
  union all select 'invoices have a read policy and no client write policy',
         exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'inventory_invoices' and cmd = 'SELECT')
         and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'inventory_invoices' and cmd <> 'SELECT')
  union all select 'every existing sale has an invoice (backfill complete)',
         coalesce(to_regclass('public.inventory_invoices') is not null
           and not exists (select 1 from public.inventory_sales where invoice_id is null), false)
  union all select 'invoice numbers are unique per branch',
         exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'inventory_invoices'
                 and indexdef ilike '%unique%' and indexdef ilike '%invoice_number%')
) checks
order by pass, check_name;

-- Informational: how many invoices exist and the highest number issued per branch and year.
select count(*) as invoices from public.inventory_invoices;
select i.organization_id, i.branch_id, left(i.invoice_number, 8) as series, count(*) as issued, max(i.invoice_number) as latest
from public.inventory_invoices i
group by 1, 2, 3
order by 1, 2, 3;
