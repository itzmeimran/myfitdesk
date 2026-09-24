-- ===========================================================================
-- VERIFY: migration 0081 (inventory reliability and purchase batches)
--
-- Run this in the Supabase SQL Editor AFTER applying
-- supabase/migrations/0081_inventory_reliability_and_batches.sql.
--
-- Strictly READ-ONLY: this script only inspects catalog metadata and existing
-- inventory rows. Every row should say PASS and failures should be 0.
--
-- Migration history is deliberately not checked here: this project database
-- records timestamp versions (for example 20260924103508), while 0081 is the
-- repository's logical migration number. The schema fingerprint below is the
-- authoritative landing check. Never edit Supabase migration history by hand.
-- ===========================================================================

with
columns_expected(table_name, column_name, udt_name, nullable) as (
  values
    ('expenses',               'receipt_url',        'text',    'YES'),
    ('expenses',               'receipt_path',       'text',    'YES'),
    ('inventory_purchases',    'expiry_date',        'date',    'YES'),
    ('inventory_purchases',    'remaining_quantity', 'int4',    'NO'),
    ('inventory_purchases',    'expense_id',         'uuid',    'YES'),
    ('inventory_purchases',    'receipt_path',       'text',    'YES'),
    ('inventory_purchases',    'idempotency_key',    'text',    'YES'),
    ('inventory_sales',        'idempotency_key',    'text',    'YES'),
    ('inventory_transactions', 'idempotency_key',    'text',    'YES')
),
columns_actual as (
  select table_name, column_name, udt_name, is_nullable
  from information_schema.columns
  where table_schema = 'public'
),
expected_indexes(index_name, must_be_unique) as (
  values
    ('inventory_purchases_idempotency_uq', true),
    ('inventory_sales_idempotency_uq', true),
    ('inventory_transactions_idempotency_uq', true),
    ('inventory_purchases_expiry_remaining_idx', false),
    ('inventory_purchases_expense_idx', false)
),
actual_indexes as (
  select c.relname as index_name,
         i.indisunique,
         pg_get_indexdef(i.indexrelid) as index_definition,
         pg_get_expr(i.indpred, i.indrelid) as predicate
  from pg_index i
  join pg_class c on c.oid = i.indexrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
),
index_differences as (
  select e.index_name,
         e.must_be_unique,
         a.indisunique as actual_unique,
         a.index_definition,
         case
           when a.index_name is null then 'missing'
           when a.indisunique <> e.must_be_unique then
             format('expected unique=%s, found unique=%s', e.must_be_unique, a.indisunique)
           else null
         end as problem
  from expected_indexes e
  left join actual_indexes a on a.index_name = e.index_name
),
function_expected(label, signature, default_count) as (
  values
    (
      'record_inventory_purchase',
      'public.record_inventory_purchase(uuid,uuid,uuid,integer,bigint,numeric,text,date,text,text,date,boolean,text,text,text)',
      5
    ),
    (
      'record_inventory_sale',
      'public.record_inventory_sale(uuid,uuid,uuid,uuid,integer,bigint,bigint,numeric,text,date,text,text)',
      1
    ),
    (
      'record_inventory_adjustment',
      'public.record_inventory_adjustment(uuid,uuid,uuid,text,integer,text,integer,text)',
      2
    ),
    (
      'delete_inventory_product',
      'public.delete_inventory_product(uuid,uuid)',
      0
    )
),
functions_actual as (
  select e.label,
         e.signature,
         e.default_count,
         to_regprocedure(e.signature) as oid,
         p.prosecdef,
         p.proconfig,
         p.pronargdefaults,
         case when p.oid is null then null else pg_get_functiondef(p.oid) end as definition
  from function_expected e
  left join pg_proc p on p.oid = to_regprocedure(e.signature)
),
checks as (
  select 2 as ord,
         'all 0081 columns exist with the expected types/nullability' as check_name,
         not exists (
           select 1
           from columns_expected e
           left join columns_actual a
             on a.table_name = e.table_name
            and a.column_name = e.column_name
           where a.column_name is null
              or a.udt_name <> e.udt_name
              or a.is_nullable <> e.nullable
         ) as ok,
         'Includes expense receipts, purchase batches and idempotency keys' as detail

  union all
  select 3,
         'remaining-quantity constraint exists and is validated',
         exists (
           select 1
           from pg_constraint c
           where c.conrelid = 'public.inventory_purchases'::regclass
             and c.conname = 'inventory_purchases_remaining_quantity_check'
             and c.contype = 'c'
             and c.convalidated
             and pg_get_constraintdef(c.oid) like '%remaining_quantity >= 0%'
             and pg_get_constraintdef(c.oid) like '%remaining_quantity <= quantity%'
         ),
         'Every batch remainder must stay between zero and received quantity'

  union all
  select 4,
         'purchase expense FK uses ON DELETE SET NULL',
         exists (
           select 1
           from pg_constraint c
           join pg_attribute a
             on a.attrelid = c.conrelid
            and a.attnum = any (c.conkey)
           where c.conrelid = 'public.inventory_purchases'::regclass
             and c.contype = 'f'
             and c.confrelid = 'public.expenses'::regclass
             and c.confdeltype = 'n'
             and array_length(c.conkey, 1) = 1
             and a.attname = 'expense_id'
         ),
         'Deleting an expense cannot destroy its purchase or stock history'

  union all
  select 5,
         'all five 0081 indexes exist with the expected uniqueness',
         not exists (select 1 from index_differences where problem is not null),
         coalesce(
           (
             select string_agg(index_name || ': ' || problem, '; ' order by index_name)
             from index_differences
             where problem is not null
           ),
           'Three idempotency indexes plus batch-expiry and expense lookups'
         )

  union all
  select 6,
         'idempotency indexes are partial on non-null keys',
         not exists (
           select 1
           from actual_indexes
           where index_name in (
             'inventory_purchases_idempotency_uq',
             'inventory_sales_idempotency_uq',
             'inventory_transactions_idempotency_uq'
           )
             and coalesce(predicate, '') not like '%idempotency_key IS NOT NULL%'
         )
         and (
           select count(*)
           from actual_indexes
           where index_name in (
             'inventory_purchases_idempotency_uq',
             'inventory_sales_idempotency_uq',
             'inventory_transactions_idempotency_uq'
           )
         ) = 3,
         'Null legacy keys remain allowed; every real retry key is unique'

  union all
  select 7,
         'batch-expiry index only includes remaining dated stock',
         exists (
           select 1
           from actual_indexes
           where index_name = 'inventory_purchases_expiry_remaining_idx'
             and predicate like '%remaining_quantity > 0%'
             and predicate like '%expiry_date IS NOT NULL%'
         ),
         'Supports the Needs Attention expiry query without indexing consumed batches'

  union all
  select 8,
         'all four exact 0081 RPC signatures exist',
         not exists (select 1 from functions_actual where oid is null),
         'Purchase, sale, adjustment and safe delete APIs'

  union all
  select 9,
         'old stock-mutation RPC overloads are gone',
         to_regprocedure(
           'public.record_inventory_purchase(uuid,uuid,uuid,integer,bigint,numeric,text,date,text,text)'
         ) is null
         and to_regprocedure(
           'public.record_inventory_sale(uuid,uuid,uuid,uuid,integer,bigint,bigint,numeric,text,date,text)'
         ) is null
         and to_regprocedure(
           'public.record_inventory_adjustment(uuid,uuid,uuid,text,integer,text)'
         ) is null,
         'Prevents PostgREST overload ambiguity and bypassing new safeguards'

  union all
  select 10,
         'RPC trailing defaults preserve older callers',
         not exists (
           select 1
           from functions_actual
           where oid is null or pronargdefaults <> default_count
         ),
         'Expected default counts: purchase 5, sale 1, adjustment 2, delete 0'

  union all
  select 11,
         'all four RPCs are SECURITY DEFINER with an empty search_path',
         not exists (
           select 1
           from functions_actual
           where oid is null
              or not prosecdef
              or proconfig is null
              or not exists (
                select 1
                from unnest(proconfig) setting
                where setting in ('search_path=', 'search_path=""')
              )
         ),
         'Required because the functions perform the authorized atomic writes'

  union all
  select 12,
         'anonymous clients cannot execute any 0081 RPC',
         not exists (
           select 1
           from functions_actual
           where oid is null or has_function_privilege('anon', oid, 'execute')
         ),
         'Also proves EXECUTE was revoked from PUBLIC inheritance'

  union all
  select 13,
         'authenticated and service roles can execute every 0081 RPC',
         not exists (
           select 1
           from functions_actual
           where oid is null
              or not has_function_privilege('authenticated', oid, 'execute')
              or not has_function_privilege('service_role', oid, 'execute')
         ),
         'Application users and trusted backend jobs retain access'

  union all
  select 14,
         'purchase/sale/adjustment RPCs use row locks and advisory idempotency locks',
         not exists (
           select 1
           from functions_actual
           where label in (
             'record_inventory_purchase',
             'record_inventory_sale',
             'record_inventory_adjustment'
           )
             and (
               definition not ilike '%for update%'
               or definition not ilike '%pg_advisory_xact_lock%'
             )
         ),
         'Protects stock and retry keys under concurrent requests'

  union all
  select 15,
         'sale and negative adjustment consume purchase batches',
         coalesce((
           select definition ilike '%remaining_quantity = remaining_quantity - v_take%'
           from functions_actual where label = 'record_inventory_sale'
         ), false)
         and coalesce((
           select definition ilike '%remaining_quantity = remaining_quantity - v_take%'
           from functions_actual where label = 'record_inventory_adjustment'
         ), false),
         'Keeps remaining expiring stock aligned with FIFO consumption'

  union all
  select 16,
         'purchase RPC creates and links Inventory Purchase expenses',
         coalesce((
           select definition ilike '%insert into public.expenses%'
              and definition ilike '%Inventory Purchase%'
              and definition ilike '%v_expense_id%'
           from functions_actual where label = 'record_inventory_purchase'
         ), false),
         'Expense and stock receipt are written in the same database transaction'

  union all
  select 17,
         'safe-delete RPC refuses products with stock or history',
         coalesce((
           select definition ilike '%current_stock <> 0%'
              and definition ilike '%inventory_transactions%'
              and definition ilike '%Archive it to preserve reports%'
           from functions_actual where label = 'delete_inventory_product'
         ), false),
         'Historical products remain archivable rather than destructively deletable'

  union all
  select 18,
         'all purchase rows have a valid remaining quantity',
         not exists (
           select 1
           from public.inventory_purchases
           where remaining_quantity is null
              or remaining_quantity < 0
              or remaining_quantity > quantity
         ),
         'Validates both the backfill and all post-migration writes'

  union all
  select 19,
         'no duplicate non-null idempotency keys exist',
         not exists (
           select 1
           from public.inventory_purchases
           where idempotency_key is not null
           group by organization_id, idempotency_key
           having count(*) > 1
         )
         and not exists (
           select 1
           from public.inventory_sales
           where idempotency_key is not null
           group by organization_id, idempotency_key
           having count(*) > 1
         )
         and not exists (
           select 1
           from public.inventory_transactions
           where idempotency_key is not null
           group by organization_id, idempotency_key
           having count(*) > 1
         ),
         'Confirms retry protection is clean in live data'

  union all
  select 20,
         'linked purchase expenses match organization, branch and category',
         not exists (
           select 1
           from public.inventory_purchases p
           left join public.expenses e on e.id = p.expense_id
           where p.expense_id is not null
             and (
               e.id is null
               or e.organization_id <> p.organization_id
               or e.branch_id is distinct from p.branch_id
               or e.category <> 'Inventory Purchase'
             )
         ),
         'Detects broken or cross-tenant financial links'

  union all
  select 21,
         'purchase expiry is never before its purchase date',
         not exists (
           select 1
           from public.inventory_purchases
           where expiry_date is not null
             and purchase_date is not null
             and expiry_date < purchase_date
         ),
         'Matches the server and RPC date validation'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result,
       check_name,
       detail,
       count(*) filter (where not ok) over () as failures
from checks
order by ord;

-- Expected final state: 20 PASS rows, with failures = 0 on every row.
