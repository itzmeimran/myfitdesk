process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://test.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= 'sb_publishable_test';
process.env.SUPABASE_SECRET_KEY ??= 'sb_secret_test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createFakeSupabase } from './lib/fake-supabase.mjs';
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/core/auth/get-session-context') return {url: 'atomic:session', shortCircuit: true};
    if (specifier === '@/core/db/server-client') return {url: 'atomic:client', shortCircuit: true};
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'atomic:session') return {format: 'module', source: 'export async function getSessionContext() { globalThis.__atomicSessionCalls++; return globalThis.__atomicCtx; }', shortCircuit: true};
    if (url === 'atomic:client') return {format: 'module', source: 'export async function createClient() { return globalThis.__atomicDb; }', shortCircuit: true};
    return next(url, context);
  },
});
const {sellMembershipWithPayment} = await import('@/features/subscriptions/sell-with-payment-actions');
const {__afterCallbacks} = await import('next/server');
const [org, member, branch, plan, user, key] = Array.from({length: 6}, (_, i) => `00000000-0000-4000-8000-${String(i+1).padStart(12, '0')}`);
globalThis.__atomicSessionCalls = 0;
globalThis.__atomicCtx = {organization: {id: org, name: 'Test gym', default_timezone: 'Asia/Kolkata'}, role: 'owner', userId: user, billing: {canWrite: true}, paymentPermissions: {canRecord: true}};
function form(patch = {}) {
  const fd = new FormData();
  for (const [name, value] of Object.entries({memberId: member, planId: plan, startDate: '2026-10-04', priceRupees: '1000', amountRupees: '1500', paymentMethod: 'upi', paymentIdempotencyKey: key, ...patch})) {
    if (value !== null) fd.set(name, value);
  }
  return fd;
}
const db = createFakeSupabase({members: [{id: member, organization_id: org, branch_id: branch, deleted_at: null}], branches: [{id: branch, organization_id: org, gym_id: 'gym', currency: 'INR'}], membership_plans: [{id: plan, organization_id: org, name: 'Monthly', status: 'active', list_price_minor: 100000, currency: 'INR', duration_days: 30, group_id: 'general'}], member_subscriptions: [], payments: []});
globalThis.__atomicDb = db;
const originalRpc = db.rpc.bind(db);
let failure = {code: 'PGRST202', message: 'function missing'};
let paidCalls = 0;
db.rpc = async (name, args) => {
  if (name === 'sell_membership_write') throw new Error('Paid action fell back to a separate membership write');
  if (name !== 'sell_membership_with_payment_write') return originalRpc(name, args);
  paidCalls++;
  if (failure) return {data: null, error: failure};
  const existing = db.db.tables.payments.find(p => p.idempotency_key === args.p_payment_idempotency_key);
  if (existing) return {data: {payment_id: existing.id, subscription_id: existing.subscription_id, replayed: true}, error: null};
  // Stub only the RPC response/committed rows. The separate database test
  // exercises the real SQL transaction and its rollback under payment RLS.
  const term = {id: 'saved-term', organization_id: org, member_id: member, branch_id: branch, group_id: args.p_group_id, status: 'active', start_date: args.p_start_date, end_date: args.p_end_date, agreed_price_minor: args.p_agreed_price_minor};
  db.db.tables.member_subscriptions.push(term);
  db.db.tables.payments.push({id: 'saved-payment', subscription_id: term.id, organization_id: org, member_id: member, branch_id: branch, amount_minor: args.p_payment_amount_minor, status: 'succeeded', idempotency_key: args.p_payment_idempotency_key});
  return {data: {payment_id: 'saved-payment', subscription_id: term.id, replayed: false}, error: null};
};
for (const patch of [{amountRupees: null}, {amountRupees: ''}, {amountRupees: '0'}, {paymentMethod: null}, {paymentMethod: ''}]) {
  assert.ok((await sellMembershipWithPayment({error: null}, form(patch))).error);
}
assert.equal(globalThis.__atomicSessionCalls, 0);
assert.equal(paidCalls, 0);
assert.ok((await sellMembershipWithPayment({error: null}, form())).error);
assert.equal(db.db.tables.member_subscriptions.length, 0);
assert.equal(db.db.tables.payments.length, 0);
assert.equal(__afterCallbacks.length, 0);
failure = null;
const saved = await sellMembershipWithPayment({error: null}, form());
assert.equal(saved.error, null);
assert.equal(saved.paymentRecorded, true);
assert.equal(db.db.tables.payments[0].amount_minor, 150000);
assert.equal(__afterCallbacks.length, 2);
const notificationCount = db.db.tables.notifications.length;
const retried = await sellMembershipWithPayment({error: null}, form());
assert.deepEqual(retried, saved);
assert.equal(db.db.tables.payments.length, 1);
assert.equal(db.db.tables.member_subscriptions.length, 1);
assert.equal(db.db.tables.notifications.length, notificationCount);
assert.equal(__afterCallbacks.length, 2); // no repeated email or receipt send
console.log('Atomic paid add-member flow: PASS (required amount/method, no separate-write fallback, joining fee, committed receipt and retry without repeated effects).');
