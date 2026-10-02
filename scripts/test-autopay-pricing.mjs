import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createFakeSupabase } from './lib/fake-supabase.mjs';
Object.assign(process.env,{NEXT_PUBLIC_SUPABASE_URL:'https://test.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'test',SUPABASE_SECRET_KEY:'test',
  RAZORPAY_KEY_ID:'rzp_test_unit',RAZORPAY_KEY_SECRET:'secret',RAZORPAY_WEBHOOK_SECRET:'webhook',RAZORPAY_BILLING_ENVIRONMENT:'test',MYFITDESK_APP_BASE_URL:'https://dev.myfitdesk.app',CRON_SECRET:'test-cron',PLATFORM_AUTOPAY_ENABLED:'true'});
let emails=0;let lastEmail;globalThis.__sendPriceEmail=input=>{emails++;lastEmail=input;return {ok:true};};
const modules={
  '@/features/email/system-email':'export async function sendSystemEmail(input){return globalThis.__sendPriceEmail(input);}',
  '@/core/db/service-client':'export function createServiceClient(){globalThis.__serviceCalls++;return globalThis.__priceClient;}',
  '@/core/perf/api-monitor':'export function withApiMonitoring(fn){return fn;}',
  'next/server':`export class NextResponse extends Response { static json(value,init){return new NextResponse(JSON.stringify(value),init);} } export function after() {}`,
};
registerHooks({resolve(name,ctx,next){return name in modules?{url:'pricing-stub:'+name,shortCircuit:true}:next(name,ctx);},
  load(url,ctx,next){return url.startsWith('pricing-stub:')?{format:'module',source:modules[url.slice(13)],shortCircuit:true}:next(url,ctx);}});
const {razorpayClient}=await import('../src/features/payment-gateway/providers/razorpay.ts');
const {ensureCurrentRenewalPlan}=await import('../src/features/billing/renewal-plan.ts');
const {reconcileAutoPayPriceChange}=await import('../src/features/billing/repricing.ts');
const {getAutoPayView}=await import('../src/features/billing/autopay-queries.ts');
const {GET}=await import('../src/app/api/cron/billing-autopay/route.ts');
const op={id:'op-a',organization_id:'org-a',package_id:'pkg-a',environment:'test',provider_plan_id:'plan_old',provider_subscription_id:'sub_old',state:'linked',
  amount_minor:59900,currency:'INR',start_at:'2030-01-01T00:00:00Z',created_at:'2029-12-01T00:00:00Z',price_change_amount_minor:69900,
  price_change_currency:'INR',price_change_effective_at:'2030-02-01T00:00:00Z',price_change_status:'pending_cancel',price_change_notice_claimed_at:null};
const client=createFakeSupabase({platform_billing_operations:[op],platform_packages:[{id:'pkg-a',razorpay_plan_test_id:'plan_old',razorpay_plan_live_id:null}],
  organization_subscriptions:[{organization_id:'org-a',provider_subscription_id:'sub_old',current_period_end:'2030-02-01T00:00:00Z'}],
  platform_payments:[],staff_memberships:[{organization_id:'org-a',role:'owner',access_status:'active',deletion_requested_at:null,email:'owner@test.invalid',first_name:'Asha'}]});
const stored=client.db.tables.platform_billing_operations[0];
let planVersion={version:'test_version',state:'reserved',package_id:'pkg-a',environment:'test',amount_minor:69900,currency:'INR',period:'monthly',interval:1,name:'Pro'};
let creates=0,cancels=0,remoteStatus='active';
const correctPlan={id:'plan_new',period:'monthly',interval:1,item:{amount:69900,currency:'INR'}};
razorpayClient.fetchPlan=async(_,id)=>id==='plan_old'?{...correctPlan,id, item:{amount:59900,currency:'INR'}}:correctPlan;
razorpayClient.createPlan=async(_,input)=>{creates++;assert.equal(input.item.amount,69900);assert.equal(input.notes.fitdesk_price_version,'test_version');return correctPlan;};
razorpayClient.findPlanByVersion=async()=>correctPlan;
razorpayClient.fetchSubscription=async()=>({id:'sub_old',plan_id:'plan_old',status:remoteStatus,start_at:1893456000,charge_at:1896134400,
  notes:{fitdesk_billing_operation_id:'op-a',fitdesk_organization_id:'org-a',environment:'test'}});
