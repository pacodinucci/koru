import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { AgentService, createAgentHandlers, DEFAULT_SETTINGS } from '../src/modules/agent/core.ts';
import { createAgentDiagnostics } from '../src/modules/agent/diagnostics.ts';

const secret = 'SENSITIVE_INTEGRATION_SENTINEL';
const newline = process.platform === 'win32' ? '\r\n' : '\n';
const python = resolve(process.platform === 'win32' ? 'agent-python/.venv/Scripts/python.exe' : 'agent-python/.venv/bin/python');

async function fixture(t, { enabled = false, fail = false } = {}) {
  const events = [], requests = [];
  const counts = { auth: 0, settings: 0, tools: 0, writes: 0 };
  const service = new AgentService(async () => {
    counts.auth++;
    return { id: secret, name: 'Synthetic', role: 'ADMIN' };
  }, {
    async getSettings() { counts.settings++; if (fail) throw Error(secret); return { ...DEFAULT_SETTINGS, enabled }; },
    async approvedKnowledge() { return []; },
    async searchPublicPosts() { counts.tools++; return []; },
    async saveSettings() { counts.writes++; throw Error('unexpected write'); },
    async createKnowledge() { counts.writes++; throw Error('unexpected write'); },
    async mutateKnowledge() { counts.writes++; throw Error('unexpected write'); },
  });
  const handlers = createAgentHandlers(service, createAgentDiagnostics({ log: line => events.push(JSON.parse(line)) }));
  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString();
      requests.push({ path: incoming.url, id: incoming.headers['x-request-id'] });
      if (incoming.url === '/api/auth/sign-in/email') {
        outgoing.writeHead(200, { 'content-type': 'application/json' }); outgoing.end('{}'); return;
      }
      const request = new Request(`http://127.0.0.1:${server.address().port}${incoming.url}`, {
        method: incoming.method, headers: incoming.headers,
        ...(incoming.method === 'POST' ? { body } : {}),
      });
      const response = incoming.method === 'GET' ? await handlers.GET(request) : await handlers.POST(request);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(await response.text());
    } catch {
      outgoing.writeHead(500, { 'content-type': 'application/json' }); outgoing.end('{"error":"fixture failure"}');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { events, requests, counts, origin: `http://127.0.0.1:${server.address().port}` };
}

function runPython(args, input = '') {
  return new Promise((resolve, reject) => {
    // All credential slots are synthetic, even if the developer has real credentials.
    const child = spawn(python, args, { env: { ...process.env, PYTHONPATH: resolvePath(), PYTHONIOENCODING: 'utf-8', PYTHONWARNINGS: 'ignore', KORU_EMAIL: 'synthetic@example.test', KORU_PASSWORD: secret, OPENAI_API_KEY: secret } });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}
function resolvePath() { return resolve('agent-python/src'); }
function assertSafe(f) {
  assert.equal(f.counts.writes, 0);
  assert.ok(!JSON.stringify(f.events).includes(secret));
  assert.ok(f.requests.every(r => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(r.id)));
}

test('real Python CLI bootstrap HTTP failure correlates exactly with safe Node spans', async t => {
  const f = await fixture(t, { fail: true });
  const result = await runPython(['-m', 'koru_agent', '--mode', 'platform', '--origin', f.origin]);
  assert.equal(result.code, 2); assert.equal(result.stdout, '');
  assert.deepEqual(f.requests.map(r => r.path), ['/api/auth/sign-in/email', '/api/agent/bootstrap']);
  const id = f.requests[1].id;
  assert.equal(result.stderr, `Error: No se pudo validar la respuesta de la plataforma. [etapa=bootstrap; categoría=http_status; estado=500; request_id=${id}]${newline}`);
  assert.ok(f.events.every(e => e.request_id === id));
  assert.equal(f.events.at(-1).status, 500);
  assert.equal(f.events.find(e => e.stage === 'settings' && e.event === 'agent.span.finish').outcome, 'error');
  assert.deepEqual(f.counts, { auth: 1, settings: 1, tools: 0, writes: 0 }); assertSafe(f);
});

test('real Python CLI preserves disabled-agent startup with successful correlated bootstrap', async t => {
  const f = await fixture(t);
  const result = await runPython(['-m', 'koru_agent', '--mode', 'platform', '--origin', f.origin]);
  assert.deepEqual(result, { code: 2, stdout: '', stderr: `Error: el agente está deshabilitado por administración.${newline}` });
  assert.equal(f.events.at(-1).status, 200);
  assert.ok(f.events.every(e => e.request_id === f.requests[1].id)); assertSafe(f);
});

test('real Python tool client and Node handler share the generated UUID without retries', async t => {
  const f = await fixture(t, { enabled: true });
  const code = `import sys\nfrom koru_agent.transport import PlatformClient\nc=PlatformClient(sys.argv[1])\nc.login('synthetic@example.test','synthetic')\nc.bootstrap()\nassert c.search({'query':'${secret}','limit':1}) == {'status':'ok','items':[]}\nprint('ok')`;
  const result = await runPython(['-c', code, f.origin]);
  assert.deepEqual(result, { code: 0, stdout: `ok${newline}`, stderr: '' });
  assert.deepEqual(f.requests.map(r => r.path), ['/api/auth/sign-in/email', '/api/agent/bootstrap', '/api/agent/tools']);
  assert.equal(new Set(f.requests.map(r => r.id)).size, 3);
  const spans = f.events.filter(e => e.request_id === f.requests[2].id);
  assert.equal(spans[0].stage, 'tools'); assert.equal(spans.at(-1).status, 200);
  assert.equal(spans.find(e => e.stage === 'tool_execution' && e.event === 'agent.span.finish').outcome, 'ok');
  assert.deepEqual(f.counts, { auth: 2, settings: 2, tools: 1, writes: 0 }); assertSafe(f);
});
