import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { readFileSync } from 'node:fs';
import { openEditor, graphSource } from '../../skills/explainer/scripts/excalidraw.mjs';

const read = name => readFileSync(new URL('../../docs/figure-cheatsheet/' + name, import.meta.url), 'utf8');
const wrap = body => '<svg xmlns="http://www.w3.org/2000/svg">' + body + '</svg>';
let editor;
before(async () => { editor = await openEditor(); });
after(async () => { await editor?.close(); });

test('簡略 SVG から箱と接続を補い、複数回の変換で同じ ID を使う', async () => {
  const source = wrap(`<g id="api" transform="translate(100 50)"><rect width="120" height="60"/><text>API</text></g>
    <g id="db" transform="translate(320 50)"><rect width="120" height="60"/><text>Database</text></g>
    <path data-edge="api->db"/>`);
  const run = s => editor.convert(s, { profile: 'compact' });
  const a = await run(source);
  const b = await run(source.replace('Database', 'SQL'));
  assert.deepEqual(a.elements.map(e => e.id), b.elements.map(e => e.id));
  assert.equal(a.elements.find(e => e.id === 'api').x, 100);
  assert.equal(a.elements.find(e => e.id === 'api->db').endBinding.elementId, 'db');
  assert.deepEqual(a.quality.connections, { retained: 1, total: 1 });
  assert.deepEqual(a.warnings, []);
  await assert.rejects(run(source.replace('api->db', 'api->unknown')));
  await assert.rejects(run(source.replace('width="120"', 'onclick="foo()" width="120"')));
  await assert.rejects(run(source.replace('/></svg>', ' d="M0 1L2 3"/></svg>')));
});

test('図の取り込みは明示したときだけ行い、実行要素や外部参照を拒否する', async () => {
  const run = source => editor.convert(source, { profile: 'import' });
  const source = read('figures/loop.svg');
  await assert.rejects(editor.convert(source));
  for (const extra of ['<script/>', '<g onclick="x"/>', '<foreignObject/>', '<image href="https://example.org"/>',
    '<style>@import "other.css";</style>', '<rect fill="url(https://example.org)"/>', '<text>未処理</text>',
    '<rect width="100" height="50"/>']) {
    await assert.rejects(run(source.replace('</svg>', extra + '</svg>')), undefined, extra);
  }
  const result = await run(source);
  assert.deepEqual(result.quality.connections, { retained: 6, total: 6 });
  assert.deepEqual(result.quality.text, { retained: 10, total: 10 });
  assert.ok(result.warnings.length);
  const caption = result.elements.find(e => e.text === '通る');
  assert.equal(result.elements.find(e => e.id === caption.containerId)?.backgroundColor,'#ffffff');
});

test('複雑なアイコンを PNG として残し、画像欠落や別形式への置換を検出する', async () => {
  const globe = await editor.convert(read('figures/icons/globe.svg'), {profile:'import'});
  assert.match(globe.svg,/viewBox="0 0 24 24"/);
  const a = await editor.convert(read('figures/arch-icons.svg'), { profile: 'import' });
  assert.equal(a.quality.images.length, 7);
  assert.ok(a.elements.find(e => e.id === 'app.icon').groupIds.includes('app.group'));
  assert.deepEqual((await editor.convert(a.svg)).warnings, []);
  const scene = JSON.parse(a.json);
  const file = Object.values(scene.files)[0];
  assert.ok(file.dataURL.startsWith('data:image/png;base64,'));
  const bytes = Buffer.from(file.dataURL.split(',')[1],'base64');
  file.dataURL = 'data:image/png;base64,' + Buffer.concat([bytes.subarray(0,33),bytes.subarray(-12)]).toString('base64');
  await assert.rejects(editor.convert(JSON.stringify(scene)), /PNG/);
  file.dataURL = 'data:image/svg+xml;base64,AAAA';
  await assert.rejects(editor.convert(JSON.stringify(scene)), /PNG/);
  scene.files = {};
  await assert.rejects(editor.convert(JSON.stringify(scene)));
});

test('Mermaid 由来の図を人が編集してから Mermaid / D2 の原稿へ戻す', async () => {
  const a = await editor.convert(read('figures/loop.svg'),{profile:'import'});
  const { elements } = await editor.convert(a.svg,{text:'fix=修正する'});
  const mmd = graphSource(elements,'mmd');
  assert.match(mmd,/fix\["修正する"\]/);
  assert.match(mmd,/test -->\|落ちる\| fix/);
  assert.equal(mmd.match(/-->/g).length,6);
  const d2 = graphSource(elements,'d2');
  assert.match(d2,/fix: "修正する"/);
  assert.match(d2,/test -> fix: "落ちる"/);
  const arrow = elements.find(e => e.type === 'arrow');
  arrow.endBinding = null;
  assert.throws(() => graphSource(elements,'mmd'),/接続/);
});
