import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { AgentService } from '../src/modules/agent/core.ts';
import { createReadGateway } from '../src/modules/agent/read-tools/gateway.ts';

// Exercise the actual TypeScript producer against the installed Python consumer.
const python = process.platform === 'win32'
  ? 'agent-python/.venv/Scripts/python.exe'
  : 'agent-python/.venv/bin/python';

test('saved platform configuration and public results satisfy Python wire models', { skip: !existsSync(python) && 'Install agent-python with uv sync first' }, async () => {
  const payloads = [];
  for (const model of ['gpt-4.1-mini', 'gpt-4.1']) {
    const service = new AgentService(async () => ({ id: 'admin', name: 'Admin', role: 'ADMIN' }), {
      async getSettings() { return { enabled: true, model, instructions: 'Respuesta en español', version: 1 }; },
      async approvedKnowledge() { return [{ id: 'rule', revision: 1, title: 'Horario', content: 'Consultar horarios publicados.' }]; },
      async searchPublicPosts() { return [{ id: 'post', title: 'Koru', slug: 'koru', excerpt: '<p>Contenido público</p>' }]; },
    });
    payloads.push({ bootstrap: await service.bootstrap(), result: await service.tools({ name: 'search_public_posts', arguments: { query: 'Koru', limit: 1 } }) });
  }
  const probe = spawnSync(python, ['-c', [
    'import json, sys',
    'from koru_agent.models import Bootstrap, SearchResult',
    'for item in json.load(sys.stdin):',
    '    parsed = Bootstrap.model_validate(item["bootstrap"])',
    '    result = SearchResult.model_validate(item["result"])',
    '    assert parsed.settings.enabled and result.items[0].excerpt == "Contenido público"',
    'print("wire contracts compatible")',
  ].join('\n')], {
    input: JSON.stringify(payloads), encoding: 'utf8', timeout: 15000,
    env: { ...process.env, PYTHONPATH: 'agent-python/src', PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' },
  });
  assert.ifError(probe.error);
  assert.equal(probe.status, 0, probe.stderr);
  assert.equal(probe.stdout.trim(), 'wire contracts compatible');
  assert.equal(probe.stderr, '');
});

test('all eleven normalized argument and business envelopes satisfy Python contracts', { skip: !existsSync(python) && 'Install agent-python with uv sync first' }, async () => {
  const cases = [
    ['search_students',{query:'Ana'},[{id:'s',first_name:'Ana',last_name:'Gómez',status:'ACTIVE',group:{id:'g',name:'Grupo'}}]],
    ['get_student_overview',{student_id:'s'},{id:'s',first_name:'Ana',last_name:'Gómez',family_id:'f'}],
    ['search_families',{query:'Gómez'},[{id:'f',name:'Gómez',status:'ACTIVE',kind:'FAMILY'}]],
    ['get_family_overview',{family_id:'f'},{id:'f',name:'Gómez',students:[],guardians:[]}],
    ['list_groups',{},[{id:'g',name:'Grupo',age_range:null}]],
    ['search_calendar_events',{start:'2026-12-01',end:'2026-12-31'},[{id:'event',title:'Encuentro',starts_at:'2026-12-16T12:00:00.000Z',ends_at:'2026-12-16T13:00:00.000Z',location:null,all_day:false,status:'PUBLISHED'}]],
    ['get_calendar_event',{event_id:'event'},{id:'event',title:'Encuentro',starts_at:'2026-12-16T12:00:00.000Z',ends_at:'2026-12-16T13:00:00.000Z',location:null,all_day:false,status:'PUBLISHED'}],
    ['get_family_account_summary',{family_id:'f'},{family_id:'f',balance:'25.30',currency:null,pending_charge_count:1,unallocated_credit_count:0,projected_charge_count:0}],
    ['list_family_account_entries',{family_id:'f'},[{id:'entry',type:'MONTHLY_CHARGE',amount:'25.30',currency:null,description:'Cuota',occurred_at:'2026-12-01T00:00:00.000Z'}]],
    ['list_family_payments',{family_id:'f'},[{id:'payment',amount:'5.00',currency:null,method:'CASH',status:'REGISTERED',paid_at:'2026-12-16T12:00:00.000Z'}]],
    ['get_domain_catalog',{catalog:'student_statuses'},{catalog:'student_statuses',values:['ACTIVE','INACTIVE','GRADUATED']}],
  ];
  const paged = new Set(['search_students','search_families','list_groups','search_calendar_events','list_family_account_entries','list_family_payments']);
  const payloads=[];
  const actor={id:'admin',name:'Admin',role:'ADMIN',familyId:null,permissionKeys:['students.view','families.view','calendar.view']};
  for(const [name,args,data] of cases){
    let normalized;
    const gateway=createReadGateway({[name]:async input=>{normalized=input;return {status:'ok',data,...(paged.has(name)?{pagination:{page:1,page_size:10,total:1,has_more:false}}:{})};}});
    payloads.push({name,args,normalized:undefined,result:await gateway.execute(actor,name,args)});
    payloads.at(-1).normalized=normalized;
  }
  const probe=spawnSync(python,['-c',[
    'import json,sys',
    'from koru_agent.read_tools import validate_arguments,BusinessResult,render_result',
    'for item in json.load(sys.stdin):',
    '    assert validate_arguments(item["name"], item["args"]) == item["normalized"]',
    '    result=BusinessResult.model_validate(item["result"])',
    '    assert result.source.system == "koru"',
    '    assert "Fuente: koru" in render_result(result)',
    'print("eleven wire contracts compatible")',
  ].join('\n')],{input:JSON.stringify(payloads),encoding:'utf8',timeout:15000,env:{...process.env,PYTHONPATH:'agent-python/src',PYTHONDONTWRITEBYTECODE:'1',PYTHONUTF8:'1'}});
  assert.ifError(probe.error);assert.equal(probe.status,0,probe.stderr);assert.equal(probe.stdout.trim(),'eleven wire contracts compatible');assert.equal(probe.stderr,'');
});
