#!/usr/bin/env node
// スキルと excalictl は別々に配布できる。呼び出し側の作業ディレクトリを保つ。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function command() {
  const { EXCALICTL_BIN, EXCALICTL_ROOT } = process.env;
  if (EXCALICTL_BIN) return [EXCALICTL_BIN];
  if (EXCALICTL_ROOT) {
    const { bin } = JSON.parse(readFileSync(resolve(EXCALICTL_ROOT, 'package.json'), 'utf8'));
    const entry = resolve(EXCALICTL_ROOT, typeof bin === 'string' ? bin : bin.excalictl);
    if (!existsSync(entry)) throw new Error(`excalictl の実行ファイルがありません。EXCALICTL_ROOT で just build を実行してください (${entry})`);
    return [process.execPath, entry];
  }
  const local = [
    resolve('node_modules/.bin/excalictl'),
    resolve('.tools/excalidraw/node_modules/.bin/excalictl'),
    resolve(import.meta.dirname, '../../../.tools/excalidraw/node_modules/.bin/excalictl'),
  ].find(file => existsSync(file));
  return [local ?? 'excalictl'];
}

function invoke(args, stdio) {
  const [file, ...prefix] = command();
  const result = spawnSync(file, [...prefix, ...args], { stdio, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.error?.code === 'ENOENT') {
    throw new Error(`excalictl が見つかりません (${file})。EXCALICTL_BIN に実行ファイルを指定してください`);
  }
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`excalictl が ${result.signal} で終了しました`);
  return result;
}

// figure-check 用。固定版の validate は schemaVersion と fidelity がない。
export function validateExcalidraw(file, profile) {
  const args = ['validate', file];
  if (profile) args.push('--profile', profile);
  const { status, stdout, stderr } = invoke(args, 'pipe');
  if (status !== 0 && !stdout.trim()) throw new Error(stderr.trim().split('\n').at(-1) || `exit ${status}`);
  const { schemaVersion, ok, command, quality, warnings, fidelity, error } = JSON.parse(stdout);
  const legacy = schemaVersion === undefined && ok === undefined && command === undefined;
  if (!Array.isArray(warnings) || !warnings.every(w => typeof w === 'string')) {
    throw new Error('excalictl validate の warnings が不正です');
  }
  if (status !== 0 && schemaVersion === 1 && ok === false &&
      typeof error?.code === 'string' && typeof error.message === 'string') {
    return { ok, warnings, error };
  }
  if (status !== 0 || (!legacy && !(schemaVersion === 1 && ok === true && command === 'validate'))) {
    throw new Error('excalictl validate の応答バージョンまたは実行結果が不正です');
  }
  if (!Number.isInteger(quality?.total) || !Number.isInteger(quality.editable) ||
      quality.editable < 0 || quality.total < quality.editable) {
    throw new Error('excalictl validate の quality が不正です');
  }
  return { ok: true, quality, warnings, fidelity };
}

if (import.meta.main) {
  try {
    process.exitCode = invoke(process.argv.slice(2), 'inherit').status;
  } catch (error) {
    console.error('ERROR ' + error.message);
    process.exitCode = 1;
  }
}
