-- One counter per branch and view. Changes commit atomically with the source rows.
begin;
create table public.dashboard_list_revisions (
  branch_id uuid primary key references public.branches(id) on delete cascade,
  members bigint not null default 0,
  expiry bigint not null default 0
);
alter table public.dashboard_list_revisions enable row level security;
revoke all on public.dashboard_list_revisions from public, anon, authenticated, service_role;
grant select on public.dashboard_list_revisions to authenticated;
create policy visible_branch on public.dashboard_list_revisions for select to authenticated
  using (exists (select 1 from public.branches b where b.id = branch_id));

-- Statement transition tables coalesce imports and multi-row updates. Include
-- both sides of a move. Message evidence follows the linked subscription.
create function app.bump_dashboard_list_revisions() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  sources text[];
  source_name text;
  source_sql text;
  fields text;
  reads text[] := '{}';
begin
  sources := case tg_op when 'UPDATE' then array['before_rows','after_rows']
    when 'DELETE' then array['before_rows'] else array['after_rows'] end;
  foreach source_name in array sources loop
    source_sql := format('%I', source_name);
    if tg_op = 'UPDATE' then
      -- Ignore housekeeping writes and unchanged values.
      fields := case tg_table_name
        when 'members' then 'id,organization_id,branch_id,first_name,last_name,phone_e164,email,joined_on,created_at,avatar_path,avatar_url,status,deleted_at,member_code'
        when 'member_subscriptions' then 'id,organization_id,branch_id,member_id,group_id,status,start_date,end_date,deleted_at,plan_name_snapshot'
        when 'payments' then 'id,organization_id,branch_id,member_id,status,paid_at,amount_minor'
        when 'expiry_watch_contacts' then 'organization_id,branch_id,subscription_id,contact_date'
        when 'expiry_reminders' then 'id,organization_id,branch_id,subscription_id,scheduled_date,status,case_status'
        when 'whatsapp_messages' then 'id,organization_id,subscription_id,template_key,status,created_at'
      end;
      source_sql := format('(select %s from %I except select %s from %I)', fields, source_name, fields,
        case source_name when 'before_rows' then 'after_rows' else 'before_rows' end);
    end if;
    if tg_table_name = 'whatsapp_messages' then
      reads := array_append(reads, format(
        'select s.branch_id from %s r join public.member_subscriptions s on s.id=r.subscription_id
         where r.template_key in (''membership_expiry'', ''membership_expired'', ''membership_expired_today'')', source_sql));
    else
      reads := array_append(reads, format('select r.branch_id from %s r', source_sql));
    end if;
  end loop;
  execute format(
    'insert into public.dashboard_list_revisions as rev (branch_id, members, expiry)
     select b.id, $1, $2 from public.branches b join (%s) affected on affected.branch_id=b.id
     group by b.id order by b.id
     on conflict (branch_id) do update set members=rev.members+excluded.members, expiry=rev.expiry+excluded.expiry',
    array_to_string(reads, ' union all '))
    using tg_argv[0]::int, tg_argv[1]::int;
  return null;
end $$;
revoke all on function app.bump_dashboard_list_revisions() from public, anon, authenticated, service_role;

do $$
declare
  dep record;
  op text;
  transition text;
begin
  for dep in select * from (values
    ('members',1,1), ('member_subscriptions',1,1), ('payments',1,0),
    ('expiry_watch_contacts',0,1), ('expiry_reminders',0,1), ('whatsapp_messages',0,1)
  ) as dependencies(tbl, members, expiry) loop
    foreach op in array array['INSERT','UPDATE','DELETE'] loop
      transition := case op when 'INSERT' then 'new table as after_rows'
        when 'DELETE' then 'old table as before_rows'
        else 'old table as before_rows new table as after_rows' end;
      execute format('create trigger %I after %s on public.%I referencing %s
        for each statement execute function app.bump_dashboard_list_revisions(%L,%L)',
        'list_revision_' || lower(op), op, dep.tbl, transition, dep.members, dep.expiry);
    end loop;
  end loop;
end $$;
alter publication supabase_realtime add table public.dashboard_list_revisions;
commit;
