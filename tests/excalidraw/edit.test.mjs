import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openEditor } from '../../skills/explainer/scripts/excalidraw.mjs';

let editor;
before(async () => { editor = await openEditor(); });
after(async () => { await editor?.close(); });
const read = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const loop = read('docs/figure-cheatsheet/samples/excalidraw/loop.svg');
const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 120">${body}</svg>`;
const simple = svg('<rect id="box" width="100" height="50" fill="#eee"/><text id="name" x="10" y="30">A &amp; B</text>');
const run = (input, text) => editor.convert(input, { text });

test('直書きの箱、文字、矢印の接続を再編集して保存できる', async () => {
  const a = await run(loop);
  assert.equal(a.elements.length, 21);
  const pass = a.elements.find(e => e.text === '通る');
  assert.equal(pass.x + pass.width / 2, 136);
  assert.equal(a.elements.find(e => e.id === 'start->test').points.length, 2);
  assert.ok(a.warnings.some(w => w.includes('loop-box')));
  const b = await run(a.svg, 'fix=修正する');
  assert.deepEqual(b.warnings, []);
  assert.match(b.svg, />修正する<\/text>/);
  const c = await run(b.svg);
  assert.equal(c.elements.find(e => e.containerId === 'fix').text, '修正する');
  assert.equal(c.elements.filter(e => e.startBinding && e.endBinding).length, 6);
  const d = await run(c.json);
  assert.deepEqual(d.elements.map(e => e.id), c.elements.map(e => e.id));
  assert.deepEqual(d.warnings, []);
  await assert.rejects(run(a.svg, 'missing=修正する'), /missing/);
  await assert.rejects(run(loop.replace('370 232', '410 232')), /test->fix/);
});

test('通常 SVG から個別の図形を復元し、人が変更した JSON を SVG に戻せる', async () => {
  const a = await run(read('docs/formal-methods/figures/coverage.svg'));
  const scene = JSON.parse(a.json);
  assert.equal(scene.elements.filter(e => e.type === 'ellipse').length, 3);
  assert.equal(scene.elements.filter(e => e.type === 'arrow').length, 1);
  assert.equal(scene.elements.filter(e => e.type === 'text').length, 14);
  const last = scene.elements.find(e => e.text === '1 歩で Inv の外へ');
  assert.equal(last.x + last.width, 438);
  assert.ok(a.warnings.some(w => w.includes('marker')));
  assert.ok(a.warnings.some(w => w.includes('rx')));
  const box = scene.elements.find(e => e.type === 'rectangle' && e.x === 10);
  box.x += 10;
  const b = await run(JSON.stringify(scene));
  const c = await run(b.svg);
  assert.equal(c.elements.find(e => e.id === box.id).x, 20);
});

test('表示とシーンが不一致なら警告し、元のデータを保持する', async () => {
  const a = await run(simple);
  const stale = a.svg.replace('A &amp; B', 'preview only');
  assert.notEqual(stale, a.svg);
  const b = await run(stale);
  assert.ok(b.warnings.some(w => w.includes('preview')));
  assert.equal(b.elements.find(e => e.id === 'name').text, 'A & B');
  const c = await run(a.json, 'name=A < B & C');
  assert.match(c.svg, /A &lt; B &amp; C/);
});

test('対象外の入力と壊れた参照を黙って捨てない', async () => {
  for (const body of ['<image/>', '<foreignObject/>', '<script/>', '<g onclick=""/>',
    '<style/>', '<use href="other.svg#x"/>', '<g transform="scale(2)"/>',
    '<rect fill="url(#x)"/>', '<line marker-end="url(#lost)"/>',
    '<rect id="dup"/><rect id="dup"/>', '<text x="NaN">bad</text>', '<g>']) {
    await assert.rejects(run(svg(body)), undefined, body);
  }
  await assert.rejects(run('<!DOCTYPE svg>' + simple), /DOCTYPE/);
  const a = await run(simple);
  await assert.rejects(run(a.svg.replace(/<!-- payload-start -->.*?<!-- payload-end -->/, '<!-- payload-start -->x<!-- payload-end -->')), /payload/);
  const scene = JSON.parse(a.json);
  scene.elements[0].link = 'https://example.org';
  await assert.rejects(run(JSON.stringify(scene)), /link/);
});

test('通常の線、点列、塗りのある多角形と座標移動を保持する', async () => {
  const a = await run(svg(`<g transform="translate(10,20)" stroke="#123" fill="none">
    <line id="a" x2="42" y2="12"/>
    <polyline id="b" points="0,0 40,0 40,20"/>
    <path id="c" d="M60 10h20v10L90 20"/>
    <polygon id="d" fill="blue" points="100,0 120,0 110,20"/>
    <ellipse id="e" cx="160" cy="20" rx="20" ry="12"/>
  </g>`));
  const [line, poly, path, triangle, oval] = a.elements;
  assert.deepEqual([line.x, line.y, line.width, line.strokeColor], [10, 20, 42, '#112233']);
  assert.deepEqual(poly.points, [[0,0],[40,0],[40,20]]);
  assert.deepEqual(path.points, [[0,0],[20,0],[20,10],[30,10]]);
  assert.equal(triangle.backgroundColor, '#0000ff');
  assert.deepEqual(triangle.points.at(-1), [0,0]);
  assert.deepEqual([oval.type, oval.width, oval.height], ['ellipse',40,24]);
});

test('同じ図の再読込は無警告。情報の消失や不正な色を黙認しない', async () => {
  const a = await run(simple);
  assert.deepEqual((await run(a.svg)).warnings, []);
  assert.deepEqual((await run(a.json)).warnings, []);
  const data = JSON.parse(a.json);
  data.elements[0].strokeColor = 'url(#paint)';
  await assert.rejects(run(JSON.stringify(data)), /色/);
  await assert.rejects(run(loop, 'fix=' + '大きい'.repeat(15)), /収まりません/);
  const filled = await run(svg('<path d="M10 10H50V30"/>'));
  assert.equal(filled.elements[0].backgroundColor, '#000000');
  assert.ok(filled.warnings.some(w => w.includes('塗り')));
  await assert.rejects(run(svg('<line x2="40"/>')), /不可視/);
});

test('普通の SVG で明示したラベルと辺を接続し、同じ ID で編集できる', async () => {
  const source = svg(`
    <defs><marker id="tip"><path d="M0 0 L10 5 L0 10Z"/></marker></defs>
    <g data-node="left"><rect x="10" y="30" width="80" height="50" fill="white" stroke="black"/>
      <text x="50" y="60" text-anchor="middle">入口</text></g>
    <rect id="right" x="180" y="30" width="90" height="50" fill="#eee"/>
    <line data-edge="left->right" x1="96" y1="55" x2="174" y2="55" stroke="black" marker-end="url(#tip)"/>
  `);
  const a = await run(source, 'left=開始');
  assert.equal(a.elements.find(e => e.containerId === 'left').text, '開始');
  const arrow = a.elements.find(e => e.type === 'arrow');
  assert.equal(arrow.startBinding.elementId, 'left');
  assert.equal(arrow.endBinding.elementId, 'right');
});
