-- Lead board server pagination and exact aggregates.
--
-- The old web query stopped at 500 rows, then filtered and summarized that
-- partial array in the browser. This RPC keeps every predicate on the server
-- and returns one page, its exact filtered count, and full branch aggregates
-- from the same statement snapshot. SECURITY INVOKER is deliberate: the
-- existing leads RLS remains the authorization boundary.

create index if not exists leads_branch_created_idx
  on public.leads (organization_id, branch_id, created_at desc, id desc);

create or replace function public.lead_board_page(
  p_organization_id uuid,
  p_branch_id uuid,
  p_status text default null,
  p_source text default null,
  p_search text default null,
  p_today date default current_date,
  p_page_size integer default 25,
  p_offset integer default 0
) returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_page_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_result jsonb;
begin
  if p_status is not null and p_status not in (
    'new', 'contacted', 'follow_up', 'trial', 'converted', 'lost', 'due_follow_up'
  ) then
    raise exception 'Invalid lead status filter.' using errcode = '22023';
  end if;

  if p_source is not null and p_source not in (
    'walk_in', 'instagram', 'facebook', 'website', 'whatsapp',
    'referral', 'advertisement', 'other'
  ) then
    raise exception 'Invalid lead source filter.' using errcode = '22023';
  end if;

  if p_status = 'due_follow_up' and p_today is null then
    raise exception 'A local date is required for the due follow-up filter.' using errcode = '22023';
  end if;

  with base as materialized (
    select l.*
    from public.leads l
    where l.organization_id = p_organization_id
      and l.branch_id = p_branch_id
  ),
  filtered as materialized (
    select l.*
    from base l
    where (
        p_status is null
        or (
          p_status = 'due_follow_up'
          and l.follow_up_date is not null
          and l.follow_up_date <= p_today
          and l.follow_up_completed_at is null
          and l.status not in ('converted', 'lost')
        )
        or (p_status <> 'due_follow_up' and l.status = p_status)
      )
      and (p_source is null or l.source = p_source)
      and (
        v_search is null
        or strpos(lower(l.name), lower(v_search)) > 0
        or strpos(coalesce(l.phone_e164, ''), v_search) > 0
      )
  ),
  filtered_count as (
    select count(*)::bigint as total from filtered
  ),
  page_bounds as (
    select case
      when c.total = 0 then 0
      else least(v_offset, (((c.total - 1) / v_page_size) * v_page_size)::integer)
    end as effective_offset
    from filtered_count c
  ),
  page_rows as (
    select l.*
    from filtered l
    order by l.created_at desc, l.id desc
    offset (select effective_offset from page_bounds)
    limit v_page_size
  ),
  source_counts as (
    select
      l.source,
      count(*)::bigint as total,
      count(*) filter (where l.status = 'converted')::bigint as converted
    from base l
    group by l.source
  )
  select jsonb_build_object(
    'rows',
      coalesce(
        (select jsonb_agg(to_jsonb(p) order by p.created_at desc, p.id desc) from page_rows p),
        '[]'::jsonb
      ),
    'filteredTotal', (select total from filtered_count),
    'pageSize', v_page_size,
    'offset', (select effective_offset from page_bounds),
    'summary', jsonb_build_object(
      'total', (select count(*) from base),
      'byStatus', (
        select jsonb_build_object(
          'new', count(*) filter (where l.status = 'new'),
          'contacted', count(*) filter (where l.status = 'contacted'),
          'follow_up', count(*) filter (where l.status = 'follow_up'),
          'trial', count(*) filter (where l.status = 'trial'),
          'converted', count(*) filter (where l.status = 'converted'),
          'lost', count(*) filter (where l.status = 'lost')
        )
        from base l
      ),
      'bySource',
        coalesce(
          (
            select jsonb_agg(
              jsonb_build_object(
                'source', s.source,
                'total', s.total,
                'converted', s.converted
              )
              order by s.total desc, s.source
            )
            from source_counts s
          ),
          '[]'::jsonb
        )
    )
  )
  into v_result;

  return v_result;
end;
$$;

revoke all on function public.lead_board_page(
  uuid, uuid, text, text, text, date, integer, integer
) from public, anon;
grant execute on function public.lead_board_page(
  uuid, uuid, text, text, text, date, integer, integer
) to authenticated;

comment on function public.lead_board_page(
  uuid, uuid, text, text, text, date, integer, integer
) is
  'RLS-scoped lead board page, exact filtered count, and branch-wide status/source aggregates.';
