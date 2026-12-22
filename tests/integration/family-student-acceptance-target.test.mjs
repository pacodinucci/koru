import assert from 'node:assert/strict';
import test from 'node:test';
import { MAINTENANCE_DB } from '../../scripts/family-student-acceptance.mjs';

test('isolated maintenance target changes only the database, preserving synthetic role and loopback port', () => {
  assert.equal(MAINTENANCE_DB, 'postgresql://family_student_test@127.0.0.1:55563/postgres');
  const target = new URL(MAINTENANCE_DB);
  assert.equal(target.username, 'family_student_test');
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.port, '55563');
  assert.equal(target.pathname, '/postgres');
});
