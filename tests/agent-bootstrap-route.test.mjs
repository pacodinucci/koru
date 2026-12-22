import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/app/api/agent/bootstrap/route.ts', import.meta.url), 'utf8');

test('bootstrap GET declares a required Request for Next.js route validation', () => {
  const file = ts.createSourceFile('route.ts', source, ts.ScriptTarget.Latest, true);
  const handler = file.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'GET');
  assert.ok(handler, 'GET must declare the route-specific request signature');
  assert.equal(handler.parameters.length, 1);
  const request = handler.parameters[0];
  assert.equal(request.questionToken, undefined);
  assert.equal(request.initializer, undefined);
  assert.equal(request.type?.getText(file), 'Request');
});

test('bootstrap GET forwards the original request and response and keeps route configuration', async () => {
  const request = new Request('https://example.com/api/agent/bootstrap');
  const response = Response.json({ ready: true }, { headers: { 'Cache-Control': 'no-store' } });
  const service = {};
  let calls = 0;
  const module = { exports: {} };
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(output, {
    module, exports: module.exports,
    require(id) {
      if (id === '@/modules/agent/server') return { agentService: service };
      if (id === '@/modules/agent/core') return { createAgentHandlers(actualService) {
        assert.equal(actualService, service);
        return { GET(actualRequest) { calls++; assert.equal(actualRequest, request); return Promise.resolve(response); } };
      } };
      throw new Error(`Unexpected dependency: ${id}`);
    },
  });
  assert.equal(await module.exports.GET(request), response);
  assert.equal(calls, 1);
  assert.equal(module.exports.dynamic, 'force-dynamic');
  assert.equal(module.exports.runtime, 'nodejs');
});
