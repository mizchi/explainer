import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const scripts = resolve(import.meta.dirname, '../../skills/explainer/scripts');
const cli = resolve(scripts, 'excalidraw.mjs');

test('src のない配布物を bin から起動し、引数、標準入出力と終了コードをそのまま渡す', t => {
  const dir = mkdtempSync(resolve(tmpdir(), 'explainer cli '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(resolve(dir, 'dist'));
  writeFileSync(resolve(dir, 'package.json'), JSON.stringify({ bin: { excalictl: './dist/run.mjs' } }));
  const bin = resolve(dir, 'dist/run.mjs');
  writeFileSync(bin, `#!/usr/bin/env node
    import { readFileSync } from 'node:fs';
    console.log(JSON.stringify({ args: process.argv.slice(2), input: readFileSync(0, 'utf8') }));
    console.error('diagnostic');
    process.exitCode = 7;
  `, { mode: 0o755 });
  const args = ['edit', '-', '図 1.svg', '--text', 'fix=値 $A & B'];
  for (const env of [
    { EXCALICTL_ROOT: dir, EXCALICTL_BIN: '' },
    { EXCALICTL_ROOT: 'missing', EXCALICTL_BIN: bin },
  ]) {
    const r = spawnSync(process.execPath, [cli, ...args], {
      cwd: dir, env: { ...process.env, ...env }, input: '<svg/>', encoding: 'utf8',
    });
    assert.equal(r.status, 7, r.stderr);
    assert.equal(r.stderr.trim(), 'diagnostic');
    assert.deepEqual(JSON.parse(r.stdout), { args, input: '<svg/>' });
  }
});

test('figure-check --excalidraw は実際の CLI で編集可能な要素と変換警告を検査する', t => {
  const dir = mkdtempSync(resolve(tmpdir(), 'explainer-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const json = resolve(dir, 'report.json');
  const r = spawnSync(process.execPath, [resolve(scripts, 'figure-check.mjs'),
    resolve(import.meta.dirname, '../figure-check/fixtures/good.svg'),
    '--excalidraw', '--out', dir, '--json', json], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const { excalidraw, look } = JSON.parse(readFileSync(json, 'utf8'));
  assert.equal(excalidraw.ok, true);
  assert.equal(excalidraw.quality.editable, 5);
  assert.equal(excalidraw.quality.text.retained, 2);
  assert.ok(excalidraw.warnings.some(s => s.includes('viewBox')));
  assert.ok(look.some(s => s.includes('excalictl')));
});

test('figure-check は変換失敗を JSON に残し、未知の応答形式や起動失敗でも検査を通さない', t => {
  const dir = mkdtempSync(resolve(tmpdir(), 'explainer-cli-error-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const json = resolve(dir, 'report.json');
  const bin = resolve(dir, 'cli.mjs');
  const run = () => {
    const r = spawnSync(process.execPath, [resolve(scripts, 'figure-check.mjs'),
      resolve(import.meta.dirname, '../figure-check/fixtures/good.svg'),
      '--excalidraw', '--out', dir, '--json', json], {
      encoding: 'utf8', env: { ...process.env, EXCALICTL_BIN: bin },
    });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    return JSON.parse(readFileSync(json, 'utf8'));
  };
  assert.match(run().fail.join(), /EXCALICTL_BIN/);
  const stub = (report, status) => writeFileSync(bin, `#!/usr/bin/env node
    console.log(JSON.stringify(${JSON.stringify(report)}));
    process.exitCode = ${status};
  `, { mode: 0o755 });
  stub({ schemaVersion: 2, command: 'validate', ok: true, warnings: [], quality: { editable: 1, total: 1 } }, 0);
  assert.match(run().fail.join(), /バージョン/);
  const error = { code: 'PROCESSING', message: '変換できません' };
  stub({ schemaVersion: 1, command: 'validate', ok: false, error, warnings: ['近似あり'] }, 1);
  const report = run();
  assert.deepEqual(report.excalidraw, { ok: false, error, warnings: ['近似あり'] });
  assert.match(report.fail.join(), /PROCESSING/);
});

test('警告を stderr と JSON に出し、strict では出力せず、既存ファイルは上書きしない', t => {
  const dir = mkdtempSync(resolve(tmpdir(), 'explainer-svg-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = resolve(dir, 'drawing.svg');
  const run = (...args) => spawnSync(process.execPath, ['skills/explainer/scripts/excalidraw.mjs',
    'convert', 'docs/formal-methods/figures/coverage.svg', out, ...args],
    { cwd: resolve(import.meta.dirname, '../..'), encoding: 'utf8' });
  const strict = run('--strict');
  assert.equal(strict.status, 1);
  assert.match(strict.stderr, /WARN .*marker/);
  assert.equal(existsSync(out), false);
  const normal = run();
  assert.equal(normal.status, 0, normal.stderr);
  assert.ok(JSON.parse(normal.stdout).warnings.some(w => w.includes('marker')));
  const contents = readFileSync(out, 'utf8');
  assert.match(contents, /payload-start/);
  assert.equal(run().status, 1);
  assert.equal(readFileSync(out, 'utf8'), contents);
});
