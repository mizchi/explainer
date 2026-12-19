// SDK との往復比較だけは、要素全体を取得できる公開ライブラリを使う。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.env.EXCALICTL_ROOT || resolve(import.meta.dirname, '../../.tools/excalidraw/node_modules/excalictl');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
export const { openEditor, graphSource, mergeScenes } =
  await import(pathToFileURL(resolve(root, pkg.exports['.'].import)));
