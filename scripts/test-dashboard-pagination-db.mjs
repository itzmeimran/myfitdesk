import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { deriveMemberStatus, membershipCoverageEndDate } from "@/core/membership/status";

const db = new PGlite();
const org = "00000000-0000-0000-0000-000000000001";
const branch = "00000000-0000-0000-0000-000000000002";
const other = "00000000-0000-0000-0000-000000000003";
const group = "00000000-0000-0000-0000-000000000004";
const today = "2026-11-26";
const rows = async (sql, args) => (await db.query(sql, args)).rows;
const page = async (filters = "") => (await rows(
  `select public.members_directory_page($1, $2, $3 ${filters}) as result`, [org, branch, today],
))[0].result;
const paid = (ids, branchId = branch) => rows(
  "select * from public.subscription_paid_totals($1, $2, $3::uuid[]) order by subscription_id",
  [org, branchId, ids],
);

try {
  await db.exec(`
    create role authenticated;
    create role anon;
    create role service_role;
    create schema app;
    grant usage on schema app to authenticated;
    create table public.members (
      id uuid primary key default gen_random_uuid(), organization_id uuid, branch_id uuid,
      member_code text, first_name text, last_name text, phone_e164 text, email text,
      joined_on date, created_at timestamptz, avatar_path text, avatar_url text,
      status text default 'active', deleted_at timestamptz
    );
    create table public.member_subscriptions (
      id uuid primary key default gen_random_uuid(), organization_id uuid, branch_id uuid,
      member_id uuid, group_id uuid, plan_name_snapshot text, start_date date, end_date date,
      status text, deleted_at timestamptz
    );
    create table public.payments (
      organization_id uuid, branch_id uuid, member_id uuid, subscription_id uuid,
      amount_minor bigint, status text, paid_at timestamptz default '2026-11-26T04:00:00Z'
    );
    create function app.current_user_org_ids() returns uuid[] language sql stable as
      $$ select array[current_setting('test.org')::uuid] $$;
    create function app.current_user_branch_ids() returns uuid[] language sql stable as
      $$ select string_to_array(current_setting('test.branch'), ',')::uuid[] $$;
    create function app.is_owner_or_staff(uuid) returns boolean language sql stable as
      $$ select current_setting('test.role') in ('owner','staff') $$;
    create function app.is_owner(uuid) returns boolean language sql stable as
      $$ select current_setting('test.role') = 'owner' $$;
    grant select on public.members, public.member_subscriptions, public.payments to authenticated;
    alter table public.members enable row level security;
    alter table public.member_subscriptions enable row level security;
    alter table public.payments enable row level security;
    create policy members_select on public.members for select to authenticated
      using (organization_id = any(app.current_user_org_ids()) and branch_id = any(app.current_user_branch_ids()));
    create policy subscriptions_select on public.member_subscriptions for select to authenticated
      using (organization_id = any(app.current_user_org_ids()) and branch_id = any(app.current_user_branch_ids()));
  `);
  for (const name of [
    "20260930125138_staff_branch_payment_receipt_visibility.sql",
    "0175_batch_subscription_paid_totals.sql",
    "0176_members_directory_pagination.sql",
    "0177_preserve_transferred_membership_payment_totals.sql",
    "0217_expiry_watch_pagination.sql",
  ]) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8"));
  }
  await rows(`
    insert into public.members (organization_id, branch_id, member_code, first_name, joined_on, created_at)
    select $1, $2, 'M' || i, 'Bulk', '2026-11-01', '2026-11-25'
    from generate_series(1, 2101) i
  `, [org, branch]);
  const fixtures = {
    Chain: [["active", "2026-11-01", today], ["active", "2026-11-27", "2026-12-10"], ["frozen", "2026-12-11", "2027-01-02"]],
    Gap: [["active", "2026-11-01", today], ["active", "2026-11-28", "2026-12-10"]],
    OtherGroup: [["active", "2026-11-01", today], ["active", "2026-11-27", "2026-12-10", other]],
    Frozen: [["frozen", "2026-11-01", "2026-11-04"]],
    Upcoming: [["active", "2026-11-27", "2026-12-04"]],
    Expiring: [["active", "2026-11-01", "2026-12-03"]],
    Cancelled: [["cancelled", "2026-11-01", "2026-12-10"]],
  };
  const ids = {};
  for (const [name, terms] of Object.entries(fixtures)) {
    const [{ id }] = await rows(`
      insert into public.members (organization_id, branch_id, member_code, first_name, email, joined_on, created_at)
      values ($1, $2, $3, $3, $3 || '@example.test', '2026-10-01', '2026-10-01') returning id
    `, [org, branch, name]);
    ids[name] = [];
    for (const [status, startDate, endDate, groupId = group] of terms) {
      const [sub] = await rows(`
        insert into public.member_subscriptions
          (organization_id, branch_id, member_id, group_id, plan_name_snapshot, start_date, end_date, status)
        values ($1, $2, $3, $4, 'Monthly', $5, $6, $7) returning id
      `, [org, branch, id, groupId, startDate, endDate, status]);
      ids[name].push({ id: sub.id, member: id });
    }
  }
  const outsider = (await rows(`
    insert into public.member_subscriptions (organization_id, branch_id, status)
    values ($1, $2, 'active') returning id
  `, [org, other]))[0].id;
  const chain = ids.Chain[0];
  await rows(`
    insert into public.payments (organization_id, branch_id, member_id, subscription_id, amount_minor, status) values
      ($1, $2, $3, $4, 400, 'succeeded'), ($1, $2, $3, $4, 600, 'succeeded'),
      ($1, $2, $3, $4, 900, 'pending_confirmation'), ($1, $2, $3, $4, 500, 'refunded')
  `, [org, branch, chain.member, chain.id]);
  await rows("select set_config('test.org', $1, false), set_config('test.branch', $2, false), set_config('test.role', 'owner', false)", [org, branch]);
  await db.exec("set role authenticated");

  const first = await page(", p_page_size => 25");
  const second = await page(", p_page_size => 25, p_page => 2");
  assert.equal(first.total, 2108);
  assert.equal(first.rows.length, 25);
  assert.equal(new Set([...first.rows, ...second.rows].map((row) => row.id)).size, 50);
  const tail = await page(", p_page_size => 25, p_page => 9999");
  assert.equal(tail.page, 85);
  assert.equal(tail.rows.length, 8);
  for (const [name, terms] of Object.entries(fixtures)) {
    const result = await page(`, p_search => '${name}@example.test'`);
    const normalized = terms.map(([status, start_date, end_date, group_id = group]) => ({ status, start_date, end_date, group_id }));
    assert.equal(result.total, 1, name);
    assert.equal(result.rows[0].status, deriveMemberStatus(normalized, today), name);
    assert.equal(result.rows[0].endsOn, membershipCoverageEndDate(normalized, today), name);
  }
  const expired = await page(", p_status => 'Expired', p_plan => 'Monthly', p_expiry_to => '2026-11-26', p_join_to => '2026-10-01', p_sort => 'name_desc'");
  assert.deepEqual(expired.rows.map((row) => row.name), ["OtherGroup", "Gap"]);
  assert.equal(expired.summary.total, 2108);
  assert.equal(expired.branchActive, 3);
  assert.equal((await page(", p_search => 'Gap', p_month_start => '2026-10-31T18:30:00Z'")).revenueMinor, 1000);
  assert.equal((await page(", p_search => 'does not exist'")).total, 0);
  assert.equal((await page(", p_pending_payment => true")).total, 1);
  assert.deepEqual(await paid([chain.id, chain.id, outsider]), [{ subscription_id: chain.id, paid_minor: 1000 }]);
  assert.deepEqual(await paid([ids.Gap[0].id]), [{ subscription_id: ids.Gap[0].id, paid_minor: 0 }]);
  assert.deepEqual(await paid([outsider], other), []);
  assert.deepEqual(await paid([]), []);
  await assert.rejects(paid(Array(151).fill(chain.id)), /At most 150/);
  await db.exec("select set_config('test.role', 'staff', false)");
  assert.equal((await paid([chain.id]))[0].paid_minor, 1000);
  assert.equal((await page(", p_month_start => '2026-10-31T18:30:00Z'")).revenueMinor, null);
  await db.exec("select set_config('test.role', 'trainer', false)");
  assert.deepEqual(await paid([chain.id]), []);
  assert.equal((await page(", p_pending_payment => true")).total, 0);
  assert.equal((await page()).total, 2108);

  // Move the membership to a new branch, leaving the original receipts
  // where they were recorded. A subsequent payment belongs to the new branch.
  await db.exec("reset role");
  await rows("update public.member_subscriptions set branch_id = $1 where member_id = $2", [other, chain.member]);
  await rows("update public.members set branch_id = $1 where id = $2", [other, chain.member]);
  await rows(`
    insert into public.payments (organization_id, branch_id, member_id, subscription_id, amount_minor, status)
    values ($1, $2, $3, $4, 250, 'succeeded')
  `, [org, other, chain.member, chain.id]);
  await rows("select set_config('test.branch', $1, false), set_config('test.role', 'owner', false)", [`${branch},${other}`]);
  await db.exec("set role authenticated");
  assert.deepEqual(await paid([chain.id, outsider]), [{ subscription_id: chain.id, paid_minor: 1250 }]);
  assert.deepEqual(await paid([chain.id], other), [{ subscription_id: chain.id, paid_minor: 1250 }]);
  await rows("select set_config('test.branch', $1, false), set_config('test.role', 'staff', false)", [other]);
  assert.deepEqual(await paid([chain.id], other), [{ subscription_id: chain.id, paid_minor: 250 }]);
  assert.deepEqual(await paid([chain.id], branch), []);
  await rows("select set_config('test.branch', $1, false)", [branch]);
  assert.deepEqual(await paid([chain.id], branch), []);

  const expiry = async (from, to, search = "", latest = true, number = 1, focus = null) =>
    (await rows("select expiry_watch_page($1,$2,$3,$3::date+$4::int,$3::date+$5::int,$6,$7,$8,$9) as result",
      [org, branch, today, from, to, search, latest, number, focus]))[0].result;
  assert.deepEqual((await expiry(0, 0)).rows.map(r => r.name), ["Gap", "OtherGroup"]);
  assert.deepEqual((await expiry(1, 7)).rows.map(r => r.name), ["Expiring"]);
  await db.exec("reset role");
  await rows(`
    insert into public.member_subscriptions (organization_id,branch_id,member_id,start_date,end_date,status)
    select $1,$2,id,$3::date-100,$3::date-(1+substring(member_code from 2)::int % 30),'active'
    from public.members where first_name = 'Bulk'
  `, [org, branch, today]);
  await db.exec("set role authenticated");
  const newest = await expiry(-30, -1);
  const next = await expiry(-30, -1, "", true, 2);
  assert.equal(newest.total, 2101);
  assert.equal(newest.rows.length, 25);
  assert.equal(new Set([...newest.rows,...next.rows].map(r => r.memberId)).size, 50);
  assert.equal(newest.rows[0].daysFromToday, -1);
  assert.equal((await expiry(-30, -1, "", false)).rows[0].daysFromToday, -30);
  assert.equal((await expiry(-30, -1, "m2101")).total, 1);
  assert.equal((await expiry(-30, -1, "", true, 1, next.rows[0].subscriptionId)).page, 2);
  assert.equal((await expiry(-30, -1, "", true, 100)).rows.length, 1);
  await db.exec("select set_config('test.role', 'trainer', false)");
  assert.equal((await expiry(-30, -1)).total, 0);

  await db.exec("set role anon");
  await assert.rejects(paid([chain.id]), /permission denied/);
  await assert.rejects(page(), /permission denied/);
} finally {
  await db.close();
}
console.log("Transactions batch totals, Members pagination and Expiry Watch pagination passed (Postgres, RLS and status parity).");
