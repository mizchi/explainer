#!/usr/bin/env node
// 既存の呼び出しを維持する。検査、変換、編集の実装は excalictl で管理する。
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.env.EXCALICTL_ROOT ||
  resolve(import.meta.dirname, '../../../.tools/excalidraw/node_modules/excalictl');
const entry = file => pathToFileURL(resolve(root, 'src', file));
if (!existsSync(entry('index.mjs'))) {
  throw new Error(process.env.EXCALICTL_ROOT
    ? 'EXCALICTL_ROOT に excalictl のルートを指定してください'
    : '先に just -f docs/figure-cheatsheet/samples/excalidraw/justfile setup を実行してください');
}

export const { openEditor, mergeScenes, graphSource } = await import(entry('index.mjs'));
if (import.meta.main) {
  const { run } = await import(entry('cli.mjs'));
  await run();
}
