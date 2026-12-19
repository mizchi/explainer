// 比較用の依存は .tools/ に隔離する。直接書いた loop.svg は単体で表示できる。
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { collectArrows } from '../../../../skills/explainer/scripts/figure-arrows.mjs';

const root = resolve(import.meta.dirname, '../../../..');
const tools = root + '/.tools/excalidraw';
const requireTool = createRequire(tools + '/package.json');
const { encode } = requireTool('gpt-tokenizer/encoding/o200k_base');
const { build } = requireTool('esbuild');
const read = (name) => readFileSync(resolve(import.meta.dirname, name), 'utf8');
const facts = JSON.parse(read('../../figures/loop.facts.json'));
facts.labels.push('通る', '落ちる', '指摘', '承認');

// 入力は原稿名から全文への対応表。各編集は同じ原稿から独立に行う。
const base = {
  'mermaid.mmd': read('../loop.mmd').replace(/^%%.*\n/, ''),
  'd2.d2': read('../loop.d2').replace(/^#.*\n/, ''),
  'skeleton.json': read('loop.json'),
  'direct.svg': read('loop.svg'),
};

// 承認のあと、マージの前に「最終確認」を挿入。元の間隔を保つ。
const items = JSON.parse(base['skeleton.json']);
const merge = items.find(x => x.id === 'merge');
const arrow = items.find(x => x.id === 'review->merge');
items.splice(items.indexOf(merge), 0, { ...merge, id: 'check', backgroundColor: '#a5d8ff',
  label: { ...merge.label, text: '最終確認' }, seed: 106 });
merge.y += 116;
arrow.id = 'review->check';
items.splice(items.indexOf(arrow) + 1, 0, { ...arrow, id: 'check->merge', y: arrow.y + 116, seed: 207 });
const insert = {
  'mermaid.mmd': base['mermaid.mmd'].replace('merge[', 'check[最終確認] --> merge['),
  'd2.d2': base['d2.d2'].replace('merge: マージ', 'check: 最終確認\nmerge: マージ')
    .replace('review -> merge: 承認', 'review -> check: 承認\ncheck -> merge'),
  'skeleton.json': '[\n  ' + items.map(x => JSON.stringify(x)).join(',\n  ') + '\n]\n',
  'direct.svg': base['direct.svg'].replaceAll('452', '568')
    .replace(/.*data-node="merge".*/, line =>
      line.replace('merge', 'check').replace('マージ', '最終確認').replace('#b2f2bb', '#a5d8ff')
      + '\n' + line.replace('414', '530'))
    .replace(/.*review->merge.*/, line =>
      line.replace('review->merge', 'review->check') + '\n' + line.replace('review->merge', 'check->merge').replace('326', '442')),
};
const rename = Object.fromEntries(Object.entries(base).map(([k, s]) => [k, s.replace('直す', '修正する')]));
const tokens = s => encode(s).length;
const rows = [];
for (const [file, source] of Object.entries(base)) {
  // この 2 操作では行の並べ替えや同一行の複製はない。
  const original = new Set(source.split('\n'));
  const diff = next => {
    const added = next.split('\n').filter(line => !original.has(line));
    return `${added.length} 行 / ${tokens(added.join('\n') + '\n')}`;
  };
  rows.push({ file, bytes: Buffer.byteLength(source), tokens: tokens(source), rename: diff(rename[file]), insert: diff(insert[file]) });
}
console.table(rows);
const variableLines = base['direct.svg'].split('\n').filter(line => /data-node=|data-edge=|<text x=/.test(line));
console.log('SVG without defs', tokens(base['direct.svg'].replace(/  <defs>.*?<\/defs>\n/s, '')),
  'tokens, node / edge / label lines only', tokens(variableLines.join('\n') + '\n'));

async function renderScene({ skeleton, direct }) {
  // SVG の data-edge と同じ a->b を、編集用シーンの矢印の接続先にも使う。
  for (const arrow of skeleton.filter(x => x.type === 'arrow')) {
    const [from, to] = arrow.id.split('->');
    arrow.start = { id: from };
    arrow.end = { id: to };
  }
  const elements = sdk.convertToExcalidrawElements(skeleton, { regenerateIds: false });
  const render = async exportEmbedScene => (await sdk.exportToSvg({
    elements, files: null, exportPadding: 16, skipInliningFonts: true,
    appState: { exportBackground: true, exportEmbedScene },
  })).outerHTML;
  const svg = await render(false);
  const embedded = await render(true);
  const restore = async source => {
    const blob = new Blob([source], { type: 'image/svg+xml' });
    try { return (await sdk.loadFromBlob(blob, null, null)).elements; }
    catch (err) {
      if (err.message === "Image doesn't contain scene") return null;
      throw err;
    }
  };
  const restored = await restore(embedded);
  const bindings = restored.filter(x => x.type === 'arrow')
    .map(x => x.startBinding?.elementId + '->' + x.endBinding?.elementId);
  // 表示だけを変更しても、エディタは元のシーンを読む。
  if (skeleton.some(x => x.label?.text === '直す')) {
    const changed = embedded.replace('>直す</text>', '>修正する</text>');
    if (changed === embedded || !(await restore(changed)).some(x => x.text === '直す')) {
      throw new Error('Expected the editor to restore the original label');
    }
  }
  const xml = new DOMParser().parseFromString(direct, 'image/svg+xml');
  const labels = [...xml.querySelectorAll('text')].map(t => t.textContent);
  return { svg, embedded, bindings, labels, restored: restored.length,
    plain: await restore(svg), direct: await restore(direct) };
}

async function checkDirect(page, name, direct, expected) {
  // パスの端から指定した箱までの距離を実際の描画座標で測る。想定の余白は 6px。
  await page.setContent(`<div id="figure">${direct}</div>`);
  // figure-check の枠線検査は rect が対象。ここでは use で置いた箱を測る。
  const outside = await page.locator('[data-node]').evaluateAll(nodes => nodes.filter(node => {
    const box = node.querySelector('use').getBoundingClientRect();
    const text = node.querySelector('text').getBoundingClientRect();
    return text.left < box.left || text.right > box.right || text.top < box.top || text.bottom > box.bottom;
  }).map(node => node.dataset.node));
  assert.deepEqual(outside, []);
  const disconnected = async () => {
    const { nodes, edges } = await page.evaluate(collectArrows);
    assert.deepEqual(edges.map(e => e.key).sort(), expected.edges);
    const near = (p, id) => {
      const box = nodes.find(n => n.id === id);
      const gap = Math.max(box.l - p.x, p.x - box.r, box.t - p.y, p.y - box.b);
      return gap > 0 && gap <= 8;
    };
    return edges.filter(e => !near(e.pts[0], e.from) || !near(e.pts.at(-1), e.to)).map(e => e.key);
  };
  assert.deepEqual(await disconnected(), []);
  if (name === 'base') {
    await page.locator('[data-node=fix]').evaluate(el => el.setAttribute('transform', 'translate(410 232)'));
    assert.deepEqual(await disconnected(), ['test->fix', 'review->fix']);
  }
}

const { outputFiles } = await build({
  stdin: { contents: 'export {convertToExcalidrawElements, exportToSvg, loadFromBlob} from "@excalidraw/excalidraw"', resolveDir: tools },
  write: false, bundle: true, format: 'iife', globalName: 'sdk',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route('**/*', r => r.abort());
  await page.addScriptTag({ content: outputFiles[0].text });
  for (const [name, sources] of Object.entries({ base, rename, insert })) {
    const dir = root + '/test-results/excalidraw/' + name;
    mkdirSync(dir, { recursive: true });
    const expected = structuredClone(facts);
    if (name === 'rename') expected.labels[expected.labels.indexOf('直す')] = '修正する';
    if (name === 'insert') {
      expected.labels.push('最終確認');
      expected.edges.splice(expected.edges.indexOf('review->merge'), 1, 'review->check', 'check->merge');
    }

    const direct = sources['direct.svg'];
    const skeleton = JSON.parse(sources['skeleton.json']);
    expected.edges.sort();
    assert.deepEqual(skeleton.filter(x => x.type === 'arrow').map(x => x.id).sort(), expected.edges);
    const result = await page.evaluate(renderScene, { skeleton, direct });
    assert.deepEqual(result.labels.sort(), expected.labels.sort());
    assert.deepEqual(result.bindings.sort(), expected.edges);
    assert.equal(result.restored, skeleton.length + skeleton.filter(x => x.label).length);
    assert.equal(result.plain, null);
    assert.equal(result.direct, null);
    console.log(name, 'sdk.svg', Buffer.byteLength(result.svg), 'bytes', tokens(result.svg), 'tokens',
      'loadFromBlob', { direct: result.direct, plain: result.plain, embedded: result.restored, bindings: result.bindings.length });

    await checkDirect(page, name, direct, expected);

    await page.setContent(`<style>
      main{display:inline-flex;gap:24px;padding:20px;background:#f2f4f6;color:#192834}
      b{display:block;font:600 17px/24px system-ui}
      svg{display:block;margin-top:12px}
    </style><main><div><b>SVG 直書き</b>${direct}</div><div><b>Excalidraw 0.18.1</b>${result.svg}</div></main>`);
    await page.locator('main').screenshot({ path: dir + '/compare.png' });
    for (const [file, text] of Object.entries({ ...sources, 'sdk.svg': result.svg, 'editable.svg': result.embedded })) {
      writeFileSync(dir + '/' + file, text);
      if (file === 'skeleton.json' || file === 'editable.svg') continue;
      const sheet = file.endsWith('.svg') ? { labels: expected.labels } : expected;
      writeFileSync(dir + '/' + file.split('.')[0] + '.facts.json', JSON.stringify(sheet));
    }
  }
} finally {
  await browser.close();
}
