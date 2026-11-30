import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
const require = createRequire(import.meta.url);
const source = readFileSync(new URL("../../src/modules/mailing/templates/manual-user-email.tsx", import.meta.url), "utf8");
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const mod = { exports: {} };
vm.runInNewContext(output, { module: mod, exports: mod.exports, require });
const template = mod.exports.ManualUserEmail;
test("manual email renders optional CTA as a real link with escaped copy", () => {
 const html = renderToStaticMarkup(template({ message: "Actualizá <script>alert(1)</script>", button: { label: "Actualizar <teléfono>", href: "https://koru.example/mis-datos" } }));
 assert.match(html, /href="https:\/\/koru.example\/mis-datos"/);
 assert.match(html, /Actualizar &lt;teléfono&gt;/);
 assert.equal(html.includes("<script>"), false);
 assert.match(html, /white-space:pre-wrap/);
});
test("text-only manual email has no CTA link", () => {
 const html = renderToStaticMarkup(template({ message: "Hola familias" }));
 assert.match(html, /Hola familias/);
 assert.equal(html.includes('href='), false);
});
