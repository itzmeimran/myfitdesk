/** Read-only production audit. Pass an explicit project reference and an env file. */
import { createClient } from '@supabase/supabase-js';
import { writeFileSync } from 'node:fs';
const project = process.argv[2];
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
if (!project || new URL(url).hostname !== `${project}.supabase.co`) throw new Error('Explicit project reference must match the configured Supabase URL.');
const db = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const timings = [];
async function read(table, columns, org) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const start = performance.now();
    let q = db.from(table).select(columns).order(table === 'whatsapp_credit_rates' ? 'category' : 'id').range(from, from + 999);
    if (org) q = q.eq('organization_id', org);
    const { data, error } = await q;
    timings.push({ table, ms: Math.round(performance.now() - start), rows: data?.length });
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}
const organizationName = process.argv[3] ?? 'The Oxygen Gym';
const { data: orgs, error } = await db.from('organizations').select('id,name,default_timezone').eq('name', organizationName);
if (error) throw new Error(error.message);
if (orgs.length !== 1) throw new Error('Expected exactly one matching organization.');
const org = orgs[0];
const [messages, ledger, payments, members, terms, branches, rates, balances] = await Promise.all([
  read('whatsapp_messages','id,direction,status,category,origin,template_key,credits_used,created_at,sent_at,delivered_at,read_at,failed_at,attempts,error_code',org.id),
  read('whatsapp_credit_transactions','id,delta,reason,message_id,refunded_transaction_id,balance_after,created_at',org.id),
  read('payments','id,member_id,subscription_id,amount_minor,status,method,paid_at,created_at,recorded_by,idempotency_key',org.id),
  read('members','id,first_name,last_name,member_code,status,deleted_at,branch_id,created_at',org.id),
  read('member_subscriptions','id,member_id,group_id,start_date,end_date,status,agreed_price_minor,plan_name_snapshot,deleted_at,created_at,branch_id',org.id),
  read('branches','id,name,timezone',org.id),
  read('whatsapp_credit_rates','category,credits_cost'),
  db.from('whatsapp_credit_balances').select('balance,purchased_total,used_total,updated_at').eq('organization_id',org.id).single().then(r=>{if(r.error)throw new Error(r.error.message);return r.data;})
]);
const outbound = messages.filter(m=>m.direction==='outbound');
const sum = (rows, key) => rows.reduce((n,r)=>n+(r[key]??0),0);
const grouped = (rows,key) => Object.fromEntries([...new Set(rows.map(r=>r[key]))].map(k=>[k,{rows:rows.filter(r=>r[key]===k).length,credits:sum(rows.filter(r=>r[key]===k),'credits_used')} ]));
const now = new Date();
const istOffset = 19800000;
const today = new Date(now.getTime()+istOffset).toISOString().slice(0,10);
const dayStart = new Date(Date.parse(`${today}T00:00:00Z`)-istOffset).toISOString();
const upcomingCutoff = new Date(Date.parse(`${today}T00:00:00Z`)+7*86400000).toISOString().slice(0,10);
const monthStart = new Date(Date.parse(`${today.slice(0,8)}01T00:00:00Z`)-istOffset).toISOString();
const month = outbound.filter(m=>m.created_at>=monthStart);
const ledgerTotals = Object.fromEntries([...new Set(ledger.map(r=>r.reason))].map(k=>[k,{rows:ledger.filter(r=>r.reason===k).length,delta:sum(ledger.filter(r=>r.reason===k),'delta')}]));
const nets = new Map();
for(const t of ledger)if(t.message_id)nets.set(t.message_id,(nets.get(t.message_id)??0)-t.delta);
const creditMismatches = outbound.filter(m=>(nets.get(m.id)??0)!==m.credits_used).map(m=>({id:m.id,status:m.status,origin:m.origin,rowCredits:m.credits_used,ledgerNet:nets.get(m.id)??0}));
const visibleTerms = terms.filter(t=>!t.deleted_at&&['active','frozen','expired'].includes(t.status)&&members.some(m=>m.id===t.member_id&&!m.deleted_at&&m.status==='active'));
const unpaid = visibleTerms.map(t=>({...t,paid:sum(payments.filter(p=>p.subscription_id===t.id&&p.status==='succeeded'),'amount_minor')})).filter(t=>t.agreed_price_minor>t.paid).map(t=>({member:members.find(m=>m.id===t.member_id)?.first_name,memberCode:members.find(m=>m.id===t.member_id)?.member_code,subscriptionId:t.id,createdAt:t.created_at,price:t.agreed_price_minor,paid:t.paid,due:t.agreed_price_minor-t.paid,memberPayments:payments.filter(p=>p.member_id===t.member_id).map(p=>({id:p.id,subscriptionId:p.subscription_id,status:p.status,amount:p.amount_minor,createdAt:p.created_at}))}));
const result = {
  auditedAt: now.toISOString(), project, organization: org, balances, rates,
  ledgerTotals, ledgerBalance: sum(ledger,'delta'),
  allTime: {
    outbound: outbound.length, accepted: outbound.filter(m=>m.sent_at).length,
    byStatus: grouped(outbound,'status'), byOrigin: grouped(outbound,'origin'),
    messageCredits: sum(outbound,'credits_used')
  },
  month: {
    start: monthStart, outbound: month.length, byStatus: grouped(month,'status'),
    byOrigin: grouped(month,'origin'), messageCredits: sum(month,'credits_used'),
    ledgerNet: -sum(ledger.filter(t=>t.created_at>=monthStart&&['consumption','refund'].includes(t.reason)),'delta')
  },
  creditMismatches,
  paymentAudit: {
    count: payments.length,
    invalid: payments.filter(p=>!p.amount_minor||p.amount_minor<0||!p.method||!p.member_id||(p.status==='succeeded'&&!p.paid_at)),
    unlinked: payments.filter(p=>!p.subscription_id).length, unpaid,
    recent: payments.filter(p=>p.created_at>=dayStart)
  },
  expiryCandidates: visibleTerms.filter(t=>t.end_date>=today&&t.end_date<=upcomingCutoff).map(t=>({
    ...t, member: members.find(m=>m.id===t.member_id)?.first_name,
    otherTerms: visibleTerms.filter(s=>s.member_id===t.member_id&&s.id!==t.id)
  })),
  timings
};
writeFileSync('.audit-current-system.local.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
