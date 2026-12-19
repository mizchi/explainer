import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { openEditor } from '../../skills/explainer/scripts/excalidraw.mjs';
import { writeReport } from './report.mjs';

const root = resolve(import.meta.dirname,'../..');
const out = resolve(root,'test-results/excalidraw/import');
const fixtures = {
  'dataviz/figures': ['glm'],
  'figure-cheatsheet/figures': ['arch-icons','arch','flow-icons','loop','nested-dir','pipeline','sequence'],
  'figure-cheatsheet/figures/icons': ['credit-card','globe','postgresql','redis','shield-check','shopping-cart','smartphone'],
  'figure-cheatsheet/samples/excalidraw': ['loop','loop.compact'],
  'formal-methods/figures': ['coverage','induction','lost-update'],
  'inductive-invariant-book/figures': ['book-map','cti-triage'],
};

test('既存 SVG 21 件と簡略原稿を再読み込みし、原稿のラベルと接続先を照合する', async t => {
  const editor = await openEditor();
  t.after(() => editor.close());
  const report = [];
  for (const [dir,names] of Object.entries(fixtures)) {
    for (const name of names) {
      const file = dir+'/'+name+'.svg';
      await t.test(file, async () => {
        const input = readFileSync(resolve(root,'docs',file),'utf8');
        assert.equal((await editor.patch(input,[])).svg,input);
        const compact = name === 'loop.compact';
        const {svg,json,quality,warnings,elements} = await editor.convert(input,{profile: compact ? 'compact' : 'import'});
        const reload = await editor.convert(svg);
        assert.deepEqual(reload.warnings,[]);
        assert.deepEqual(reload.elements,elements);
        assert.deepEqual(reload.quality,quality);
        const texts = elements.filter(e => e.type === 'text').map(e => e.originalText);
        assert.equal(texts.length,input.match(/<text\b/g)?.length ?? 0);
        const factsPath = resolve(root,'docs',dir,name+'.facts.json');
        const facts = existsSync(factsPath) ? JSON.parse(readFileSync(factsPath,'utf8')) :
          name.startsWith('loop') ? JSON.parse(readFileSync(resolve(root,'docs/figure-cheatsheet/figures/loop.facts.json'),'utf8')) : {};
        for (const label of facts.labels ?? []) assert.ok(texts.some(s => s.includes(label)),label);
        const arrows = elements.filter(e => e.type === 'arrow');
        if (facts.edges) {
          const pairs = arrows.map(e => name === 'sequence' ? e.id.replace(/\.\d+$/,'') : e.startBinding.elementId+'->'+e.endBinding.elementId);
          assert.deepEqual(pairs.sort(),facts.edges.sort());
        }
        const unbound = name === 'sequence' ? 6 : name === 'coverage' ? 1 : 0;
        assert.equal(quality.connections.total-quality.connections.retained,unbound);
        if (unbound) assert.ok(warnings.some(w => w.includes('追従')));
        if (compact) assert.deepEqual(warnings,[]);
        if (process.env.EXCALIDRAW_REPORT === '1') {
          const dest = resolve(out,file);
          mkdirSync(dirname(dest),{recursive:true});
          writeFileSync(dest,svg);
          writeFileSync(dest.replace(/\.svg$/,'.excalidraw'),json);
          const row = { file, quality, warnings };
          if (compact) {
            const { encode } = createRequire(resolve(root,'.tools/excalidraw/package.json'))('gpt-tokenizer/encoding/o200k_base');
            row.tokens = encode(input).length;
            row.withoutColors = encode(input.replace(/ fill="#[a-f0-9]+"/g,'')).length;
          }
          report.push(row);
        }
      });
    }
  }
  if (report.length === 22) {
    await writeReport(root,out,report);
    console.log('簡略 SVG のトークン数',report.find(row => row.tokens).tokens);
    console.log('変換結果とレポート',out);
  }
});
