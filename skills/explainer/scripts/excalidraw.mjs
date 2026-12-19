#!/usr/bin/env node
// validate IN | convert IN OUT | edit IN OUT --text ID=TEXT
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { check, checkItems, checkScene, decode, maxBytes, validText } from './excalidraw/scene.mjs';
import { readSvg } from './excalidraw/svg.mjs';

const root = resolve(import.meta.dirname, '../../..');
const tools = resolve(root, '.tools/excalidraw');
const usage = 'validate IN | convert IN OUT | edit IN OUT --text ID=TEXT  [--strict]';

// Chromium で実行する。入力は検査済みのシーンか図形の配列だけ。
async function render({ scene, items, change }) {
  const appState = { viewBackgroundColor: '#ffffff', ...scene?.appState };
  const elements = scene?.elements ?? sdk.convertToExcalidrawElements(items, { regenerateIds: false });
  const output = async () => (await sdk.exportToSvg({
    elements, files: {}, exportPadding: 16, skipInliningFonts: true,
    appState: { ...appState, exportBackground: true, exportEmbedScene: true },
  })).outerHTML;
  const before = scene && change ? await output() : null;
  if (change) {
    const { id, text } = change;
    const index = elements.findIndex(e => e.type === 'text' && (e.id === id || e.containerId === id));
    if (index < 0) throw new Error(id + ': 編集対象の文字がありません');
    const old = elements[index];
    const box = elements.find(e => e.id === old.containerId);
    if (old.locked || box?.locked || old.angle || box?.angle || !old.autoResize || old.text.includes('\n')) {
      throw new Error(id + ': ロック、回転、折り返しのある文字は GUI で編集してください');
    }
    const [sample] = sdk.convertToExcalidrawElements([{ type: 'text', x: 0, y: 0, text, fontFamily: old.fontFamily, fontSize: old.fontSize }]);
    if (box && (sample.width > box.width - 10 || sample.height > box.height - 10)) {
      throw new Error(id + ': 文字が箱に収まりません');
    }
    const offset = { left: 0, center: 0.5, right: 1 }[old.textAlign];
    elements[index] = sdk.newElementWith(old, {
      text, originalText: text, width: sample.width, x: old.x + offset * (old.width - sample.width),
    });
  }
  const svg = await output();

  // 生成した SVG をエディタと同じ経路で読み戻し、編集対象と接続を照合する。
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  const restored = (await sdk.loadFromBlob(blob, null, null)).elements;
  const json = sdk.serializeAsJSON(restored, appState, {}, 'local');
  const signature = a => a.map(e => [e.id, e.type, e.text, e.containerId, e.startBinding?.elementId, e.endBinding?.elementId]);
  if (JSON.stringify(signature(elements)) !== JSON.stringify(signature(restored))) {
    throw new Error('SDK 再読み込みで要素、文字または接続が変化しました');
  }
  return { svg, json, before };
}