razorpayClient.cancelSubscription=async(_,id,atEnd)=>{assert.equal(id,'sub_old');assert.equal(atEnd,false);cancels++;remoteStatus='cancelled';return {status:'cancelled'};};
razorpayClient.listSubscriptionInvoices=async()=>({items:[]});
client.db.rpcResults.prepare_platform_autopay_repricing=()=>({...stored});
client.db.rpcResults.reserve_platform_renewal_plan=()=>({...planVersion});
client.db.rpcResults.claim_platform_renewal_plan=()=>{if(planVersion.state!=='reserved')return false;planVersion.state='submitted';return true;};
client.db.rpcResults.finish_platform_renewal_plan=({p_provider_plan})=>{planVersion.state='ready';planVersion.provider_plan_id=p_provider_plan;client.db.tables.platform_packages[0].razorpay_plan_test_id=p_provider_plan;return null;};
client.db.rpcResults.sync_platform_autopay=args=>{assert.ok(!('current_period_end' in args));if(args.p_status==='cancelled'&&args.p_reconciled){stored.state='terminal';stored.price_change_status='authorization_required';stored.price_change_effective_at='2030-03-01T00:00:00Z';}return null;};
await reconcileAutoPayPriceChange(client,op);
assert.equal(cancels,1);assert.equal(creates,1);assert.equal(emails,1);assert.equal(stored.state,'terminal');
assert.match(lastEmail.text,/1 March 2030/,'notification uses the reconciled paid-period boundary');
assert.equal(client.db.tables.organization_subscriptions[0].current_period_end,'2030-02-01T00:00:00Z');
await reconcileAutoPayPriceChange(client,stored);assert.equal(cancels,1);assert.equal(creates,1);assert.equal(emails,1);
assert.equal(await ensureCurrentRenewalPlan(client,'pkg-a'),'plan_new');assert.equal(creates,1);
// Uncertain plan POST is looked up, never repeated on a network retry.
planVersion={...planVersion,state:'submitted',provider_plan_id:undefined};
assert.equal(await ensureCurrentRenewalPlan(client,'pkg-a'),'plan_new');assert.equal(creates,1);
// Cancellation API returning before the provider confirms must not claim success.
remoteStatus='active';stored.state='linked';stored.price_change_status='pending_cancel';
stored.price_change_notice_claimed_at=null;
razorpayClient.cancelSubscription=async()=>({status:'active'});
await assert.rejects(reconcileAutoPayPriceChange(client,stored),/not confirmed/);
assert.equal(stored.state,'linked');assert.match(stored.price_change_error,/not confirmed/);
assert.equal(emails,1,'unconfirmed cancellation must not send a completed replacement notice');
globalThis.__serviceCalls=0;globalThis.__priceClient=client;
assert.equal((await GET(new Request('https://test.invalid/api/cron/billing-autopay'))).status,401);
assert.equal(globalThis.__serviceCalls,0);
client.db.rpcResults.claim_platform_autopay_price_changes=[];
assert.equal((await GET(new Request('https://test.invalid/api/cron/billing-autopay',{headers:{authorization:'Bearer test-cron'}}))).status,200);
// First setup must be reachable before its reusable provider plan exists.
const freshCatalogue=createFakeSupabase({organization_subscriptions:[],platform_billing_operations:[],owner_whatsapp_automation_settings:[],
  platform_packages:[{id:'new-cycle',name:'Pro',status:'active',is_purchasable:true,plan_id:null,price_minor:69900,currency:'INR',
    razorpay_plan_test_id:null,razorpay_plan_live_id:null,recurring_period:'monthly',recurring_interval:1,recurring_total_count:120}]});
const firstSetup=await getAutoPayView(freshCatalogue,'new-org','legacy');
assert.equal(firstSetup.choices.length,1);assert.equal(firstSetup.choices[0].id,'new-cycle');
// The six-month cycle is selectable before its plan exists, and stays labelled
// correctly on a saved mandate. Its reusable plan charges the full cycle total.
freshCatalogue.db.tables.platform_packages[0].recurring_interval=6;
freshCatalogue.db.tables.platform_packages[0].recurring_total_count=20;
freshCatalogue.db.tables.platform_packages[0].price_minor=359400;
let halfView=await getAutoPayView(freshCatalogue,'new-org','legacy');
assert.equal(halfView.choices[0].period,'6 months');assert.equal(halfView.choices[0].amountMinor,359400);
freshCatalogue.db.tables.organization_subscriptions.push({organization_id:'new-org',current_period_end:'2030-07-01T00:00:00Z'});
freshCatalogue.db.tables.platform_billing_operations.push({...op,organization_id:'new-org',package_id:'new-cycle',amount_minor:359400});
halfView=await getAutoPayView(freshCatalogue,'new-org','legacy');assert.equal(halfView.subscription.period,'6 months');
planVersion={...planVersion,version:'test_half',state:'reserved',provider_plan_id:undefined,interval:6,amount_minor:359400};
const halfPlan={id:'plan_half',period:'monthly',interval:6,item:{amount:359400,currency:'INR'}};
razorpayClient.createPlan=async(_,input)=>{creates++;assert.equal(input.period,'monthly');assert.equal(input.interval,6);assert.equal(input.item.amount,359400);return halfPlan;};
razorpayClient.fetchPlan=async(_,id)=>id==='plan_half'?halfPlan:correctPlan;
assert.equal(await ensureCurrentRenewalPlan(client,'pkg-a'),'plan_half');
const halfCreates=creates;assert.equal(await ensureCurrentRenewalPlan(client,'pkg-a'),'plan_half');assert.equal(creates,halfCreates);
console.log('AutoPay price API: confirmed cancellation, paid-access preservation, one reusable plan per price, unknown-result reconciliation, email dedupe and cron authentication passed.');
