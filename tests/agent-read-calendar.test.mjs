import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const actor = { id: 'viewer', name: 'Viewer', role: 'ADMIN', familyId: null, permissionKeys: ['calendar.view'] };
const range = { start: '2026-01-01', end: '2026-02-01' };
const fields = ['id', 'title', 'startsAt', 'endsAt', 'location', 'allDay', 'status'];
function event(id, extra = {}) {
  return { id, title: `Event ${id}`, startsAt: new Date('2026-01-10T12:00:00Z'), endsAt: new Date('2026-01-10T13:00:00Z'), location: 'School', allDay: false, status: 'PUBLISHED', accessScope: 'LEGACY', audienceType: 'ALL', audiences: [], audienceAreas: [], description: 'not requested', createdBy: { email: 'private' }, attendances: [{ name: 'private' }], privateNotes: 'secret', ...extra };
}
function matches(row, where) {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND') return value.every(clause => matches(row, clause));
    if (key === 'OR') return value.some(clause => matches(row, clause));
    if (value && typeof value === 'object') {
      if ('some' in value) return (row[key] ?? []).some(item => matches(item, value.some));
      if ('in' in value) return value.in.includes(row[key]);
      if ('lt' in value) return row[key] < value.lt;
      if ('gte' in value) return row[key] >= value.gte;
    }
    return row[key] === value;
  });
}
function fixture(rows = [event('one')], grants = [{ userId: 'viewer', areaId: 'school' }]) {
  const before = JSON.stringify(rows);
  const calls = [];
  let mutations = 0;
  const readonly = methods => new Proxy(methods, { get(target, key) {
    if (key in target) return target[key];
    return () => { mutations++; throw new Error(`Forbidden operation: ${String(key)}`); };
  } });
  const select = (row, projection) => {
    assert.deepEqual(Object.keys(projection).sort(), [...fields].sort());
    assert.ok(Object.values(projection).every(value => value === true));
    return Object.fromEntries(fields.map(key => [key, row[key]]));
  };
  const prisma = readonly({
    calendarAreaGrant: readonly({ findMany: async args => {
      calls.push(['grants', args]);
      assert.deepEqual(JSON.parse(JSON.stringify(args)), { where: { userId: 'viewer' }, select: { areaId: true } });
      return grants.filter(grant => grant.userId === args.where.userId).map(({ areaId }) => ({ areaId }));
    } }),
    calendarEvent: readonly({
      findMany: async args => {
        calls.push(['many', args]);
        assert.ok(args.take >= 1 && args.take <= 10);
        assert.deepEqual(JSON.parse(JSON.stringify(args.orderBy)), [{ startsAt: 'asc' }, { id: 'asc' }]);
        return rows.filter(row => matches(row, args.where)).sort((a,b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id)).slice(args.skip, args.skip + args.take).map(row => select(row, args.select));
      },
      count: async args => { calls.push(['count', args]); return rows.filter(row => matches(row, args.where)).length; },
      findFirst: async args => { calls.push(['first', args]); const row = rows.find(row => matches(row, args.where)); return row ? select(row, args.select) : null; },
    }),
  });
  const cache = new Map();
  function load(path) {
    if (cache.has(path)) return cache.get(path).exports;
    const module = { exports: {} }; cache.set(path, module);
    const source = readFileSync(new URL(`../src/${path}.ts`, import.meta.url), 'utf8');
    const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInNewContext(output, { module, exports: module.exports, Date, Object, Error, require(id) {
      if (id === 'server-only') return {};
      if (id === '@/lib/prisma') return { prisma };
      if (id === '@prisma/client') {
        const values = ['ADMIN','ADMIN_OPERATOR','ADMIN_TEACHER','SUPERADMIN','TEACHER','PSYCHOPEDAGOGY_TEACHER','PARENT','ALL','TEACHERS','PARENTS','PRIVATE'];
        const enums = Object.fromEntries(values.map(v => [v,v]));
        return { UserRole: enums, CalendarAudienceType: enums };
      }
      if (id.startsWith('@/')) return load(id.slice(2).replace(/\.ts$/, ''));
      if (id === './contracts.ts') return load('modules/agent/read-tools/contracts');
      if (id === '../../calendar/server/calendar-access.ts') return load('modules/calendar/server/calendar-access');
      throw new Error(`Unexpected dependency ${id}`);
    } });
    return module.exports;
  }
  const handlers = load('modules/agent/read-tools/calendar').createCalendarHandlers(prisma);
  return { handlers, calls, unchanged() { assert.equal(mutations, 0); assert.equal(JSON.stringify(rows), before); } };
}
const plain = value => JSON.parse(JSON.stringify(value));

