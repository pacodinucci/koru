import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

// Transpile in memory only: no generated files, environment, live Prisma or DB.
const require = createRequire(import.meta.url);
const cache = new Map();
function load(path) {
  path = resolve(path);
  if (cache.has(path)) return cache.get(path);
  const mod = { exports: {} };
  cache.set(path, mod.exports);
  const output = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const execute = vm.runInThisContext(`(function(module, exports, require) {\n${output}\n})`, { filename: path });
  execute(mod, mod.exports, (id) => {
    if (id.startsWith('.')) return load(resolve(dirname(path), id.endsWith('.ts') ? id : `${id}.ts`));
    if (id === 'node:assert/strict' || id === 'node:test') return require(id);
    throw new Error(`Unexpected runtime dependency: ${id}`);
  });
  return mod.exports;
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const actor = (role = 'ADMIN', permissionKeys = ['students.view']) => ({ id: 'teacher', name: 'Viewer', role, familyId: null, permissionKeys });
const groups = [
  { id: 'a', name: 'Helechos', ageRange: '4–6', isActive: true, teacherResponsibilities: [{ teacher: { userId: 'teacher', isActive: true } }] },
  { id: 'b', name: 'Helechos', ageRange: '6–8', isActive: true, teacherResponsibilities: [{ teacher: { userId: 'other', isActive: true } }] },
  { id: 'c', name: 'Inactivo', ageRange: '8–10', isActive: false, teacherResponsibilities: [{ teacher: { userId: 'teacher', isActive: true } }] },
  { id: 'd', name: 'Sin docente activo', ageRange: '8–10', isActive: true, teacherResponsibilities: [{ teacher: { userId: 'teacher', isActive: false } }] },
];
const students = [
  ['s2', 'Ana', 'Zeta', 'a', 'ACTIVE'], ['s1', 'Ana', 'Zeta', 'a', 'ACTIVE'],
  ['s3', 'Ana', 'Alfa', 'b', 'ACTIVE'], ['s4', 'Ana', 'Beta', 'a', 'INACTIVE'],
  ['s5', 'Ana', 'Gamma', 'c', 'ACTIVE'], ['s6', 'Ana', 'Delta', 'd', 'ACTIVE'],
  ['s7', 'Juan', 'Nadie', 'a', 'ACTIVE'],
].map(([id, firstName, lastName, groupId, status]) => ({ id, firstName, lastName, groupId, status, familyId: 'family', group: groups.find(g => g.id === groupId), medicalProfile: { secret: 'never' }, notes: 'private', guardians: [{ email: 'private' }] }));
function matches(row, where) {
  if (!where) return true;
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND') return value.every(w => matches(row, w));
    if (key === 'OR') return value.some(w => matches(row, w));
    if (value && typeof value === 'object') {
      if ('contains' in value) return row[key].toLowerCase().includes(value.contains.toLowerCase());
      if ('in' in value) return value.in.includes(row[key]);
      if ('some' in value) return row[key].some(r => matches(r, value.some));
      if ('is' in value) return matches(row[key], value.is);
      return matches(row[key], value);
    }
    return row[key] === value;
  });
}
const studentSelect = { id: true, firstName: true, lastName: true, status: true, group: { select: { id: true, name: true } } };
const groupSelect = { id: true, name: true, ageRange: true };
function project(row, select) {
  return Object.fromEntries(Object.entries(select).map(([key, value]) => [key, value === true ? row[key] : project(row[key], value.select)]));
}
function harness() {
  const stored = structuredClone({ students, groups });
  const before = JSON.stringify(stored);
  const counters = { reads: 0, writes: 0 };
  const calls = [];
  const delegate = (rows, allowedSelect) => new Proxy({}, { get(_target, method) {
    if (!['findMany', 'findFirst', 'count'].includes(method)) return () => { counters.writes++; throw new Error(`Forbidden operation ${String(method)}`); };
    return async (args) => {
      counters.reads++;
      calls.push({ method, args: plain(args) });
      if (method !== 'count') {
        assert.equal(args.include, undefined);
        const expected = { ...allowedSelect, ...(args.select.familyId ? { familyId: true } : {}) };
        assert.deepEqual(plain(args.select), expected);
      }
      let found = rows.filter(row => matches(row, args.where));
      if (method === 'count') return found.length;
      if (method === 'findMany') {
        assert.ok(args.take >= 1 && args.take <= 10);
        found.sort((a, b) => { for (const order of args.orderBy) { const key = Object.keys(order)[0]; const result = a[key].localeCompare(b[key]); if (result) return result; } return 0; });
        found = found.slice(args.skip, args.skip + args.take);
        return found.map(row => project(row, args.select));
      }
      return found[0] ? project(found[0], args.select) : null;
    };
  } });
  const prisma = new Proxy({ student: delegate(stored.students, studentSelect), studentGroup: delegate(stored.groups, groupSelect) }, { get(target, key) {
    if (key in target) return target[key];
    return () => { counters.writes++; throw new Error(`Forbidden delegate ${String(key)}`); };
  } });
  const { createPeopleHandlers } = load('src/modules/agent/read-tools/people.ts');
  return { handlers: createPeopleHandlers(prisma), calls, counters, unchanged() { assert.equal(JSON.stringify(stored), before); assert.equal(counters.writes, 0); } };
}

