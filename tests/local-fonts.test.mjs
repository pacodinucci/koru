import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const layoutUrl = new URL('../src/app/layout.tsx', import.meta.url);
const source = readFileSync(layoutUrl, 'utf8');
const file = ts.createSourceFile('layout.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const definitions = {
  geistSans: ['--font-geist-sans', 'geist-latin-wght-normal.woff2', '100 900'],
  geistMono: ['--font-geist-mono', 'geist-mono-latin-wght-normal.woff2', '100 900'],
  montserrat: ['--font-montserrat', 'montserrat-latin-wght-normal.woff2', '400 700'],
  nunito: ['--font-nunito', 'nunito-latin-wght-normal.woff2', '400 700'],
  robotoCondensed: ['--font-roboto-condensed', 'roboto-condensed-latin-wght-normal.woff2', '400 700'],
  lato: ['--font-lato', [['lato-latin-400-normal.woff2', '400'], ['lato-latin-700-normal.woff2', '700']]],
  indieFlower: ['--font-indie-flower', 'indie-flower-latin-400-normal.woff2', '400'],
};

function fontOptions(name) {
  let initializer;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(file) === name) initializer = node.initializer;
    ts.forEachChild(node, visit);
  }
  visit(file);
  assert.ok(initializer && ts.isCallExpression(initializer), name);
  assert.equal(initializer.expression.getText(file), 'localFont');
  return vm.runInNewContext('(' + initializer.arguments[0].getText(file) + ')');
}

test('root fonts are local and preserve families, weights, CSS variables and normal swap rendering', () => {
  assert.doesNotMatch(source, /next\/font\/google/);
  assert.match(source, /import localFont from ["']next\/font\/local["']/);
  for (const [name, [variable, filename, weight]] of Object.entries(definitions)) {
    const options = fontOptions(name);
    assert.equal(options.variable, variable);
    assert.equal(options.display, 'swap');
    if (Array.isArray(filename)) {
      assert.deepEqual(Array.from(options.src, entry => [entry.path, entry.weight, entry.style]), filename.map(([path, w]) => ['./fonts/' + path, w, 'normal']));
    } else {
      assert.equal(options.src, './fonts/' + filename);
      assert.equal(options.weight, weight);
      assert.equal(options.style, 'normal');
    }
    assert.ok(source.includes('${' + name + '.variable}'), `${name} must remain on html`);
  }
  for (const weight of [400, 500, 600, 700]) assert.ok(source.includes(`@fontsource/fira-sans/${weight}.css`));
});

test('all declared font binaries are WOFF2 and match recorded provenance and licenses', () => {
  const manifest = JSON.parse(readFileSync(new URL('../src/app/fonts/sources.json', import.meta.url), 'utf8'));
  const expected = Object.values(definitions).flatMap(([, filename]) => Array.isArray(filename) ? filename.map(([name]) => name) : [filename]);
  assert.deepEqual(manifest.map(entry => entry.file).sort(), expected.sort());
  for (const entry of manifest) {
    const bytes = readFileSync(new URL('../src/app/fonts/' + entry.file, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString(), 'wOF2');
    assert.equal(bytes.readUInt32BE(8), bytes.length);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256);
    assert.match(entry.archive, /^https:\/\/registry\.npmjs\.org\/@fontsource(?:-variable)?\//);
    const license = readFileSync(new URL('../src/app/fonts/' + entry.license, import.meta.url), 'utf8');
    assert.match(license, /SIL OPEN FONT LICENSE/i);
  }
});
