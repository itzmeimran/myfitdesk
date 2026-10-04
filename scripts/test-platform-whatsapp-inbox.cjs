/* eslint-disable @typescript-eslint/no-require-imports -- Executes real TS handlers with isolated fixtures. */
const test=require('node:test');const assert=require('node:assert/strict');const crypto=require('node:crypto');
const fs=require('node:fs');const path=require('node:path');const Module=require('node:module');const ts=require('typescript');
const root=path.resolve(__dirname,'..');
function load(file,mocks) {
 const filename=path.join(root,file);const testModule=new Module(filename);testModule.filename=filename;testModule.paths=Module._nodeModulePaths(path.dirname(filename));const original=testModule.require.bind(testModule);
 testModule.require=name=>{if(name in mocks)return mocks[name];if(name.startsWith('@/')||name.startsWith('.')){const target=name.startsWith('@/')?path.join(root,'src',name.slice(2)):path.resolve(path.dirname(filename),name);const found=[target,target+'.ts'].find(p=>fs.existsSync(p)&&fs.statSync(p).isFile());if(found)return load(path.relative(root,found),mocks);}return original(name);};
 testModule._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,filename);return testModule.exports;
}
const value=(phone,messages=[],statuses=[])=>({metadata:{phone_number_id:phone},contacts:[{wa_id:'919876543210',profile:{name:'Lead name'}}],messages,statuses});
const inbound=(id='in-1')=>({id,from:'919876543210',timestamp:String(Math.floor(Date.now()/1000)),type:'text',text:{body:'Platform lead reply'}});
const payload=(...values)=>({entry:[{changes:values.map(value=>({value}))}]});
class FakeDb {
 constructor({matched=false,missing=false,failure=false,gym=false,own=false}={}){this.calls=[];this.writes=[];Object.assign(this,{matched,missing,failure,gym,own});}
 async rpc(name,args){this.calls.push({name,args});return {data:name==='platform_wa_record_status'?this.matched:{stored:true},error:this.missing?{code:'PGRST202'}:this.failure?{code:'XX000'}:null};}
 from(table){const db={ writes:this.writes, own:this.own, gym:this.gym };let query={table,op:'select'};const chain={select(){return chain;},eq(){return chain;},in(){return chain;},update(data){query={table,op:'update',data};db.writes.push(query);return chain;},insert(data){query={table,op:'insert',data};db.writes.push(query);return chain;},upsert(data){query={table,op:'upsert',data};db.writes.push(query);return chain;},then(resolve,reject){const data=query.op==='select'?(table==='whatsapp_integrations'?(db.own?[{organization_id:'org-own',phone_number_id:'own'}]:[]):db.gym?[{id:'gym-row',organization_id:'org-gym',meta_message_id:'gym-status'}]:[]):query.op==='update'?[{id:'gym-row'}]:null;return Promise.resolve({data,error:null}).then(resolve,reject);}};return chain;}
}
function route(db){let opened=0;class NextResponse extends Response{static json(v){return new NextResponse(JSON.stringify(v),{headers:{'content-type':'application/json'}});}}
 const routes=load('src/app/api/webhooks/whatsapp/route.ts',{'server-only':{},'@/core/perf/api-monitor':{withApiMonitoring:fn=>fn},'next/server':{NextResponse},'@/core/db/service-client':{createServiceClient:()=>{opened++;return db;}},'@/core/config/server':{serverEnv:{META_APP_SECRET:'fixture-secret',META_VERIFY_TOKEN:'verify-fixture',WHATSAPP_MANAGED_PHONE_NUMBER_ID:'managed'}}});return {...routes,opened:()=>opened};}
const request=(data,signature)=>{const body=JSON.stringify(data);return new Request('https://fixture.test/api/webhooks/whatsapp',{method:'POST',body,headers:{'x-hub-signature-256':signature??'sha256='+crypto.createHmac('sha256','fixture-secret').update(body).digest('hex')}});};
test('bad or missing signatures do no DB work; handshake compares the verification token',async()=>{
 const db=new FakeDb();const r=route(db);assert.equal((await r.POST(request(payload(value('managed',[inbound()])),'sha256=bad'))).status,401);assert.equal(r.opened(),0);assert.equal(db.calls.length,0);
 assert.equal((await r.GET(new Request('https://fixture.test/?hub.mode=subscribe&hub.verify_token=verify-fixture&hub.challenge=123'))).status,200);
 assert.equal((await r.GET(new Request('https://fixture.test/?hub.mode=subscribe&hub.verify_token=invalid-token&hub.challenge=123'))).status,403);
});
test('managed inbound retains text/profile and media placeholders; own WABA stays in the tenant path',async()=>{
 const db=new FakeDb({own:true});const r=route(db);const media={...inbound('image-1'),type:'image',image:{id:'private-media-id'}};
 const response=await r.POST(request(payload(value('managed',[inbound(),media]),value('own',[{...inbound('own-1'),text:{body:'Gym private content'}}]))));assert.equal(response.status,200);
 assert.equal(db.calls.length,2);assert.equal(db.calls[0].args.p_body,'Platform lead reply');assert.equal(db.calls[0].args.p_profile,'Lead name');assert.equal(db.calls[1].args.p_body,'[image — preview unavailable]');
 const tenant=db.writes.find(w=>w.op==='insert');assert.equal(tenant.data.organization_id,'org-own');assert.equal(tenant.data.meta_message_id,'own-1');assert.ok(!('body' in tenant.data));assert.ok(!JSON.stringify(db.calls).includes('Gym private content'));
});
test('inbox status and opaque callback recovery skip tenant status/billing writes',async()=>{
 const db=new FakeDb({matched:true});const r=route(db);const event={id:'platform-status',status:'read',timestamp:'1791100000',biz_opaque_callback_data:'wa-inbox:00000000-0000-4000-8000-000000000001'};
 assert.equal((await r.POST(request(payload(value('managed',[],[event]))))).status,200);assert.equal(db.calls[0].args.p_callback,event.biz_opaque_callback_data);assert.equal(db.calls[0].args.p_at,new Date(1791100000000).toISOString());assert.equal(db.writes.length,0);
});
test('gym managed delivery statuses keep their original update and health stamping',async()=>{
 const db=new FakeDb({gym:true});const r=route(db);assert.equal((await r.POST(request(payload(value('managed',[],[{id:'gym-status',status:'delivered',timestamp:'1791100000'}]))))).status,200);
 assert.ok(db.writes.some(w=>w.table==='whatsapp_messages'&&w.op==='update'&&w.data.status==='delivered'));assert.ok(db.writes.some(w=>w.table==='whatsapp_integrations'&&w.op==='upsert'));
});
test('missing inbox migration preserves gym behavior during additive rollout',async()=>{
 const db=new FakeDb({gym:true,missing:true});const r=route(db);assert.equal((await r.POST(request(payload(value('managed',[inbound()],[{id:'gym-status',status:'sent',timestamp:'1791100000'}]))))).status,200);assert.ok(db.writes.some(w=>w.op==='update'&&w.data.status==='sent'));
});
test('durable inbox failures return retryable HTTP status without logging content',async()=>{
 const db=new FakeDb({failure:true});const r=route(db);const logs=[];const original=console.error;console.error=(...args)=>logs.push(args);
 try{assert.equal((await r.POST(request(payload(value('managed',[inbound()]))))).status,503);assert.ok(!JSON.stringify(logs).includes('Platform lead reply'));assert.ok(!JSON.stringify(logs).includes('919876543210'));}finally{console.error=original;}
});
