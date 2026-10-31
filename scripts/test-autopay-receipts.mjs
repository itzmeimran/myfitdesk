import assert from 'node:assert/strict';
import { createFakeSupabase } from './lib/fake-supabase.mjs';
Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL:'https://test.invalid', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'test',
  SUPABASE_SECRET_KEY:'test', MYFITDESK_APP_BASE_URL:'https://dev.myfitdesk.app', WHATSAPP_MANAGED_WABA_ID:'waba-test',
  WHATSAPP_MANAGED_PHONE_NUMBER_ID:'phone-test', WHATSAPP_MANAGED_ACCESS_TOKEN:'token-test' });
const { enqueueSaasWhatsAppReceipt, enqueueWhatsAppCreditPurchaseConfirmation } = await import('../src/features/owner-notifications/saas-receipts.ts');
const { dispatchOwnerNotificationToMeta, OwnerNotificationSkipError } = await import('../src/features/owner-notifications/dispatch.ts');
const client = createFakeSupabase({
  organizations:[{id:'org-a',name:'Iron Yard',deletion_requested_at:null}],
  platform_payments:[{id:'payment-a',organization_id:'org-a',status:'succeeded',invoice_number:'MFD-1',amount_minor:59900,
    currency:'INR',period_end:'2030-02-01T00:00:00Z',platform_packages:{name:'Pro'}}],
  whatsapp_credit_purchases:[{id:'credits-a',organization_id:'org-a',status:'succeeded',invoice_number:'MFD-2',amount_minor:100000,
    currency:'INR',credits:5000,whatsapp_credit_packages:{name:'5,000 credit pack'}}],
  owner_whatsapp_automation_settings:[{organization_id:'org-a',saas_receipts_enabled:false}],
  staff_memberships:[{organization_id:'org-a',user_id:'owner-a',role:'owner',phone_e164:'+919876543210',first_name:'Asha',
    last_name:'Patel',access_status:'active',deletion_requested_at:null}],
  whatsapp_messages:[{id:'message-a',organization_id:'org-a'}],whatsapp_platform_status:[],
});
const jobs=[]; client.db.rpcResults.enqueue_owner_whatsapp_notifications=({p_jobs})=>{jobs.push(...p_jobs);return 1;};
await enqueueSaasWhatsAppReceipt(client,'payment-a'); assert.equal(jobs.length,0);
client.db.tables.owner_whatsapp_automation_settings[0].saas_receipts_enabled=true;
client.db.tables.platform_payments[0].status='created';
await enqueueSaasWhatsAppReceipt(client,'payment-a'); assert.equal(jobs.length,0);
client.db.tables.platform_payments[0].status='succeeded';
client.db.tables.platform_payments[0].pricing_review_required=true;
await enqueueSaasWhatsAppReceipt(client,'payment-a'); assert.equal(jobs.length,0);
client.db.tables.platform_payments[0].pricing_review_required=false;
await enqueueSaasWhatsAppReceipt(client,'payment-a'); await enqueueSaasWhatsAppReceipt(client,'payment-a');
assert.equal(jobs.length,2); assert.equal(jobs[0].idempotency_key,jobs[1].idempotency_key);
assert.equal(jobs[0].recipient_user_id,'owner-a'); assert.equal(jobs[0].organization_id,'org-a');
assert.equal(jobs[0].deep_link,'https://dev.myfitdesk.app/dashboard/billing');
assert.deepEqual(jobs[0].payload,{platformPaymentId:'payment-a'});
const row={id:'message-a',...jobs[0],payload:{...jobs[0].payload,amount:'FORGED',invoice_number:'FORGED'}};
let status='APPROVED',format='NAMED',sends=[];
globalThis.fetch=async(url,init={})=>{
  const href=String(url);
  if(href.includes('/message_templates?'))return Response.json({data:[{name:'platform_purchase_confirmation',status,category:'UTILITY',language:'en',parameter_format:format,
    components:[{type:'BODY',text:'{{owner_name}} {{gym_name}} {{purchase_item}} {{amount_paid}} {{order_id}}'}]}]});
  if(href.includes('/subscribed_apps'))return Response.json({success:true});
  if(href.includes('/messages')&&init.method==='POST'){sends.push(JSON.parse(init.body));return Response.json({messages:[{id:'wamid.test'}]});}
  throw Error('Unexpected Meta request');
};
status='PENDING';
await assert.rejects(dispatchOwnerNotificationToMeta(client,row),e=>e instanceof OwnerNotificationSkipError&&e.reason==='TEMPLATE_NOT_APPROVED');
assert.equal(sends.length,0); status='APPROVED';
client.db.tables.owner_whatsapp_automation_settings[0].saas_receipts_enabled=false;
await assert.rejects(dispatchOwnerNotificationToMeta(client,row),e=>e instanceof OwnerNotificationSkipError&&e.reason==='ACCOUNT_INELIGIBLE');
assert.equal(sends.length,0); client.db.tables.owner_whatsapp_automation_settings[0].saas_receipts_enabled=true;
await assert.rejects(dispatchOwnerNotificationToMeta(client,{...row,organization_id:'org-b'}),e=>e instanceof OwnerNotificationSkipError&&e.reason==='ACCOUNT_INELIGIBLE');
await dispatchOwnerNotificationToMeta(client,row);
const sent=sends.at(-1);assert.equal(sent.to,'+919876543210');
const parameters=sent.template.components.find(c=>c.type==='body').parameters;
assert.equal(parameters.length,5);assert.equal(parameters[2].text,'Pro subscription');
assert.equal(parameters[3].text,'599.00');assert.equal(parameters[4].text,'MFD-1');
assert.deepEqual(parameters.map(p=>p.parameter_name),['owner_name','gym_name','purchase_item','amount_paid','order_id']);
assert.ok(!JSON.stringify(sent).includes('FORGED'));assert.equal(sent.biz_opaque_callback_data,'message-a');
format='POSITIONAL';
await assert.rejects(dispatchOwnerNotificationToMeta(client,row),e=>e instanceof OwnerNotificationSkipError&&e.reason==='TEMPLATE_PARAMETER_MISMATCH');
format='NAMED';
await enqueueWhatsAppCreditPurchaseConfirmation(client,'credits-a');
const creditJob=jobs.at(-1);assert.deepEqual(creditJob.payload,{whatsappCreditPurchaseId:'credits-a'});
assert.equal(creditJob.deep_link,'https://dev.myfitdesk.app/dashboard/whatsapp#buy-credits');
await dispatchOwnerNotificationToMeta(client,{id:'message-a',...creditJob});
const creditParameters=sends.at(-1).template.components.find(c=>c.type==='body').parameters;
assert.equal(creditParameters[2].text,'5,000 credit pack');assert.equal(creditParameters[3].text,'1000.00');
assert.equal(creditParameters[4].text,'MFD-2');
assert.equal((client.db.tables.whatsapp_credit_transactions??[]).length,0);
console.log('Purchase confirmations: opt-in, genuine settlement, stable queue key, tenant scope, Meta approval, exact named parameters and no member-credit deduction passed.');
