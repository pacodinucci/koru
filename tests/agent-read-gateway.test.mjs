import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadGateway, createCatalogHandler } from '../src/modules/agent/read-tools/gateway.ts';
import { AgentService, createAgentHandlers } from '../src/modules/agent/core.ts';
const actor = {id:'a',name:'A',role:'ADMIN',familyId:null,permissionKeys:['students.view']};
const repo = {async getSettings(){return {enabled:true,model:'gpt-4.1-mini',instructions:'',version:1};},async approvedKnowledge(){return [];},async searchPublicPosts(){return [];}};

test('only permitted registered read tools are advertised and execute with trusted actor', async () => {
  let calls=0;
  const gateway=createReadGateway({search_students:async(args,who)=>{calls++;assert.equal(who.id,'a');assert.equal(args.page,1);return {status:'no_matches',data:[],pagination:{page:1,page_size:10,total:0,has_more:false}};}});
  assert.deepEqual(gateway.capabilities(actor),['search_public_posts','search_students']);
  assert.deepEqual(gateway.capabilities({...actor,permissionKeys:[]}),['search_public_posts']);
  await assert.rejects(()=>gateway.execute({...actor,permissionKeys:[]},'search_students',{query:'a'}),{status:403});
  await assert.rejects(()=>gateway.execute(actor,'search_students',{query:'a',actor:'other'}),{status:400});
  assert.equal(calls,0);
  const result=await gateway.execute(actor,'search_students',{query:'a'});
  assert.equal(result.status,'no_matches');assert.equal(result.source.system,'koru');assert.ok(Date.parse(result.source.queried_at));assert.equal(calls,1);
});

test('business gateway integrates without changing old bootstrap and public post response', async () => {
  const old=new AgentService(async()=>actor,repo);
  assert.equal('capabilities' in await old.bootstrap(),false);
  assert.deepEqual(await old.tools({name:'search_public_posts',arguments:{query:'x',limit:1}}),{status:'ok',items:[]});
  const gateway=createReadGateway({get_student_overview:async()=>({status:'not_found',data:null})});
  const service=new AgentService(async()=>actor,repo,gateway);
  assert.deepEqual((await service.bootstrap()).capabilities,['search_public_posts','get_student_overview']);
  const response=await createAgentHandlers(service).POST(new Request('https://koru.test/api/agent/tools',{method:'POST',headers:{origin:'https://koru.test','content-type':'application/json'},body:JSON.stringify({name:'get_student_overview',arguments:{student_id:'s'}})}));
  assert.equal(response.status,200);assert.equal((await response.json()).status,'not_found');
  const denied=new AgentService(async()=>({...actor,permissionKeys:[]}),repo,gateway);
  const failure=await createAgentHandlers(denied).POST(new Request('https://koru.test/api/agent/tools',{method:'POST',headers:{origin:'https://koru.test','content-type':'application/json'},body:'{"name":"get_student_overview","arguments":{"student_id":"s"}}'}));
  assert.equal(failure.status,403);assert.deepEqual(await failure.json(),{error:'Acceso denegado'});
});

test('disabled business tools make no domain call and invalid results do not escape', async()=>{
  let calls=0;
  const gateway=createReadGateway({get_student_overview:async()=>{calls++;return {status:'ok',data:{bad:NaN}};}});
  const service=new AgentService(async()=>actor,{...repo,async getSettings(){return {...await repo.getSettings(),enabled:false};}},gateway);
  await assert.rejects(()=>service.tools({name:'get_student_overview',arguments:{student_id:'s'}}),{status:403});assert.equal(calls,0);
  await assert.rejects(()=>gateway.execute(actor,'get_student_overview',{student_id:'s'}),{status:503});
});

test('catalog permission depends on module and source values are injected not invented', async()=>{
  const catalog=createCatalogHandler({student_statuses:['ACTIVE'],account_entry_types:['PAYMENT'],payment_methods:['CASH'],calendar_event_statuses:['PUBLISHED']});
  const gateway=createReadGateway({get_domain_catalog:catalog});
  assert.deepEqual((await gateway.execute(actor,'get_domain_catalog',{catalog:'student_statuses'})).data,{catalog:'student_statuses',values:['ACTIVE']});
  await assert.rejects(()=>gateway.execute(actor,'get_domain_catalog',{catalog:'payment_methods'}),{status:403});
});
