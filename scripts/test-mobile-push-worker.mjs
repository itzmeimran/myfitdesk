import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";
const require = createRequire(import.meta.url);
function load(path, imports = {}) {
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL(path,import.meta.url),"utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(code,{ module,exports:module.exports,require:name => name === "server-only" ? {} : imports[name] ?? require(name),Date,Map,Set,AbortSignal,fetch,console });
  return module.exports;
}
const grouping = load("../src/features/notifications/grouping.ts");
const { drainMobilePush, pushMessage } = load("../src/core/notifications/mobile-push-worker.ts", {"@/features/notifications/grouping":grouping});
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const now = Date.parse("2026-10-17T06:00:00Z");
const device = { installation_hash:"secret_hash",user_id:id(1),organization_id:id(2),expo_token:"ExpoPushToken[private_token]" };
function notification(n,type,entity_type,entity_id,title="Activity") {
  return { id:id(n),organization_id:device.organization_id,branch_id:id(3),created_by:id(4),created_at:new Date(now-60000+n).toISOString(),type,entity_type,entity_id,title,description:"PRIVATE NAME AND ₹9,000",readAt:null };
}
const rows = [notification(10,"member_added","member",id(20)),notification(11,"plan_changed","member_subscription",id(21),"Membership sold"),notification(12,"payment_received","payment",id(22))];
function fixture({ jobs = rows.map((notification,i) => ({id:id(100+i),notification,state:"pending",attempts:1})), current = true, result = {data:[{status:"ok",id:"ticket"}]}, error = false } = {}) {
  let claimed = false;
  const operations = [], requests = [];
  const client = {
    rpc: async name => name === "claim_mobile_push_jobs" ? {data:claimed ? null : (claimed=true,{device,lease:"claim",jobs}),error:null} : {data:current,error:null},
    from: table => {
      const operation = {table,filters:[]}; operations.push(operation);
      const builder = {
        update: value => {operation.update=value;return builder;}, delete: () => {operation.delete=true;return builder;},
        select: () => builder,eq: (...filter) => {operation.filters.push(filter);return builder;},in: (...filter) => {operation.filters.push(filter);return builder;},
        then: (resolve,reject) => Promise.resolve({error:null,data:table === "payments" ? [{id:id(22),subscription_id:id(21)}] : table === "member_subscriptions" ? [{id:id(21),member_id:id(20)}] : null}).then(resolve,reject),
      };return builder;
    },
  };
  const options = {now:() => now,fetch:async(url,init) => {requests.push({url,body:JSON.parse(init.body)});if(error)throw new Error("network private token");return new Response(JSON.stringify(result),{headers:{"Content-Type":"application/json"}});} };
  return {client,options,requests,operations};
}
let checks=0;
async function check(name,work){await work();console.log(`PASS ${name}`);checks++;}
await check("member + membership + payment become one generic alert using existing grouping",async()=>{
  const f=fixture(); const result=await drainMobilePush(f.client,f.options);
  assert.equal(f.requests.length,1);assert.equal(f.requests[0].body.length,1);
  assert.equal(f.requests[0].body[0].data.notificationIds.length,3);assert.equal(result.accepted,1);
  assert.ok(!JSON.stringify(f.requests).includes("PRIVATE NAME"));
  const saved=f.operations.find(o=>o.update?.ticket_id==="ticket");
  assert.equal(saved.filters.find(p=>p[0]==="id")[1].length,3);
});
await check("a changed claim cannot send even a generic alert",async()=>{
  const f=fixture({current:false});await drainMobilePush(f.client,f.options);
  assert.equal(f.requests.length,0);assert.ok(f.operations.some(o=>o.update?.state==="skipped"));
});
await check("invalid tokens are removed only from the currently leased install",async()=>{
  const f=fixture({result:{data:[{status:"error",details:{error:"DeviceNotRegistered"}}]}});await drainMobilePush(f.client,f.options);
  const deleted=f.operations.find(o=>o.delete);assert.ok(deleted);
  assert.ok(deleted.filters.some(([key,value])=>key==="lease"&&value==="claim"));
  assert.ok(deleted.filters.some(([key,value])=>key==="expo_token"&&value===device.expo_token));
});
await check("transport failure retries with bounded backoff and no raw error content",async()=>{
  const f=fixture({error:true});await drainMobilePush(f.client,f.options);
  const saved=f.operations.find(o=>o.update?.last_error==="delivery_unavailable");
  assert.equal(saved.update.state,"pending");assert.ok(Date.parse(saved.update.available_at)>now);
  const last=fixture({error:true,jobs:[{id:id(100),notification:rows[0],state:"pending",attempts:5}]});
  await drainMobilePush(last.client,last.options);assert.ok(last.operations.some(o=>o.update?.state==="failed"));
});
await check("receipt waiting and receipt network failures never resend accepted pushes",async()=>{
  for(const error of [false,true]){
    const f=fixture({error,jobs:[{id:id(100),notification:rows[0],state:"ticket",attempts:1,ticket_id:"ticket",ticket_at:new Date(now-900000).toISOString()}],result:{data:{}}});
    await drainMobilePush(f.client,f.options);
    assert.equal(f.requests.length,1);assert.ok(f.requests[0].url.endsWith("getReceipts"));
    assert.ok(!f.operations.some(o=>o.update?.state==="pending"));
  }
});
await check("successful receipts complete the durable jobs",async()=>{
  const f=fixture({jobs:[{id:id(100),notification:rows[0],state:"ticket",attempts:1,ticket_id:"ticket",ticket_at:new Date(now-900000).toISOString()}],result:{data:{ticket:{status:"ok"}}}});
  const summary=await drainMobilePush(f.client,f.options);assert.equal(summary.receipts,1);assert.ok(f.operations.some(o=>o.update?.state==="done"));
});
await check("payload carries only account/workspace/notification IDs; no navigation URL or private description",()=>{
  const payload=pushMessage(device,rows);assert.equal(payload.channelId,"gym-activity");
  assert.equal(payload.ttl,3600);assert.ok(!JSON.stringify(payload).includes("PRIVATE NAME"));
  assert.deepEqual(Object.keys(payload.data).sort(),["kind","notificationIds","organizationId","userId","version"].sort());
});
console.log(`${checks} mobile push worker checks passed.`);
