import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import React from 'react';
const require = createRequire(import.meta.url);
function load(file, overrides) {
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', source)(name => overrides[name] ?? require(name), module, module.exports);
  return module.exports;
}

test('redirect feedback uses existing toasts once and removes only feedback query parameters', () => {
  const calls = [], replacements = [], effects = [];
  const { AgentEventToast } = load('src/modules/agent/components/event-toast.tsx', {
    react: { ...React, useEffect: fn => effects.push(fn), useRef: () => ({ current: null }) },
    '@/components/ui/toast': { useToast: () => ({ toast: (...args) => calls.push(args) }) },
    'next/navigation': { useRouter: () => ({ replace: (...args) => replacements.push(args) }), usePathname: () => '/dashboard/agent', useSearchParams: () => new URLSearchParams('saved=1&tab=knowledge&error=conflict') },
  });
  assert.equal(AgentEventToast({ saved: true, error: 'Conflicto de versión' }), null);
  effects[0](); effects[0]();
  assert.deepEqual(calls, [['Conflicto de versión. Recarga la página antes de reintentar.', 'error']]);
  assert.deepEqual(replacements, [['/dashboard/agent?tab=knowledge', { scroll: false }]]);
  calls.length = 0; effects.length = 0;
  AgentEventToast({ saved: true }); effects[0]();
  assert.deepEqual(calls, [['Cambios guardados.', 'success']]);
  calls.length = 0; effects.length = 0;
  AgentEventToast({}); effects[0]();
  assert.deepEqual(calls, []);
});

test('new identity editor starts with a complete Koru voice without saving or publishing; saved drafts take priority', () => {
  for (const draft of [null, { name: 'Mi identidad', presentation: 'Mi función', tone: 'Mi tono', response_length: 'Mi extensión', additional_guidelines: '' }]) {
    const state = []; let calls = 0;
    const { IdentityEditor } = load('src/modules/agent/components/identity-editor.tsx', {
      react: { ...React, useState: value => { state.push(value); return [value, () => {}]; } },
      '@/components/ui/toast': { useToast: () => ({ toast: () => {} }) },
      '@/app/(dashboard)/dashboard/agent/actions': { changeAgentIdentity: () => { calls++; } },
    });
    IdentityEditor({ initial: { generation: 0, draftVersion: 0, draft, history: [], currentPublicationId: null } });
    const fields = state[1];
    for (const [key, max] of Object.entries({ name: 100, presentation: 1000, tone: 200, response_length: 200, additional_guidelines: 2000 })) {
      assert.equal(typeof fields[key], 'string');
      assert.ok(Array.from(fields[key]).length <= max);
      if (key !== 'additional_guidelines') assert.ok(fields[key].trim(), `${key} must be filled`);
    }
    if (draft) assert.equal(fields, draft, 'existing saved text is never replaced');
    else {
      assert.equal(fields.name, 'Koru');
      assert.match(fields.tone, /cálid/i);
      assert.match(fields.additional_guidelines, /México/);
      assert.match(fields.additional_guidelines, /No inventes/);
    }
    assert.equal(calls, 0, 'prefilling never saves or publishes');
  }
});

test('identity save success, rejection and exceptions use toasts and retain local editor', async () => {
  const initial = { generation: 1, draftVersion: 1, draft: { name: 'Koru', presentation: 'Ayuda', tone: 'Claro', response_length: 'Breve', additional_guidelines: '' }, history: [], currentPublicationId: null };
  for (const outcome of ['success', 'rejected', 'exception']) {
    const state = [], calls = []; let cursor = 0;
    const { IdentityEditor } = load('src/modules/agent/components/identity-editor.tsx', {
      react: { ...React, useState: value => { const i = cursor++; state[i] = value; return [value, next => { state[i] = next; }]; } },
      '@/components/ui/toast': { useToast: () => ({ toast: (...args) => calls.push(args) }) },
      '@/app/(dashboard)/dashboard/agent/actions': { changeAgentIdentity: async () => { if (outcome === 'exception') throw Error('network'); return outcome === 'success' ? { configuration: { ...initial, generation: 2 } } : { error: 'Conflicto de versión' }; } },
    });
    const tree = IdentityEditor({ initial });
    function find(element) {
      if (!element || typeof element !== 'object') return;
      if (element.type === 'form') return element;
      for (const child of React.Children.toArray(element.props?.children)) { const result = find(child); if (result) return result; }
    }
    find(tree).props.onSubmit({ preventDefault() {} });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1], outcome === 'success' ? 'success' : 'error');
    assert.equal(state[1], initial.draft, 'saved/failed operations do not overwrite local fields');
    assert.equal(state[2], false, 'pending clears');
    if (outcome === 'success') assert.equal(calls[0][0], 'Borrador guardado. No publicado.');
    if (outcome === 'rejected') assert.match(calls[0][0], /Conflicto de versión/);
  }
});