test('three closed handlers deny before any business access; invalid input never mutates', async () => {
  const h = harness();
  assert.deepEqual(Object.keys(h.handlers).sort(), ['get_student_overview', 'list_groups', 'search_students']);
  for (const [name, args] of [['search_students', { query: 'Ana' }], ['get_student_overview', { student_id: 's1' }], ['list_groups', {}]]) {
    await assert.rejects(h.handlers[name](args, actor('SUPERADMIN', [])), { status: 403, message: 'Acceso denegado' });
    await assert.rejects(h.handlers[name]({ ...args, actor: 'admin' }, actor()), { status: 400, message: 'Solicitud inválida' });
  }
  for (const args of [{ query: '' }, { query: 'Ana', page_size: 11 }, { query: 'Ana', group_id: null }, { query: 'Ana', page: 0 }, { query: 'Ana', page: 1001 }]) {
    await assert.rejects(h.handlers.search_students(args, actor()), { status: 400, message: 'Solicitud inválida' });
  }
  assert.equal(h.counters.reads, 0);
  h.unchanged();
});

test('search ANDs names with optional group, returns ambiguity and exact filtered pagination deterministically', async () => {
  const h = harness();
  const result = plain(await h.handlers.search_students({ query: ' ana ', group_id: 'a', page_size: 1, page: 2 }, actor()));
  assert.deepEqual(result, { status: 'ok', data: [{ id: 's1', first_name: 'Ana', last_name: 'Zeta', status: 'ACTIVE', group: { id: 'a', name: 'Helechos' } }], pagination: { page: 2, page_size: 1, total: 3, has_more: true } });
  const many = plain(await h.handlers.search_students({ query: 'Ana', group_id: 'a' }, actor()));
  assert.equal(many.data.length, 3); // Never resolve an ambiguous name to first match.
  assert.deepEqual(many.data.map(row => row.id), ['s4', 's1', 's2']);
  const find = h.calls.find(call => call.method === 'findMany');
  assert.deepEqual(find.args.orderBy, [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }]);
  assert.deepEqual(find.args.where, h.calls.find(call => call.method === 'count').args.where);
  assert.deepEqual(plain(await h.handlers.search_students({ query: 'missing' }, actor())), { status: 'no_matches', data: [], pagination: { page: 1, page_size: 10, total: 0, has_more: false } });
  h.unchanged();
});

test('group-only student listing preserves scope, pagination and rejects unfiltered input', async () => {
  const h = harness();
  for (const args of [{}, { page: 1 }, { query: null, group_id: 'a' }, { query: ' ', group_id: 'a' }, { group_id: null }, { group_id: '' }]) {
    await assert.rejects(h.handlers.search_students(args, actor()), { status: 400, message: 'Solicitud inválida' });
  }
  await assert.rejects(h.handlers.search_students({ group_id: 'a' }, actor('ADMIN', [])), { status: 403, message: 'Acceso denegado' });
  assert.equal(h.counters.reads, 0);
  h.unchanged();
  const all = plain(await h.handlers.search_students({ group_id: 'a', page_size: 2 }, actor()));
  assert.deepEqual(all.data.map(row => row.id), ['s4', 's7']);
  assert.deepEqual(all.pagination, { page: 1, page_size: 2, total: 4, has_more: true });
  assert.deepEqual(h.calls[0].args.where, h.calls[1].args.where);
  for (const role of ['TEACHER', 'ADMIN_TEACHER']) {
    const scoped = plain(await h.handlers.search_students({ group_id: 'a' }, actor(role)));
    assert.deepEqual(scoped.data.map(row => row.id), ['s7', 's1', 's2']);
    assert.deepEqual(scoped.pagination, { page: 1, page_size: 10, total: 3, has_more: false });
    const denied = plain(await h.handlers.search_students({ group_id: 'b' }, actor(role)));
    assert.deepEqual(denied, { status: 'no_matches', data: [], pagination: { page: 1, page_size: 10, total: 0, has_more: false } });
  }
  assert.deepEqual(plain(await h.handlers.search_students({ group_id: 'a' }, actor('PARENT'))), {
    status: 'no_matches', data: [], pagination: { page: 1, page_size: 10, total: 0, has_more: false },
  });
  h.unchanged();
});

