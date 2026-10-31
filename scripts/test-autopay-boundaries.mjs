import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { registerHooks } from 'node:module';

Object.assign(process.env,{ NEXT_PUBLIC_SUPABASE_URL:'https://test.invalid', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'test',
 SUPABASE_SECRET_KEY:'test',RAZORPAY_KEY_ID:'rzp_test_unit',RAZORPAY_KEY_SECRET:'test-secret',RAZORPAY_WEBHOOK_SECRET:'test-webhook',RAZORPAY_BILLING_ENVIRONMENT:'test',PLATFORM_AUTOPAY_ENABLED:'true' });
// Fake external boundaries only. Actual SQL and RLS are tested in test-autopay-db.
const modules={
 '@/core/db/service-client':'export function createServiceClient(){ globalThis.__serviceCalls++; return globalThis.__service; }',
 '@/core/db/server-client':'export async function createClient(){return globalThis.__service;}',
 '@/core/auth/get-session-context':'export async function getSessionContext(){return globalThis.__ctx;}',
 '@/core/perf/api-monitor':'export function withApiMonitoring(fn){return fn;}',
 '@/core/rate-limit':'export async function checkRateLimit(){return true;}',
 '@/features/whatsapp/server/sender-resolution':'export function resolveManagedWhatsAppSender(){return {wabaId:"test-waba",accessToken:"test-token"};}',
 '@/features/whatsapp/server/graph-client':'export async function getWhatsAppTemplateMetadataAnyStatus(){throw new Error("The WhatsApp template platform_purchase_confirmation was not found on the configured managed WABA");}',
 '@/features/owner-notifications/app-links':'export function buildOwnerAppLink(){return "https://dev.myfitdesk.app/dashboard/billing";}',
 'next/server':`export class NextResponse extends Response { static json(value,init){return new NextResponse(JSON.stringify(value),{...init,headers:{'Content-Type':'application/json'}});} }
 export function after(fn){globalThis.__receipts.push(fn);}`,
};
registerHooks({ resolve(name,context,next){if(name in modules)return {url:'autopay-stub:'+name,shortCircuit:true};return next(name,context);},
 load(url,context,next){if(url.startsWith('autopay-stub:'))return {format:'module',source:modules[url.slice(13)],shortCircuit:true};return next(url,context);} });
globalThis.__serviceCalls=0;globalThis.__receipts=[];
const { POST }=await import('../src/app/api/webhooks/billing/razorpay/route.ts');
const actions=await import('../src/app/dashboard/billing/autopay-actions.ts');
const { razorpayClient }=await import('../src/features/payment-gateway/providers/razorpay.ts');
const org='10000000-0000-4000-8000-000000000001';
const cycle='10000000-0000-4000-8000-000000000002';
const opId='10000000-0000-4000-8000-000000000003';
const op={id:opId,organization_id:org,package_id:cycle,environment:'test',provider_plan_id:'plan_test',provider_subscription_id:'sub_test',state:'linked',start_at:'2030-01-01T00:00:00Z',amount_minor:59900,currency:'INR'};
const rpcCalls=[];const filters=[];let claimState='claimed';let processingFails=false;const updates=[];
globalThis.__service={rpc:async(name,args)=>{rpcCalls.push({name,args});
 if(name==='claim_platform_billing_event')return {data:{state:claimState,id:'event-test',token:'2030-01-01T00:00:00Z'},error:null};
 if(processingFails)throw Error('Injected processing failure');return {data:null,error:null};
},from(table){const query={select(){return query;},eq(key,value){filters.push({table,key,value});return query;},neq(){return query;},is(){return query;},order(){return query;},limit(){return query;},
 update(value){updates.push({table,value});return query;},
 async maybeSingle(){return {data:table==='platform_billing_operations'?op:table==='payment_provider_events'?{id:'event-test'}:null,error:null};},
 then(resolve,reject){return Promise.resolve({data:null,error:null}).then(resolve,reject);}};return query;}};
