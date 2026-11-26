// Focused checks for the expiry/payment issues reported on 5 October 2026.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://test.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= 'sb_publishable_test';
process.env.SUPABASE_SECRET_KEY ??= 'sb_secret_test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './lib/fake-supabase.mjs';
import { registerHooks } from 'node:module';
// Invalid combined forms must return before resolving any session or writing.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/core/auth/get-session-context') return {url:'audit:session',shortCircuit:true};
    return next(specifier,context);
  },
  load(url, context, next) {
    if (url === 'audit:session') return {format:'module',source:'export function getSessionContext() { throw new Error("Invalid payment reached the session lookup"); }',shortCircuit:true};
    return next(url,context);
  }
});
const { recordPaymentCore } = await import('@/features/payments/record-payment-core');
const { sellMembershipWithPayment } = await import('@/features/subscriptions/sell-with-payment-actions');
const { listExpiryWatchMembers } = await import('@/features/expiry-watch/queries');
const { tallyMembership } = await import('@/features/dashboard/queries');
const { buildMembershipDues } = await import('@/features/payments/membership-dues-calc');
const { EXPIRING_SOON_DAYS, UPCOMING_EXPIRY_WATCH_DAYS, todayIsoInTimeZone, addDaysIso } = await import('@/core/membership/status');
const ORG = '00000000-0000-4000-8000-000000000001';
const MEMBER = '00000000-0000-4000-8000-000000000002';
const BRANCH = '00000000-0000-4000-8000-000000000003';
const PLAN = '00000000-0000-4000-8000-000000000004';
const KEY = '00000000-0000-4000-8000-000000000005';
const today = todayIsoInTimeZone('Asia/Kolkata');
const ctx = { organization: { id: ORG, name: 'Test gym' }, userId: KEY, role: 'owner' };
const term = { id: 'term', member_id: MEMBER, organization_id: ORG, branch_id: BRANCH, group_id: 'general', start_date: addDaysIso(today,-22), end_date: addDaysIso(today,7), status: 'active', agreed_price_minor: 100000, plan_name_snapshot: 'Monthly', deleted_at: null };
function seed() {
  return createFakeSupabase({ members: [{ id: MEMBER, organization_id: ORG, branch_id: BRANCH, first_name: 'Hemanth', status: 'active', deleted_at: null }], member_subscriptions: [{...term}], branches: [{ id: BRANCH, organization_id: ORG, timezone: 'Asia/Kolkata', currency: 'INR' }], payments: [], whatsapp_messages: [] });
}
for (const amount of ['', ' ', '0', '0.00', '-1', 'NaN']) {
  const db = seed();
  const result = await recordPaymentCore(db,ctx,{ memberId: MEMBER, subscriptionId: 'term', amountRupees: amount, method:'cash',reference:null,confirmDuplicate:true,idempotencyKey:KEY });
  assert.ok(result.error,`Reject ${JSON.stringify(amount)}`);
  assert.equal(db.db.tables.payments.length,0);
  assert.equal(db.db.tables.member_subscriptions.length,1);
  const form = new FormData();
  for (const [key,value] of Object.entries({memberId:MEMBER,planId:PLAN,startDate:today,priceRupees:'1000',paymentMethod:'cash',paymentIdempotencyKey:KEY,amountRupees:amount})) form.set(key,value);
  const combined = await sellMembershipWithPayment({error:null},form);
  assert.match(combined.error,/amount greater than zero/);
  assert.equal(combined.subscriptionId,undefined);
}
{
  const db = seed();
  const originalRpc = db.rpc.bind(db);
  db.rpc = (name,args) => name === 'subscription_paid_minor' ? Promise.resolve({data:null,error:{message:'unavailable'}}) : originalRpc(name,args);
  const result = await recordPaymentCore(db,ctx,{memberId:MEMBER,subscriptionId:'term',amountRupees:'1000',method:'cash',reference:null,confirmDuplicate:true,idempotencyKey:KEY});
  assert.match(result.error,/verify the outstanding balance/);
  assert.equal(db.db.tables.payments.length,0);
}
{
  const db = seed();
  db.db.tables.member_subscriptions[0].member_id = 'another-member';
  const result = await recordPaymentCore(db,ctx,{memberId:MEMBER,subscriptionId:'term',amountRupees:'1000',method:'cash',reference:null,confirmDuplicate:true,idempotencyKey:KEY});
  assert.match(result.error,/verify this membership/);
  assert.equal(db.db.tables.payments.length,0);
}
{
  const db = seed();
  const result = await recordPaymentCore(db,ctx,{memberId:MEMBER,subscriptionId:'term',amountRupees:'1000',method:'cash',reference:null,confirmDuplicate:true,idempotencyKey:KEY});
  assert.equal(result.error,null);
  assert.ok(result.paymentId);
  assert.equal(db.db.tables.payments[0].amount_minor,100000);
}
assert.equal(UPCOMING_EXPIRY_WATCH_DAYS,EXPIRING_SOON_DAYS);
assert.equal(tallyMembership([term],today).expiringMembers,1);
const lists = await listExpiryWatchMembers(seed(),ORG,BRANCH,'Asia/Kolkata',30,UPCOMING_EXPIRY_WATCH_DAYS);
assert.equal(lists.expiringSoon.length,1);
assert.equal(lists.expiringSoon[0].name,'Hemanth');
assert.equal(lists.expiringSoon[0].daysFromToday,7);
const chained = seed();
chained.db.tables.member_subscriptions[0].end_date = today;
chained.db.tables.member_subscriptions[0].currency = 'INR';
chained.db.tables.member_subscriptions.push({
  ...term, id: 'renewal', start_date: addDaysIso(today,1), end_date: addDaysIso(today,5), currency: 'INR',
});
const followUps = await listExpiryWatchMembers(chained,ORG,BRANCH,'Asia/Kolkata',30,7,{ includeAvatars: false, includeRenewalEstimate: true });
assert.equal(followUps.recentlyExpired.length,0, 'renewed coverage must not show as expired today');
assert.equal(followUps.expiringSoon[0].endDate,addDaysIso(today,5));
assert.deepEqual(followUps.expiringSoon[0].renewalEstimate,{ minor:100000, currency:'INR' });
const dues = buildMembershipDues([{subscriptionId:'term',agreedPriceMinor:100000,startDate:today}],new Map([['term',0]]));
assert.equal(dues[0].dueMinor,100000);
console.log('System audit checks: PASS (empty payments, failed balance lookup, wrong membership, valid payment, 7-day expiry and unpaid membership dues).');
