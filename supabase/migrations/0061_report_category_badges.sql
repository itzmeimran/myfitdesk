-- Financial Reports sidebar badges become real, per-owner "unseen activity"
-- counts instead of the fixed report-type totals REPORT_COUNT/catalog.ts
-- produced (18 total, 5/4/3/3/3 per category — a count of how many *report
-- types* exist in each category, never a count of anything that happens).
--
-- What "unseen" means, per category, is the real source table each
-- category's reports are actually built from (financial-reports/service.ts):
--   revenue      -> public.payments
--   memberships  -> public.member_subscriptions
--   sales        -> public.inventory_sales
--   expenses     -> public.expenses
--   accounts     -> payments + expenses (Branch Comparison/Transaction
--                   Ledger/Account Summary are all downstream of exactly
--                   those two tables; there is no dedicated "accounts" table)
-- A category's badge is the count of rows in its source table(s) created
-- after this owner last opened that category.
--
-- Financial Reports is owner-only (nav-items.ts: roles: ["owner"]) and the
-- route itself refuses anyone else (ReportAccessError), so this table and
-- the counting function only ever need to work for an owner — but an
-- organization can have more than one owner account, and one owner opening
-- a category must never clear a co-owner's own badge. Per-(user,
-- organization, category) rows, isolated by RLS on user_id, is exactly the
-- notification_reads (0024) shape for the same reason: absence of a row
-- means "never viewed", so a category is "new" by default rather than
-- silently pre-read.
create table public.report_category_views (
  user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  category text not null check (category in ('revenue', 'memberships', 'sales', 'expenses', 'accounts')),
  last_viewed_at timestamptz not null default now(),
  primary key (user_id, organization_id, category)
);

alter table public.report_category_views enable row level security;
alter table public.report_category_views force row level security;

-- A user may only ever see or write their *own* view marks — same
-- isolation guarantee notification_reads_select_own/_insert_own give the
-- notifications badge, and for the same reason: even with a valid token
-- and a hand-written PostgREST call, one owner cannot clear a co-owner's
-- badge on their behalf.
create policy "report_category_views_select_own" on public.report_category_views for select
  using (user_id = (select auth.uid()));

create policy "report_category_views_insert_own" on public.report_category_views for insert
  with check (
    user_id = (select auth.uid())
    and organization_id = any (app.current_user_org_ids())
  );

create policy "report_category_views_update_own" on public.report_category_views for update
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Rollout safety: every existing owner is backfilled to "caught up right
-- now", the same reasoning as 0028's 365-day backfill for existing
-- organizations. Without this, the first time an existing owner sees the
-- rebuilt sidebar every payment/membership/sale/expense this gym has ever
-- recorded would count as "new" at once — alarming and wrong for what is
-- meant to be a lightweight "something changed since you looked" signal,
-- not a lifetime activity count.
insert into public.report_category_views (user_id, organization_id, category, last_viewed_at)
select sm.user_id, sm.organization_id, c.category, now()
from public.staff_memberships sm
cross join (values ('revenue'), ('memberships'), ('sales'), ('expenses'), ('accounts')) as c(category)
where sm.role = 'owner'
on conflict do nothing;

-- One round trip for all five categories: joins the caller's own view marks
-- (defaulting an unseen category to '-infinity', so a brand-new owner sees
-- everything as new rather than nothing) against each category's real
-- source table. SECURITY INVOKER (the default) — the caller's own RLS on
-- payments/member_subscriptions/inventory_sales/expenses still applies, so
-- a staff or trainer session calling this directly (bypassing the owner-
-- only nav item) only ever counts what their own RLS already lets them
-- see, never a privilege escalation.
create or replace function public.report_category_badges(p_org uuid)
returns table(category text, unread_count integer)
language sql
stable
set search_path = public, pg_temp
as $$
  with since as (
    select c.category,
           coalesce(v.last_viewed_at, '-infinity'::timestamptz) as last_viewed_at
    from (values ('revenue'), ('memberships'), ('sales'), ('expenses'), ('accounts')) as c(category)
    left join public.report_category_views v
      on v.category = c.category
     and v.organization_id = p_org
     and v.user_id = (select auth.uid())
  )
  select
    s.category,
    (case s.category
      when 'revenue' then
        (select count(*) from public.payments p where p.organization_id = p_org and p.created_at > s.last_viewed_at)
      when 'memberships' then
        (select count(*) from public.member_subscriptions ms where ms.organization_id = p_org and ms.created_at > s.last_viewed_at)
      when 'sales' then
        (select count(*) from public.inventory_sales inv where inv.organization_id = p_org and inv.created_at > s.last_viewed_at)
      when 'expenses' then
        (select count(*) from public.expenses e where e.organization_id = p_org and e.created_at > s.last_viewed_at)
      when 'accounts' then
        (select count(*) from public.payments p2 where p2.organization_id = p_org and p2.created_at > s.last_viewed_at)
        + (select count(*) from public.expenses e2 where e2.organization_id = p_org and e2.created_at > s.last_viewed_at)
      else 0
    end)::integer as unread_count
  from since s
$$;

-- Both revokes, per this project's own recorded trap (0038/0040/0052): a
-- freshly created function is executable by PUBLIC by default, and
-- Supabase's own default privileges additionally grant EXECUTE straight to
-- anon, independent of PUBLIC — revoking only one leaves the other in
-- place. Not a privilege-escalation risk here (SECURITY INVOKER, RLS-bound,
-- and anon has no JWT so every underlying count would read as zero
-- anyway), but every function in this project is deliberately locked down
-- the same way regardless, so the next one written by copy-paste inherits
-- the same shape.
revoke all on function public.report_category_badges(uuid) from public;
revoke all on function public.report_category_badges(uuid) from anon;
grant execute on function public.report_category_badges(uuid) to authenticated, service_role;

-- Realtime: payments/member_subscriptions were already published (0013).
-- inventory_sales and expenses are what the "sales"/"expenses"/"accounts"
-- badges need to increment live; report_category_views is what lets a
-- second open tab (or a second device signed into the same owner account)
-- see its own badge clear the instant the first one marks a category
-- viewed. RLS still gates delivery underneath — the same guarantee every
-- existing subscription in this app already relies on (0013/0030/0034).
alter publication supabase_realtime add table public.inventory_sales;
alter publication supabase_realtime add table public.expenses;
alter publication supabase_realtime add table public.report_category_views;
