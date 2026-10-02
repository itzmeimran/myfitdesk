import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL:'https://test.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'test',SUPABASE_SECRET_KEY:'test',
  RAZORPAY_KEY_ID:'rzp_test_unit',RAZORPAY_KEY_SECRET:'secret',RAZORPAY_WEBHOOK_SECRET:'webhook',
  RAZORPAY_BILLING_ENVIRONMENT:'test',CRON_SECRET:'test-cron',
});
delete process.env.PLATFORM_AUTOPAY_ENABLED;
let serviceCalls = 0;
const stubs = {
  '@/core/db/service-client':'export function createServiceClient(){globalThis.__disabledServiceCall();throw Error("Unexpected database access");}',
  '@/core/perf/api-monitor':'export function withApiMonitoring(fn){return fn;}',
  'next/server':'export class NextResponse extends Response { static json(value,init){return new NextResponse(JSON.stringify(value),init);} } export function after() {}',
};
globalThis.__disabledServiceCall = () => { serviceCalls++; };
registerHooks({
  resolve(name,ctx,next) { return name in stubs ? {url:'flag-stub:'+name,shortCircuit:true} : next(name,ctx); },
  load(url,ctx,next) { return url.startsWith('flag-stub:') ? {format:'module',source:stubs[url.slice(10)],shortCircuit:true} : next(url,ctx); },
});
const { serverEnv } = await import('../src/core/config/server.ts');
const { getRecurringGateway, getRecurringSettlementGateway, getPlatformGatewayCredentials, isAutoPayConfigured } =
  await import('../src/features/billing/server/platform-gateway.ts');
const { getAutoPayView } = await import('../src/features/billing/autopay-queries.ts');
const { ensureCurrentRenewalPlan } = await import('../src/features/billing/renewal-plan.ts');
const { GET } = await import('../src/app/api/cron/billing-autopay/route.ts');
assert.equal(serverEnv.PLATFORM_AUTOPAY_ENABLED,false,'missing flag defaults to off even with valid gateway credentials');
assert.equal(isAutoPayConfigured(),false);
assert.throws(getRecurringGateway,/AutoPay is disabled/);
assert.ok(getPlatformGatewayCredentials(),'manual billing remains configured');
assert.equal(getRecurringSettlementGateway().environment,'test','genuine prior payments can still be recorded');
const failClient = { from() { throw Error('Disabled feature must not query'); }, rpc() { throw Error('Disabled feature must not reserve plans'); } };
assert.equal((await getAutoPayView(failClient,'org','legacy')).configured,false);
await assert.rejects(ensureCurrentRenewalPlan(failClient,'pkg'),/AutoPay is disabled/);
assert.equal((await GET(new Request('https://test.invalid/api/cron/billing-autopay'))).status,401);
const result = await GET(new Request('https://test.invalid/api/cron/billing-autopay',{headers:{authorization:'Bearer test-cron'}}));
assert.equal(result.status,200);
assert.deepEqual(await result.json(),{skipped:'autopay_disabled'});
assert.equal(serviceCalls,0,'disabled cron does no database/provider work');
serverEnv.PLATFORM_AUTOPAY_ENABLED=true;
assert.equal(isAutoPayConfigured(),true);
assert.equal(getRecurringGateway().environment,'test');
serverEnv.PLATFORM_AUTOPAY_ENABLED=false;
assert.equal(isAutoPayConfigured(),false);
console.log('AutoPay rollout flag: default-off, hidden UI, blocked plan creation, authenticated idle cron, preserved manual billing/settlement and explicit opt-in passed.');
