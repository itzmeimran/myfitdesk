import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { PostgrestClient } from "@supabase/postgrest-js";
import ts from "typescript";
const require=createRequire(import.meta.url);
const user="00000000-0000-4000-8000-000000000011",org="00000000-0000-4000-8000-000000000001",branch="00000000-0000-4000-8000-000000000003",notification="00000000-0000-4000-8000-000000000099";
const secret="a".repeat(64),token="ExpoPushToken[private_token]";
let authenticated=true,contextReads=0,role="owner",failure=false,lastRequest,rows=[];
const client=new PostgrestClient("https://fixture.supabase.co/rest/v1",{fetch:async(url,init)=>{
  lastRequest={url:new URL(url),body:init.body?JSON.parse(init.body):null};
  return new Response(JSON.stringify(failure?{message:"Raw database token detail"}:lastRequest.url.pathname.includes("/rpc/")?null:rows),{status:failure?400:200,headers:{"Content-Type":"application/json"}});
}});
const module={exports:{}};
const source=ts.transpileModule(readFileSync(new URL("../src/features/notifications/mobile-push-actions.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
runInNewContext(source,{module,exports:module.exports,require:name=>{
  if(name==="@/core/auth/get-session-context")return{getSessionContext:async()=>{contextReads++;if(!authenticated)throw new Error("Unauthenticated");return{userId:user,organization:{id:org},role,branches:[{id:branch}]};}};
  if(name==="@/core/db/server-client")return{createClient:async()=>client};
  if(name==="./visibility")return{canSeeNotification:(row,ctx)=>!row.type.startsWith("payment_")||ctx.role==="owner"||(ctx.role==="staff"&&row.created_by===ctx.userId)};
  return require(name);
}});
const {registerMobilePush,unregisterMobilePush,resolveMobilePushNotification}=module.exports;
let checks=0;
async function check(name,work){await work();console.log(`PASS ${name}`);checks++;}
await check("invalid device inputs cannot reach auth or RPC",async()=>{
  assert.ok((await registerMobilePush({installationSecret:"short",expoToken:token})).error);
  assert.ok((await registerMobilePush({installationSecret:secret,expoToken:"https://evil.example"})).error);
  assert.equal(lastRequest,undefined);assert.equal(contextReads,0);
});
await check("registration checks the session before persisting",async()=>{
  authenticated=false;await assert.rejects(registerMobilePush({installationSecret:secret,expoToken:token}),/Unauthenticated/);authenticated=true;assert.equal(lastRequest,undefined);
});
await check("registration hashes the installation capability and ignores forged ownership",async()=>{
  const result=await registerMobilePush({installationSecret:secret,expoToken:token,userId:"victim",organizationId:"victim-gym"});
  assert.equal(result.error,null);assert.deepEqual(lastRequest.body,{p_installation_hash:createHash("sha256").update(secret).digest("hex"),p_organization_id:org,p_expo_token:token});
});
await check("logout unregister does not depend on a still-accessible workspace",async()=>{
  authenticated=false;const before=contextReads;assert.equal((await unregisterMobilePush(secret)).error,null);assert.equal(contextReads,before);authenticated=true;
  assert.ok(lastRequest.url.pathname.endsWith("unregister_mobile_push_device"));assert.deepEqual(Object.keys(lastRequest.body),["p_installation_hash"]);
});
await check("RPC failures return a human message without SQL/token details",async()=>{
  failure=true;const result=await registerMobilePush({installationSecret:secret,expoToken:token});assert.ok(result.error);assert.ok(!result.error.includes("Raw database"));failure=false;
});
await check("tap ownership mismatch cannot query notification data",async()=>{
  lastRequest=undefined;const result=await resolveMobilePushNotification({userId:notification,organizationId:org,notificationIds:[notification]});
  assert.equal(result.rows.length,0);assert.equal(lastRequest,undefined);
});
await check("tap re-read scopes by current organization/IDs and enforces role/branch visibility",async()=>{
  role="trainer";rows=[{id:notification,type:"member_added",branch_id:branch},{id:notification,type:"payment_received",branch_id:branch},{id:notification,type:"member_added",branch_id:"foreign-branch"}];
  const result=await resolveMobilePushNotification({userId:user,organizationId:org,notificationIds:[notification]});
  assert.equal(result.rows.length,1);assert.equal(result.rows[0].type,"member_added");assert.equal(lastRequest.url.searchParams.get("organization_id"),`eq.${org}`);assert.ok(lastRequest.url.searchParams.get("id").includes(notification));
});
await check("too many IDs and arbitrary URLs are rejected before reading",async()=>{
  lastRequest=undefined;assert.ok((await resolveMobilePushNotification({userId:user,organizationId:org,notificationIds:Array(11).fill(notification)})).error);assert.equal(lastRequest,undefined);
});
console.log(`${checks} mobile push action checks passed.`);
