import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const ids = Array.from({length: 8}, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`);
const [org, member, branch, plan, user, group, key, otherKey] = ids;
await db.exec(`
  create role authenticated; create role anon; create role service_role;
  create schema auth; create schema app;
  create function auth.uid() returns uuid language sql as $$ select current_setting('test.actor')::uuid $$;
  create function app.current_user_org_ids() returns uuid[] language sql as $$ select array[current_setting('test.org')::uuid] $$;
  create function app.current_user_branch_ids() returns uuid[] language sql as $$ select array[current_setting('test.branch')::uuid] $$;
  create function app.is_owner_or_staff(uuid) returns boolean language sql as $$ select current_setting('test.allowed') = 'yes' $$;
  create function app.can_record_payments(uuid) returns boolean language sql as $$ select current_setting('test.allowed') = 'yes' $$;
  create table public.members(id uuid primary key, organization_id uuid, branch_id uuid, deleted_at timestamptz);
  create table public.member_subscriptions (
    id uuid primary key default gen_random_uuid(), organization_id uuid, member_id uuid, branch_id uuid,
    plan_id uuid, plan_name_snapshot text, start_date date, end_date date, agreed_price_minor bigint,
    list_price_minor bigint, currency text, price_override_reason text, trainer_id uuid, group_id uuid,
    status text default 'active', deleted_at timestamptz
  );
  create table public.payments (
    id uuid primary key default gen_random_uuid(), organization_id uuid, member_id uuid, branch_id uuid,
    subscription_id uuid references public.member_subscriptions(id), amount_minor bigint not null check(amount_minor > 0),
    currency text, method text, status text, reference text, recorded_by uuid, paid_at timestamptz,
    idempotency_key uuid, duplicate_override boolean,
    unique(organization_id, idempotency_key)
  );
  alter table public.payments enable row level security;
  create policy payments_read on public.payments for select to authenticated using(organization_id = any(app.current_user_org_ids()));
  create policy payments_write on public.payments for insert to authenticated with check (
    organization_id = any(app.current_user_org_ids()) and branch_id = any(app.current_user_branch_ids())
    and app.can_record_payments(organization_id) and recorded_by = auth.uid()
    and current_setting('test.payment_write') = 'yes'
  );
  grant usage on schema public, auth, app to authenticated;
  grant select on public.members, public.member_subscriptions, public.payments to authenticated;
  grant insert on public.payments to authenticated;
  insert into public.members values('${member}', '${org}', '${branch}', null);
  set test.actor = '${user}'; set test.org = '${org}'; set test.branch = '${branch}';
  set test.allowed = 'yes'; set test.payment_write = 'yes';
`);
// Exercise the real current membership writer, rather than a mock transaction.
const existing = readFileSync(new URL('../supabase/migrations/0067_plan_groups.sql', import.meta.url), 'utf8');
await db.exec(existing.slice(existing.indexOf('create or replace function public.sell_membership_write(')));
await db.exec(readFileSync(new URL('../supabase/migrations/0104_atomic_membership_with_payment.sql', import.meta.url), 'utf8'));
await db.exec('set role authenticated');
const args = [org, member, branch, plan, 'Monthly', '2026-10-04', '2026-11-04', 100000, 100000, 'INR', null, null, group, [], 150000, 'upi', null, key];
const call = (patch = {}) => db.query(`select public.sell_membership_with_payment_write(${args.map((_, i) => `$${i+1}`).join(',')}) as result`, args.map((v, i) => i in patch ? patch[i] : v));
const counts = async () => (await db.query('select (select count(*)::int from public.member_subscriptions) as terms, (select count(*)::int from public.payments) as payments')).rows[0];

// Crucial case: membership insert succeeds inside the function, then payment
// RLS rejects its insert. Postgres must leave neither record behind.
await db.exec("set test.payment_write = 'no'");
await assert.rejects(call(), /row-level security/);
assert.deepEqual(await counts(), {terms: 0, payments: 0});
await db.exec("set test.payment_write = 'yes'");
for (const amount of [null, 0, -100, 100000001]) {
  await assert.rejects(call({14: amount}), /positive amount/);
  assert.deepEqual(await counts(), {terms: 0, payments: 0});
}
await assert.rejects(call({15: null}), /positive amount/);
await assert.rejects(call({15: 'invalid'}), /positive amount/);
await assert.rejects(call({17: null}), /positive amount/);
await assert.rejects(call({13: [key]}), /Change existing memberships/);
await assert.rejects(call({1: otherKey}), /Member not found/);
await db.exec("set test.allowed = 'no'");
await assert.rejects(call(), /Not authorized/);
await db.exec("set test.allowed = 'yes'");
await assert.rejects(call({0: otherKey}), /Not authorized/);
await assert.rejects(call({2: otherKey}), /Not authorized/);

const first = (await call()).rows[0].result;
assert.equal(first.replayed, false);
assert.ok(first.payment_id && first.subscription_id);
assert.deepEqual(await counts(), {terms: 1, payments: 1});
const stored = (await db.query('select * from public.payments')).rows[0];
assert.equal(Number(stored.amount_minor), 150000); // includes the joining fee
assert.equal(stored.subscription_id, first.subscription_id);
assert.equal(stored.recorded_by, user);
assert.equal(stored.status, 'succeeded');
const retry = (await call()).rows[0].result;
assert.deepEqual(retry, {...first, replayed: true});
assert.deepEqual(await counts(), {terms: 1, payments: 1});
for (const patch of [{14: 100000}, {5: '2026-10-05'}, {15: 'cash'}, {16: 'changed'}, {7: 90000}]) {
  await assert.rejects(call(patch), /different or voided payment/);
}
await db.exec("reset role; update public.payments set status = 'voided'; set role authenticated;");
await assert.rejects(call(), /different or voided payment/);
assert.deepEqual(await counts(), {terms: 1, payments: 1});
await db.exec('reset role; set role anon');
await assert.rejects(call(), /permission denied/);
await db.close();
console.log('Atomic membership/payment database checks: PASS (payment RLS rollback, positive amounts, permissions, joining fee, retries, changed request and voided receipt).');
