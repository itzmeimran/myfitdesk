import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const [org, otherOrg, branch, member, actor, current, renewal, originalPayment, mistakenPayment, extraPayment] =
  Array.from({ length: 10 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`);
await db.exec(`
  create role authenticated; create role anon; create role service_role;
  create schema app; create schema auth;
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.actor'), '')::uuid $$;
  create function app.current_user_org_ids() returns uuid[] language sql as $$ select array[current_setting('test.org')::uuid] $$;
  create function app.current_user_branch_ids() returns uuid[] language sql as $$ select array[current_setting('test.branch')::uuid] $$;
  create function app.is_owner(uuid) returns boolean language sql as $$ select current_setting('test.owner') = 'yes' and $1 = current_setting('test.org')::uuid $$;
  create function app.can_void_payments(uuid) returns boolean language sql as $$ select current_setting('test.void') = 'yes' and $1 = current_setting('test.org')::uuid $$;
  create table public.member_subscriptions (
    id uuid primary key, organization_id uuid, branch_id uuid, member_id uuid,
    status text, start_date date, end_date date, agreed_price_minor bigint, deleted_at timestamptz
  );
  create table public.payments (
    id uuid primary key, organization_id uuid, branch_id uuid, member_id uuid,
    subscription_id uuid references public.member_subscriptions(id), amount_minor bigint,
    status text, provider text, recorded_by uuid, void_reason text, voided_by uuid, voided_at timestamptz
  );
  alter table public.member_subscriptions enable row level security;
  alter table public.payments enable row level security;
  create policy term_access on public.member_subscriptions to authenticated
    using (organization_id = any(app.current_user_org_ids()) and branch_id = any(app.current_user_branch_ids()));
  create policy payment_access on public.payments to authenticated
    using (organization_id = any(app.current_user_org_ids()) and branch_id = any(app.current_user_branch_ids()));
  grant usage on schema public, app, auth to authenticated;
  grant select, insert, update on public.member_subscriptions, public.payments to authenticated;
  set test.actor = '${actor}'; set test.org = '${org}'; set test.branch = '${branch}';
  set test.owner = 'yes'; set test.void = 'yes';
  insert into public.member_subscriptions values
    ('${current}', '${org}', '${branch}', '${member}', 'active', '2026-10-03', '2026-11-03', 100000, null),
    ('${renewal}', '${org}', '${branch}', '${member}', 'active', '2026-11-04', '2026-12-03', 100000, null);
  insert into public.payments(id,organization_id,branch_id,member_id,subscription_id,amount_minor,status,recorded_by) values
    ('${originalPayment}', '${org}', '${branch}', '${member}', '${current}', 100000, 'succeeded', '${actor}'),
    ('${mistakenPayment}', '${org}', '${branch}', '${member}', '${renewal}', 100000, 'succeeded', '${actor}');
`);
const legacy = readFileSync(new URL('../supabase/migrations/20260930061928_payment_workflow_hardening.sql', import.meta.url), 'utf8');
const start = legacy.indexOf('create or replace function public.void_recorded_payment(');
await db.exec(legacy.slice(start, legacy.indexOf('revoke execute on function', start)));
await db.exec('revoke all on function public.void_recorded_payment(uuid,text) from public; grant execute on function public.void_recorded_payment(uuid,text) to authenticated;');
await db.exec(readFileSync(new URL('../supabase/migrations/0114_atomic_membership_cancellation.sql', import.meta.url), 'utf8'));
await db.exec('set role authenticated');

const call = (reason = 'Accidental renewal') => db.query(
  'select public.void_recorded_payment_and_cancel_term($1,$2)', [mistakenPayment, reason]);
const state = async () => (await db.query(`select
  (select status from public.payments where id = '${mistakenPayment}') as payment,
  (select status from public.member_subscriptions where id = '${renewal}') as term`)).rows[0];
const reset = () => db.exec(`update public.payments set status='succeeded',provider=null where id='${mistakenPayment}';
  update public.member_subscriptions set status='active' where id='${renewal}';`);

await call();
assert.deepEqual(await state(), { payment: 'voided', term: 'cancelled' });
assert.equal((await db.query(`select status from public.payments where id='${originalPayment}'`)).rows[0].status, 'succeeded');
assert.equal((await db.query(`select status from public.member_subscriptions where id='${current}'`)).rows[0].status, 'active');
assert.equal(Number((await db.query(`select coalesce(sum(greatest(0, s.agreed_price_minor -
  (select coalesce(sum(amount_minor),0) from public.payments p where p.subscription_id=s.id and p.status='succeeded'))),0) as due
  from public.member_subscriptions s where s.status in ('active','frozen','expired')`)).rows[0].due), 0);
console.log('ok: accidental renewal cancelled with no dues, original paid term preserved');

await reset();
await db.exec(`insert into public.payments(id,organization_id,branch_id,member_id,subscription_id,amount_minor,status,recorded_by)
  values('${extraPayment}','${org}','${branch}','${member}','${renewal}',1,'succeeded','${actor}')`);
await assert.rejects(call(), /Money has been paid/);
assert.deepEqual(await state(), { payment: 'succeeded', term: 'active' });
await db.exec(`update public.payments set status='pending_confirmation' where id='${extraPayment}'`);
await assert.rejects(call(), /waiting to be confirmed/);
assert.deepEqual(await state(), { payment: 'succeeded', term: 'active' });
await db.exec(`update public.payments set status='voided' where id='${extraPayment}'`);
console.log('ok: other successful and pending payments block cancellation and roll back the void');

await db.exec("set test.owner = 'no'");
await assert.rejects(call(), /Only an owner/);
await db.exec("set test.owner = 'yes'; set test.void = 'no'");
await assert.rejects(call(), /not allowed to void/);
await db.exec("set test.void = 'yes'");
await assert.rejects(call(''), /reason is required/);
await db.exec(`update public.payments set provider='razorpay' where id='${mistakenPayment}'`);
await assert.rejects(call(), /manually recorded/);
await db.exec(`update public.payments set provider=null where id='${mistakenPayment}'; set test.org='${otherOrg}';`);
await assert.rejects(call(), /Only an owner/);
await db.exec(`set test.org='${org}'; set test.actor='';`);
await assert.rejects(call(), /Authentication required/);
await db.exec(`set test.actor='${actor}'`);
await db.exec(`set test.branch='${otherOrg}'`);
await assert.rejects(call(), /Only an owner|Membership period not found/);
await db.exec(`set test.branch='${branch}'`);
assert.deepEqual(await state(), { payment: 'succeeded', term: 'active' });
console.log('ok: owner, void permission, authentication, organization and payment-method gates preserved');

// Inject a failure after the legacy void has written its row. The surrounding
// database function must still leave the succeeded payment and active term.
await db.exec(`reset role;
  create function public.fail_cancel() returns trigger language plpgsql as $$
    begin if new.status='cancelled' then raise exception 'simulated cancellation failure'; end if; return new; end $$;
  create trigger fail_cancel before update on public.member_subscriptions for each row execute function public.fail_cancel();
  set role authenticated;`);
await assert.rejects(call(), /simulated cancellation failure/);
assert.deepEqual(await state(), { payment: 'succeeded', term: 'active' });
await db.exec('reset role; drop trigger fail_cancel on public.member_subscriptions; set role authenticated;');
console.log('ok: cancellation failure rolls back the earlier payment void');

await assert.rejects(db.query('select public.cancel_unpaid_membership_term($1,$2)', [org, current]), /Money has been paid/);
await db.query('select public.void_recorded_payment($1,$2)', [mistakenPayment, 'Wrong coverage']);
assert.deepEqual(await state(), { payment: 'voided', term: 'active' });
await db.query('select public.cancel_unpaid_membership_term($1,$2)', [org, renewal]);
assert.deepEqual(await state(), { payment: 'voided', term: 'cancelled' });
await assert.rejects(db.query('select public.cancel_unpaid_membership_term($1,$2)', [org, renewal]), /already cancelled/);
assert.equal((await db.query(`select bool_and(not prosecdef) as invoker from pg_proc where proname in
  ('cancel_unpaid_membership_term','void_recorded_payment_and_cancel_term')`)).rows[0].invoker, true);
assert.equal((await db.query(`select has_function_privilege('anon',
  'public.void_recorded_payment_and_cancel_term(uuid,text)','execute') as allowed`)).rows[0].allowed, false);
console.log('ok: payment-only void and owner cancellation supported; invoker/RLS and anonymous denial verified');
await db.close();
