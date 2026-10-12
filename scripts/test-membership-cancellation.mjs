import assert from 'node:assert/strict';
import { createFakeSupabase } from './lib/fake-supabase.mjs';
import { cancelBlocker, loadTermFunding } from '@/features/subscriptions/term-funding';

const base = createFakeSupabase({
  member_subscriptions: [{ id: 'term', organization_id: 'org', branch_id: 'branch', member_id: 'member',
    status: 'active', plan_name_snapshot: 'Monthly', start_date: '2026-11-04', end_date: '2026-12-03',
    agreed_price_minor: 100000, currency: 'INR', deleted_at: null }],
  payments: [],
});
const originalFrom = base.from.bind(base);
base.from = (table) => {
  if (table !== 'payments') return originalFrom(table);
  const query = {
    select() { return this; }, eq() { return this; }, limit() { return this; },
    then(resolve) { return Promise.resolve({ data: null, error: { message: 'Payments unavailable' } }).then(resolve); },
  };
  return query;
};
const funding = await loadTermFunding(base, 'org', 'term');
assert.equal(funding.paidMinor, null);
assert.match(cancelBlocker(funding), /Couldn't check the payments/);
console.log('ok: failed pending-payment lookup prevents cancellation instead of assuming no pending money');