test('teacher and admin-teacher scope excludes inactive students/groups/teachers and other responsibility', async () => {
  for (const role of ['TEACHER', 'ADMIN_TEACHER']) {
    const h = harness();
    const result = plain(await h.handlers.search_students({ query: 'Ana' }, actor(role)));
    assert.deepEqual(result.data.map(row => row.id), ['s1', 's2']);
    assert.deepEqual(result.pagination, { page: 1, page_size: 10, total: 2, has_more: false });
    assert.deepEqual(plain(await h.handlers.search_students({ query: 'Ana', group_id: 'b' }, actor(role))), { status: 'no_matches', data: [], pagination: { page: 1, page_size: 10, total: 0, has_more: false } });
    for (const student_id of ['s3', 's4', 's5', 's6', 'absent']) assert.deepEqual(plain(await h.handlers.get_student_overview({ student_id }, actor(role))), { status: 'not_found', data: null });
    h.unchanged();
  }
});

test('overview is minimal and allows only the family link, never contacts or sensitive records', async () => {
  const h = harness();
  for (const permissionKeys of [['students.view'], ['students.view', 'families.view']]) {
    assert.deepEqual(plain(await h.handlers.get_student_overview({ student_id: 's1' }, actor('ADMIN', permissionKeys))), { status: 'ok', data: { id: 's1', first_name: 'Ana', last_name: 'Zeta', status: 'ACTIVE', group: { id: 'a', name: 'Helechos' }, family_id: 'family' } });
  }
  assert.deepEqual(plain(await h.handlers.get_student_overview({ student_id: 'absent' }, actor())), { status: 'not_found', data: null });
  h.unchanged();
});

test('group list uses same active responsibility scope, bounded projection and scoped count', async () => {
  const h = harness();
  const result = plain(await h.handlers.list_groups({ query: ' hele ', page_size: 1, page: 2 }, actor()));
  assert.deepEqual(result, { status: 'ok', data: [{ id: 'b', name: 'Helechos', age_range: '6–8' }], pagination: { page: 2, page_size: 1, total: 2, has_more: false } });
  for (const role of ['TEACHER', 'ADMIN_TEACHER']) {
    assert.deepEqual(plain(await h.handlers.list_groups({}, actor(role))), { status: 'ok', data: [{ id: 'a', name: 'Helechos', age_range: '4–6' }], pagination: { page: 1, page_size: 10, total: 1, has_more: false } });
  }
  assert.deepEqual(plain(await h.handlers.list_groups({ query: 'missing' }, actor())), { status: 'no_matches', data: [], pagination: { page: 1, page_size: 10, total: 0, has_more: false } });
  const find = h.calls.find(call => call.method === 'findMany');
  assert.deepEqual(find.args.orderBy, [{ name: 'asc' }, { id: 'asc' }]);
  assert.deepEqual(find.args.where, h.calls.find(call => call.method === 'count').args.where);
  h.unchanged();
});

test('parent cannot inherit unscoped reads through accidental students.view grant', async () => {
  const h = harness();
  for (const [name, args] of [['search_students', { query: 'Ana' }], ['list_groups', {}]]) {
    assert.deepEqual(plain(await h.handlers[name](args, actor('PARENT'))), { status: 'no_matches', data: [], pagination: { page: 1, page_size: 10, total: 0, has_more: false } });
  }
  assert.deepEqual(plain(await h.handlers.get_student_overview({ student_id: 's1' }, actor('PARENT'))), { status: 'not_found', data: null });
  h.unchanged();
});

// Existing touched-policy regression, with its extensionless TS import resolved in memory.
load('tests/domain/student-read-scope.test.ts');
