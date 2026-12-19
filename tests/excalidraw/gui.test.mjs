// 実際のエディタでラベルを修正し、GUI から保存したデータを CLI の変換経路に戻す。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { openEditor, mergeScenes } from '../../skills/explainer/scripts/excalidraw.mjs';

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
  const base = JSON.parse(await page.evaluate(() => gui.json()));
  const previous = base.elements;
  const ai = JSON.parse((await editor.convert(JSON.stringify(base),{text:'fix=再修正'})).json);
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
    const back = await editor.sync(input,source);
    assert.ok(back.svg.includes('>修正する</text>'));
    assert.equal(back.svg.match(/<defs>.*?<\/defs>/s)[0],input.match(/<defs>.*?<\/defs>/s)[0]);
    assert.ok(back.warnings.some(message => message.includes('test->fix')));
    const replay = await editor.patch(input,back.ops);
    assert.equal(replay.svg,back.svg);
    assert.equal(result.elements.find(e => e.containerId === 'fix').text, '修正する');
    assert.equal(result.elements.filter(e => e.startBinding && e.endBinding).length, 6);
    assert.ok(arrowTip(result.elements) - arrowTip(previous) > 40);
    const combined = mergeScenes(base,JSON.parse(result.json),ai);
    const merged = await editor.convert(JSON.stringify(combined));
    const label = merged.elements.find(e => e.containerId === 'fix');
    const box = merged.elements.find(e => e.id === 'fix');
    assert.equal(label.text,'再修正');
    assert.equal(label.x+label.width/2,box.x+box.width/2);
    assert.equal(arrowTip(merged.elements),arrowTip(result.elements));
  }
});
