import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = resolve('scripts/check-encoding.mjs');
function run(files) {
  const root = mkdtempSync(resolve('.tmp-encoding-'));
  try {
    for (const [name, value] of Object.entries(files)) {
      mkdirSync(resolve(root, name, '..'), { recursive: true });
      writeFileSync(join(root, name), value);
    }
    return spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', timeout: 10000 });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const damaged = String.fromCharCode(0xc3, 0xa1);
test('accepts valid Unicode escapes and excludes local worktrees and environments', () => {
  const result = run({ 'valid.ts': String.raw`const text = "gesti\u00f3n";`, '.worktrees/copy/bad.ts': damaged, '.venv/bad.py': damaged, '.tmp-agent-local/bad.ts': damaged });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'Encoding check passed.\n');
  assert.equal(result.stderr, '');
});
test('still rejects mojibake in every source file with exact diagnostic', () => {
  const result = run({ 'a.ts': damaged, 'b.ts': damaged });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '\nEncoding/mojibake check failed in:\n\n - a.ts\n - b.ts\n\nFix encoding/accents before commit.\n\n');
});
