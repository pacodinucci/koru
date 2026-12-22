import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AgentService, AgentError, MODELS, DEFAULT_SETTINGS } from '../src/modules/agent/core.ts';

test('selector catalog saves and bootstraps GPT-6 Luna and preserves existing models', async () => {
  assert.deepEqual(MODELS, ['gpt-4.1-mini', 'gpt-4.1', 'gpt-6-luna']);
  const page = readFileSync('src/app/(dashboard)/dashboard/agent/page.tsx', 'utf8');
  assert.match(page, /MODELS\.map\(model => <option key={model}>{model}<\/option>\)/);
  let stored = { ...DEFAULT_SETTINGS };
  let writes = 0;
  const service = new AgentService(async () => ({ id: 'synthetic', name: 'Synthetic', role: 'ADMIN' }), {
    async getSettings() { return { ...stored }; },
    async approvedKnowledge() { return []; },
    async saveSettings(next, version) {
      assert.equal(version, stored.version);
      writes++;
      stored = { ...next, version: version + 1 };
      return { ...stored };
    },
  });
  for (const model of MODELS) {
    const saved = await service.saveSettings({ enabled: true, model, instructions: '', version: stored.version });
    assert.equal(saved.model, model);
    assert.equal((await service.bootstrap()).settings.model, model);
  }
  const before = JSON.stringify(stored);
  const count = writes;
  for (const model of ['other', 'gpt-6-luna-extra', '', null, 6]) {
    await assert.rejects(service.saveSettings({ ...stored, model }), { status: 400, message: 'Solicitud inválida' });
    assert.equal(JSON.stringify(stored), before);
    assert.equal(writes, count);
  }
  assert.equal(writes, 3);
});

test('model selection cannot bypass authorization', async () => {
  let writes = 0;
  const service = new AgentService(async () => null, {
    async saveSettings() { writes++; },
  });
  await assert.rejects(service.saveSettings({ ...DEFAULT_SETTINGS, model: 'gpt-6-luna' }), { status: 401, message: 'No autenticado' });
  assert.equal(writes, 0);
});
