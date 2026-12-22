import fs from 'node:fs/promises';
import { openSync, closeSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, baselineSchema, cleanEnvironment } from './agent-parity-acceptance.mjs';

// One authorized diagnostic only; never adopt a previous run or start services.
if (process.argv.length !== 2) throw Error('No arguments accepted');
const directory = path.join(ROOT, '.tmp-agent-parity-prisma-diagnostic');
await fs.mkdir(directory); // Exclusive: refuses any prior artifacts.
await fs.mkdir(path.join(directory, 'runtime'));
const schema = path.join(directory, 'baseline.prisma');
const config = path.join(directory, 'prisma.config.ts');
const output = path.join(directory, 'baseline.sql');
await fs.writeFile(schema, baselineSchema(await fs.readFile(path.join(ROOT, 'prisma/schema.prisma'), 'utf8')), { flag: 'wx' });
await fs.writeFile(config, 'export default { schema: "./baseline.prisma" };\n', { flag: 'wx' });
const preload = path.join(directory, 'trace.cjs');
await fs.writeFile(preload, `const fs = require('node:fs');
const cp = require('node:child_process');
const log = value => fs.appendFileSync(process.env.PARITY_TRACE_FILE, JSON.stringify({ time: new Date().toISOString(), ...value }) + '\\n');
log({ event: 'process-start', pid: process.pid, argv: process.argv });
for (const name of ['spawn', 'execFile', 'spawnSync', 'execFileSync']) {
  const original = cp[name];
  cp[name] = function(...args) {
    log({ event: name, file: String(args[0]), args: Array.isArray(args[1]) ? args[1] : [] });
    const result = original.apply(this, args);
    if (result && typeof result.on === 'function') {
      result.on('error', error => log({ event: 'child-error', message: error.message }));
      result.on('exit', (code, signal) => log({ event: 'child-exit', code, signal }));
    } else log({ event: 'sync-result', status: result?.status, error: result?.error?.message });
    return result;
  };
}
process.on('beforeExit', code => log({ event: 'beforeExit', code, resources: process.getActiveResourcesInfo() }));
process.on('exit', code => log({ event: 'exit', code }));
process.on('uncaughtExceptionMonitor', error => log({ event: 'uncaught', message: error.message, stack: error.stack }));
`, { flag: 'wx' });
const env = cleanEnvironment(directory);
Object.assign(env, { DEBUG: 'prisma:*', NODE_OPTIONS: '--trace-exit --trace-uncaught --trace-warnings', PARITY_TRACE_FILE: path.join(directory, 'process.jsonl') });
const args = ['--require', preload, path.join(ROOT, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema', schema, '--script', '--output', output, '--config', config];
const handles = [openSync(path.join(directory, 'stdout.log'), 'wx'), openSync(path.join(directory, 'stderr.log'), 'wx')];
let result;
try { result = spawnSync(process.execPath, args, { cwd: directory, env, stdio: ['ignore', ...handles], timeout: 120000, windowsHide: true }); }
finally { handles.forEach(closeSync); }
let sqlBytes = null;
try { sqlBytes = (await fs.stat(output)).size; } catch (error) { if (error.code !== 'ENOENT') throw error; }
const evidence = { command: process.execPath, args, status: result.status, signal: result.signal, error: result.error?.message ?? null, sqlBytes, noDatabaseStarted: true, noRetries: true };
await fs.writeFile(path.join(directory, 'diagnostic.json'), JSON.stringify(evidence, null, 2), { flag: 'wx' });
console.log(JSON.stringify(evidence));
process.exitCode = result.status === 0 && sqlBytes > 0 && !result.error ? 0 : 1;
