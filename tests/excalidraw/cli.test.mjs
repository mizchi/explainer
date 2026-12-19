import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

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
