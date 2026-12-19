// 実際のエディタでラベルを修正し、GUI から保存したデータを CLI の変換経路に戻す。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { openEditor } from '../../skills/explainer/scripts/excalidraw.mjs';

const root = resolve(import.meta.dirname, '../..');
const tools = resolve(root, '.tools/excalidraw');
const { build } = createRequire(resolve(tools, 'package.json'))('esbuild');

test('Excalidraw で編集した SVG と JSON の双方で文字・接続を保持', async t => {
  const editor = await openEditor();
  t.after(() => editor.close());
  const input = readFileSync(resolve(root, 'docs/figure-cheatsheet/samples/excalidraw/loop.svg'), 'utf8');
  const { svg } = await editor.convert(input);
  const { outputFiles } = await build({
    stdin: { resolveDir: tools, contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { Excalidraw, loadFromBlob, serializeAsJSON, exportToSvg } from '@excalidraw/excalidraw';
      export async function mount(svg) {
        const blob = new Blob([svg], { type: 'image/svg+xml' });
        const { elements } = await loadFromBlob(blob, null, null);
        createRoot(document.getElementById('app')).render(React.createElement(Excalidraw, {
          initialData: { elements, appState: { scrollX: 320, scrollY: 120 } },
          excalidrawAPI: api => { globalThis.editor = api; },
        }));
      }
      export const json = () => serializeAsJSON(editor.getSceneElements(), editor.getAppState(), {}, 'local');
      export const svg = async () => (await exportToSvg({
        elements: editor.getSceneElements(), appState: { exportEmbedScene: true }, files: {}, skipInliningFonts: true,
      })).outerHTML;
    ` },
    write: false, bundle: true, format: 'iife', globalName: 'gui',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="margin:0"><div id="app" style="height:100vh"></div></body>' })
    : route.abort());
  await page.goto('http://localhost/');
  await page.addStyleTag({ path: resolve(tools, 'node_modules/@excalidraw/excalidraw/dist/prod/index.css') });
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.evaluate(source => gui.mount(source), svg);
  await page.waitForFunction(() => globalThis.editor?.getSceneElements().length === 21);
  const center = await page.evaluate(() => {
    const e = editor.getSceneElements().find(e => e.containerId === 'fix');
    const { scrollX, scrollY, zoom, offsetLeft, offsetTop } = editor.getAppState();
    return [(e.x + e.width / 2 + scrollX) * zoom.value + offsetLeft, (e.y + e.height / 2 + scrollY) * zoom.value + offsetTop];
  });
  await page.mouse.dblclick(...center);
  const inputBox = page.locator('textarea:visible').last();
  assert.equal(await inputBox.inputValue(), '直す');
  await inputBox.fill('修正する');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => editor.getSceneElements().some(e => e.text === '修正する'));
  const previous = JSON.parse(await page.evaluate(() => gui.json())).elements;
  const arrowTip = elements => {
    const arrow = elements.find(e => e.id === 'test->fix');
    return arrow.x + arrow.points.at(-1)[0];
  };
  await page.mouse.move(...center);
  await page.mouse.down();
  await page.mouse.move(center[0] + 50, center[1], { steps: 8 });
  await page.mouse.up();
  for (const source of await page.evaluate(async () => [gui.json(), await gui.svg()])) {
    const result = await editor.convert(source);
    assert.equal(result.elements.find(e => e.containerId === 'fix').text, '修正する');
    assert.equal(result.elements.filter(e => e.startBinding && e.endBinding).length, 6);
    assert.ok(arrowTip(result.elements) - arrowTip(previous) > 40);
  }
});