export async function openEditor() {
  const { chromium } = createRequire(resolve(root, 'package.json'))('playwright');
  const { build } = createRequire(resolve(tools, 'package.json'))('esbuild');
  const { outputFiles } = await build({
    stdin: { contents: 'export {convertToExcalidrawElements, exportToSvg, loadFromBlob, newElementWith, serializeAsJSON} from "@excalidraw/excalidraw"', resolveDir: tools },
    write: false, bundle: true, format: 'iife', globalName: 'sdk',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.route('**/*', route => route.abort());
    await page.addScriptTag({ content: outputFiles[0].text });
    const convert = async (source, { text } = {}) => {
      check(Buffer.byteLength(source) <= maxBytes, '入力は 2 MiB までです');
      let scene, parsed, change;
      if (source.trimStart().startsWith('{')) scene = JSON.parse(source);
      else {
        parsed = await page.evaluate(readSvg, source);
        if (parsed.payload) scene = decode(parsed.payload);
      }
      if (scene) checkScene(scene);
      else checkItems(parsed.items);
      if (text !== undefined) {
        const split = text.indexOf('=');
        check(split > 0 && validText(text.slice(split + 1)) && !text.includes('\n'), '--text ID=TEXT で単一行を指定してください');
        change = { id: text.slice(0, split), text: text.slice(split + 1) };
      }
      const warnings = parsed?.warnings ?? [];
      const { svg, json, before } = await page.evaluate(render, { scene, items: parsed?.items, change });
      check(Buffer.byteLength(svg) <= maxBytes && Buffer.byteLength(json) <= maxBytes, '出力が 2 MiB を超えます');
      const exported = JSON.parse(json);
      checkScene(exported);
      const saved = await page.evaluate(readSvg, svg);
      check(isDeepStrictEqual(decode(saved.payload).elements, exported.elements), '保存形式間でシーンが異なります');
      if (parsed?.preview && parsed.preview !== (before ? (await page.evaluate(readSvg, before)).preview : saved.preview)) {
        warnings.push('preview: 表示がシーンの再描画と異なります。表示だけの変更、余白や書式は失われます。埋め込みシーンを優先します');
      }
      if (scene) {
        for (const original of scene.elements) {
          if (change && (change.id === original.id || change.id === original.containerId) && original.type === 'text') continue;
          const updated = exported.elements.find(e => e.id === original.id);
          const changed = Object.keys(original).filter(key => !isDeepStrictEqual(original[key], updated?.[key]));
          if (changed.length) warnings.push(original.id + ': SDK が次の属性を正規化しました ' + changed.join(', '));
        }
      }
      if (parsed?.items) {
        const expected = parsed.items.length + parsed.items.filter(e => e.label).length;
        check(exported.elements.length === expected, '変換で要素数が変化しました');
        for (const item of parsed.items) {
          const e = exported.elements.find(v => v.id === item.id);
          check(e?.type === item.type && e.startBinding?.elementId === item.start?.id &&
            e.endBinding?.elementId === item.end?.id, item.id + ': 図形または接続が失われました');
        }
      }
      return { svg, json, elements: exported.elements, warnings };
    };
    return { convert, close: () => browser.close() };
  } catch (err) {
    await browser.close();
    throw err;
  }
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true,
    options: { text: { type: 'string' }, strict: { type: 'boolean' } } });
  const [command, input, out] = positionals;
  check(['validate', 'convert', 'edit'].includes(command) && positionals.length === (command === 'validate' ? 2 : 3)
    && (command === 'edit') === (values.text !== undefined), usage);
  if (out) check(/\.(?:svg|excalidraw)$/.test(out), '出力は .svg または .excalidraw を指定してください');
  const file = statSync(input);
  check(file.isFile() && file.size <= maxBytes, '入力は 2 MiB 以下のファイルにしてください');
  const source = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(input));
  const editor = await openEditor();
  try {
    const { svg, json, elements, warnings } = await editor.convert(source, values);
    const grouped = Map.groupBy(warnings, w => w.slice(w.indexOf(': ') + 2));
    for (const [message, entries] of grouped) {
      const ids = entries.map(w => w.slice(0, w.indexOf(': ')));
      console.error('WARN [' + ids.join(', ') + '] ' + message);
    }
    check(!values.strict || !warnings.length, '--strict: 警告があるため中止しました');
    if (out) writeFileSync(out, out.endsWith('.svg') ? svg : json, { flag: 'wx' });
    console.log(JSON.stringify({ out, warnings, elements: elements.map(e => ({
      id: e.id, type: e.type, text: e.text, container: e.containerId ?? undefined,
      from: e.startBinding?.elementId, to: e.endBinding?.elementId,
    })) }, null, 2));
  } finally { await editor.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    console.error('ERROR ' + err.message.split('\n')[0].replace(/^page.evaluate: Error: /, ''));
    process.exitCode = 1;
  });
}
