-- Read-only verification for migration 0170.

with checks as (
  select 1 as n, 'lead_board_page exists' as check_name,
    to_regprocedure('public.lead_board_page(uuid,uuid,text,text,text,date,integer,integer)') is not null as pass
  union all
  select 2, 'function is stable and security invoker',
    exists (
      select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'lead_board_page'
        and pg_get_function_identity_arguments(p.oid) =
          'p_organization_id uuid, p_branch_id uuid, p_status text, p_source text, p_search text, p_today date, p_page_size integer, p_offset integer'
        and p.provolatile = 's'
        and not p.prosecdef
        and exists (
          select 1 from unnest(p.proconfig) setting where setting like 'search_path=%'
        )
    )
  union all
  select 3, 'authenticated can execute; public and anon cannot',
    has_function_privilege(
      'authenticated',
      'public.lead_board_page(uuid,uuid,text,text,text,date,integer,integer)',
      'EXECUTE'
    )
    and not has_function_privilege(
      'anon',
      'public.lead_board_page(uuid,uuid,text,text,text,date,integer,integer)',
      'EXECUTE'
    )
    and not has_function_privilege(
      'public',
      'public.lead_board_page(uuid,uuid,text,text,text,date,integer,integer)',
      'EXECUTE'
    )
  union all
  select 4, 'stable branch pagination index exists',
    exists (
      select 1
      from pg_indexes
      where schemaname = 'public'
        and indexname = 'leads_branch_created_idx'
        and indexdef like '%(organization_id, branch_id, created_at DESC, id DESC)%'
    )
  union all
  select 5, 'function keeps overdue and completed semantics',
    exists (
      select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'lead_board_page'
        and pg_get_functiondef(p.oid) like '%l.follow_up_date <= p_today%'
        and pg_get_functiondef(p.oid) like '%l.follow_up_completed_at is null%'
        and pg_get_functiondef(p.oid) like '%l.status not in (''converted'', ''lost'')%'
    )
  union all
  select 6, 'function returns exact page and aggregate landmarks',
    exists (
      select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'lead_board_page'
        and pg_get_functiondef(p.oid) like '%''filteredTotal''%'
        and pg_get_functiondef(p.oid) like '%''byStatus''%'
        and pg_get_functiondef(p.oid) like '%''bySource''%'
        and pg_get_functiondef(p.oid) like '%order by l.created_at desc, l.id desc%'
    )
)
select n, check_name, case when pass then 'PASS' else 'FAIL' end as result
from checks
order by n;
