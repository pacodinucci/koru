import test from 'node:test';
import assert from 'node:assert/strict';
import { validateReadArguments, hasReadPermission, READ_TOOL_NAMES } from '../src/modules/agent/read-tools/contracts.ts';

test('eleven named closed read capabilities normalize only approved arguments', () => {
  assert.equal(READ_TOOL_NAMES.length, 11);
  assert.deepEqual(validateReadArguments('search_students', { query: ' Ana ' }), { query: 'Ana', page: 1, page_size: 10 });
  assert.deepEqual(validateReadArguments('get_family_account_summary', { family_id: 'f' }), { family_id: 'f' });
  for (const input of [{ query: 'a', actor: 'admin' }, { query: 'a', page: true }, { query: 'a', page_size: 11 }, { query: ' ' }, { query: 'x', page: 1001 }]) {
    assert.throws(() => validateReadArguments('search_students', input), { status: 400, message: 'Solicitud inválida' });
  }
  assert.throws(() => validateReadArguments('execute_sql', {}), { status: 400 });
  assert.throws(() => validateReadArguments('get_student_overview', { student_id: 's', medical: true }), { status: 400 });
});

test('calendar uses valid explicit exclusive bounded dates, never model time assumptions', () => {
  assert.deepEqual(validateReadArguments('search_calendar_events', { start: '2026-01-01', end: '2026-02-01' }), { start: '2026-01-01', end: '2026-02-01', page: 1, page_size: 10 });
  for (const [start, end] of [['2026-02-30','2026-03-02'],['2026-01-02','2026-01-01'],['2026-01-01','2027-01-01'],['tomorrow','2026-02-01']]) assert.throws(() => validateReadArguments('search_calendar_events', {start,end}), {status:400});
});

test('module read permissions cannot be replaced by admin identity or mutation-only grant', () => {
  const actor = {id:'a',name:'A',role:'ADMIN',familyId:null,permissionKeys:[]};
  assert.throws(() => hasReadPermission(actor,'families.view'), {status:403});
  assert.throws(() => hasReadPermission({...actor,permissionKeys:['families.payments']},'families.view'), {status:403});
  assert.doesNotThrow(() => hasReadPermission({...actor,permissionKeys:['families.view']},'families.view'));
  assert.throws(() => validateReadArguments('get_domain_catalog', {catalog:'database_tables'}), {status:400});
});
