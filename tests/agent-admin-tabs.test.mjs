import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
function load(relative, overrides = {}) {
  const filename = path.resolve(relative);
  const source = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: filename,
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', source)(name => overrides[name] ?? require(name), module, module.exports);
  return module.exports;
}

test('agent administration separates existing forms into accessible, mounted tab panels', () => {
  const ui = load('src/components/ui/tabs.tsx', { '@/lib/utils': { cn: (...values) => values.filter(Boolean).join(' ') } });
  const { AgentAdminTabs } = load('src/modules/agent/components/admin-tabs.tsx', { '@/components/ui/tabs': ui });
  const form = name => React.createElement('form', { 'data-section': name }, React.createElement('input', { name, defaultValue: `unsaved-${name}` }));
  const html = renderToStaticMarkup(React.createElement(AgentAdminTabs, {
    identity: form('identity'), settings: form('settings'), knowledge: form('knowledge'),
  }));
  assert.match(html, /role="tablist"/);
  for (const label of ['Configuración del asistente', 'Configuración general', 'Conocimiento']) assert.ok(html.includes(label));
  assert.equal((html.match(/role="tab"/g) ?? []).length, 3);
  assert.equal((html.match(/role="tabpanel"/g) ?? []).length, 3);
  for (const section of ['identity', 'settings', 'knowledge']) {
    assert.ok(html.includes(`data-section="${section}"`), `${section} remains mounted`);
    assert.ok(html.includes(`value="unsaved-${section}"`));
  }
  assert.match(html, /aria-label="Secciones de administración del agente"/);
  const students = readFileSync('src/modules/students/components/dashboard-students-client.tsx', 'utf8');
  const listClass = students.match(/<TabsList[^>]*className="([^"]+)"/)?.[1];
  const triggerClass = students.match(/<TabsTrigger[\s\S]*?className="([^"]+)"/)?.[1];
  assert.ok(listClass && triggerClass);
  assert.ok(html.includes(listClass), 'uses the same tab list appearance as Students');
  for (const token of triggerClass.split(' ')) assert.ok(html.includes(token), `uses Students trigger class ${token}`);
});