const remote={id:'sub_test',plan_id:'plan_test',status:'authenticated',start_at:1893456000,charge_at:1893456000,notes:{fitdesk_billing_operation_id:opId,fitdesk_organization_id:org,environment:'test'}};
razorpayClient.fetchSubscription=async()=>remote;
const raw=JSON.stringify({event:'subscription.authenticated',created_at:1893455000,payload:{subscription:{entity:remote}}});
const signed=(body=raw,sig=crypto.createHmac('sha256','test-webhook').update(body).digest('hex'))=>new Request('https://test.invalid/api/webhooks/billing/razorpay',{method:'POST',headers:{'x-razorpay-signature':sig},body});
assert.equal((await POST(signed(raw,'invalid'))).status,401);assert.equal(globalThis.__serviceCalls,0);
assert.equal((await POST(signed())).status,200);assert.ok(rpcCalls.some((r)=>r.name==='sync_platform_autopay'));assert.equal(globalThis.__receipts.length,0);
claimState='busy';assert.equal((await POST(signed())).status,503);
claimState='done';const prior=rpcCalls.length;assert.equal((await POST(signed())).status,200);assert.equal(rpcCalls.length,prior+1);
claimState='claimed';processingFails=true;assert.equal((await POST(signed())).status,503);
assert.ok(updates.some((u)=>u.value.processing_error==='Injected processing failure' && u.value.processing_started_at===null));
processingFails=false;
globalThis.__ctx={role:'staff',organization:{id:org},userId:org};
const priorServiceCalls=globalThis.__serviceCalls;
assert.match((await actions.createAutoPay(cycle)).error,/Only an owner/);
assert.match((await actions.cancelAutoPay(false)).error,/Only an owner/);
assert.match((await actions.setSaasWhatsAppReceipts(false)).error,/Only an owner/);
assert.equal(globalThis.__serviceCalls,priorServiceCalls);
globalThis.__ctx={role:'owner',organization:{id:org},userId:org};
const missingReceiptTemplate=await actions.setSaasWhatsAppReceipts(true);
assert.match(missingReceiptTemplate.error,/enable AutoPay without them/);
assert.doesNotMatch(missingReceiptTemplate.error,/platform_purchase_confirmation|WABA/);
assert.ok((await actions.createAutoPay('browser-amount-599')).error);
const sig=crypto.createHmac('sha256','test-secret').update('pay_test|sub_other').digest('hex');
assert.match((await actions.verifyAutoPayAuthorization({paymentId:'pay_test',subscriptionId:'sub_other',signature:sig})).error,/could not be verified/);
assert.ok(filters.some((f)=>f.table==='platform_billing_operations'&&f.key==='organization_id'&&f.value===org));
const {serverEnv}=await import('../src/core/config/server.ts');
serverEnv.PLATFORM_AUTOPAY_ENABLED=false;
const disabledServiceCalls=globalThis.__serviceCalls;
assert.match((await actions.createAutoPay(cycle)).error,/AutoPay is disabled/);
assert.match((await actions.cancelAutoPay(false)).error,/AutoPay is disabled/);
assert.match((await actions.refreshAutoPayStatus()).error,/AutoPay is disabled/);
const validSignature=crypto.createHmac('sha256','test-secret').update('pay_test|sub_test').digest('hex');
assert.match((await actions.verifyAutoPayAuthorization({paymentId:'pay_test',subscriptionId:'sub_test',signature:validSignature})).error,/AutoPay is disabled/);
assert.equal(globalThis.__serviceCalls,disabledServiceCalls,'disabled owner actions must not use the service client');
assert.equal((await POST(signed())).status,200,'existing signed charge/status events survive a rollout pause');
console.log('AutoPay HTTP/action boundaries: invalid HMAC, inbox busy/done/retry, authorization-only callback, staff denial and server-derived tenant scope passed.');