test('search projects safe DTOs, serializes UTC dates, shares count scope and caps deterministic pages', async () => {
  const f = fixture(Array.from({length: 12}, (_, i) => event(String(i).padStart(2, '0'))));
  const result = plain(await f.handlers.search_calendar_events(range, actor));
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.pagination, { page: 1, page_size: 10, total: 12, has_more: true });
  assert.deepEqual(result.data[0], { id: '00', title: 'Event 00', starts_at: '2026-01-10T12:00:00.000Z', ends_at: '2026-01-10T13:00:00.000Z', location: 'School', all_day: false, status: 'PUBLISHED' });
  assert.equal(result.data.length, 10);
  assert.deepEqual(plain(f.calls.find(([k]) => k === 'many')[1].where), plain(f.calls.find(([k]) => k === 'count')[1].where));
  assert.equal(f.calls.length, 3);
  const second = plain(await f.handlers.search_calendar_events({ ...range, page: 2 }, actor));
  assert.deepEqual(second.data.map(row => row.id), ['10','11']);
  assert.equal(second.pagination.has_more, false);
  assert.equal(JSON.stringify(result).includes('private'), false);
  assert.equal('source' in result, false);
  f.unchanged();
});

test('actual policy restricts area/person/audience/status without admin bypass; overlap is end-exclusive', async () => {
  const f = fixture([
    event('legacy'), event('area', { accessScope: 'AREAS', audienceAreas: [{areaId:'school'}] }),
    event('other-area', { accessScope:'AREAS', audienceAreas:[{areaId:'other'}] }),
    event('people', { accessScope:'PEOPLE', audiences:[{userId:'viewer'}] }),
    event('other-person', { accessScope:'PEOPLE', audiences:[{userId:'someone'}] }),
    event('internal', { accessScope:'INTERNAL' }), event('draft', { status:'DRAFT' }), event('canceled', { status:'CANCELED' }),
    event('private', { audienceType:'PRIVATE' }), event('recipient', { audienceType:'PRIVATE', audiences:[{userId:'viewer'}] }),
    event('exclusive', { startsAt:new Date('2026-02-01T00:00:00Z'), endsAt:new Date('2026-02-02T00:00:00Z') }),
    event('overlap', { startsAt:new Date('2025-12-30T00:00:00Z'), endsAt:new Date('2026-01-01T00:00:00Z') }),
    event('before', { endsAt:new Date('2025-12-31T23:59:59Z') }),
  ]);
  const result = plain(await f.handlers.search_calendar_events(range, actor));
  assert.deepEqual(result.data.map(row => row.id), ['overlap','area','internal','legacy','people','recipient']);
  assert.equal(result.pagination.total, 6);
  for (const id of ['other-area','other-person','draft','canceled','private','missing']) {
    assert.deepEqual(plain(await f.handlers.get_calendar_event({event_id:id}, actor)), {status:'not_found',data:null});
  }
  const found = plain(await f.handlers.get_calendar_event({event_id:'people'}, actor));
  assert.equal(found.status, 'ok');
  assert.deepEqual(Object.keys(found.data).sort(), ['id','title','starts_at','ends_at','location','all_day','status'].sort());
  f.unchanged();
});

test('permission denial and closed invalid input touch no DB and change no stored data', async () => {
  const f = fixture();
  for (const name of ['search_calendar_events','get_calendar_event']) {
    await assert.rejects(f.handlers[name](name === 'search_calendar_events' ? range : {event_id:'one'}, {...actor,permissionKeys:['calendar.manage']}), {status:403,message:'Acceso denegado'});
  }
  for (const args of [
    { ...range, actor:'admin' }, {...range,page_size:11}, {...range,page:0}, {...range,start:null},
    {...range,start:'2026-02-30'}, {...range,end:'2026-01-01'}, {...range,end:'2026-04-05'},
    {...range,start:'2026-01-01T00:00:00Z'}, {...range,end:'2025-12-31'},
  ]) await assert.rejects(f.handlers.search_calendar_events(args, actor), {status:400,message:'Solicitud inválida'});
  for (const args of [{event_id:''},{event_id:'one',include:'attendances'},{event_id:null}]) await assert.rejects(f.handlers.get_calendar_event(args, actor), {status:400,message:'Solicitud inválida'});
  assert.equal(f.calls.length, 0);
  f.unchanged();
});

test('empty search is explicit; 93-day range and leap dates valid; nullable location retained', async () => {
  const f = fixture([event('one',{location:null,title:'t'.repeat(400)})]);
  const empty = plain(await f.handlers.search_calendar_events({start:'2024-02-29',end:'2024-06-01'},actor));
  assert.deepEqual(empty, {status:'no_matches',data:[],pagination:{page:1,page_size:10,total:0,has_more:false}});
  const found = plain(await f.handlers.get_calendar_event({event_id:'one'},actor));
  assert.equal(found.data.location,null);
  assert.equal(found.data.title,'t'.repeat(300));
  const longLocation = fixture([event('one',{location:'l'.repeat(600)})]);
  assert.equal((await longLocation.handlers.get_calendar_event({event_id:'one'},actor)).data.location,'l'.repeat(500));
  longLocation.unchanged();
  f.unchanged();
});

test('touched policy preserves parent legacy audiences but no institutional or grant inheritance', async () => {
  const f = fixture([event('all'),event('parents',{audienceType:'PARENTS'}),event('teachers',{audienceType:'TEACHERS'}),event('internal',{accessScope:'INTERNAL'}),event('area',{accessScope:'AREAS',audienceAreas:[{areaId:'school'}]})]);
  const result = plain(await f.handlers.search_calendar_events(range,{...actor,role:'PARENT'}));
  assert.deepEqual(result.data.map(row => row.id),['all','parents']);
  assert.equal(f.calls.filter(([key]) => key === 'grants').length,0);
  f.unchanged();
});
