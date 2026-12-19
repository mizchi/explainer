// リポジトリ内の固定サンプルだけを比較する。CLI に渡された SVG はこの経路で描画しない。
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

async function compare(sources) {
  const width = 375;
  const images = await Promise.all(sources.map(async source => {
    const image = new Image();
    image.src = 'data:image/svg+xml;base64,' + source;
    await image.decode();
    const view = new DOMParser().parseFromString(atob(source),'image/svg+xml').documentElement.viewBox.baseVal;
    const height = Math.round(width * view.height / view.width);
    if (!(height > 0 && height < 4000)) throw new Error('viewBox を確認してください');
    return { image, height };
  }));
  const height = Math.max(...images.map(i => i.height));
  const canvas = document.createElement('canvas');
  canvas.width = 2*width+1;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0,0,canvas.width,height);
  ctx.fillStyle = '#ccc';
  ctx.fillRect(width,0,1,height);
  const [a,b] = images.map(({image,height:h},i) => {
    const x = i*(width+1);
    ctx.drawImage(image,x,0,width,h);
    return ctx.getImageData(x,0,width,height).data;
  });
  let changed = 0;
  for (let j=0; j<a.length; j+=4) {
    if (Math.max(Math.abs(a[j]-b[j]),Math.abs(a[j+1]-b[j+1]),Math.abs(a[j+2]-b[j+2])) > 32) changed++;
  }
  return {png:canvas.toDataURL().split(',')[1], pixels:{changed,total:width*height}};
}

export async function writeReport(root,out,report) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({serviceWorkers:'block'});
    await page.route('**/*',route => route.abort());
    const cards = [];
    for (const row of report) {
      const {file,quality:q} = row;
      const scene = file.replace(/\.svg$/,'.excalidraw');
      const original = row.tokens ? file.replace('.compact.svg','.svg') : file;
      const sources = [resolve(root,'docs',original),resolve(out,file)].map(p => readFileSync(p).toString('base64'));
      const {png,pixels} = await page.evaluate(compare,sources);
      writeFileSync(resolve(out,file+'.png'),Buffer.from(png,'base64'));
      if (!row.tokens) row.pixels = pixels;
      const metric = row.tokens ? row.tokens+' tokens · 左は直書き版' : '画素差 '+(100*pixels.changed/pixels.total).toFixed(1)+'%';
      const detail = row.warnings.join('\n').replaceAll('&','&amp;').replaceAll('<','&lt;');
      cards.push(`<section><h2>${file}</h2><p>${metric}　文字 ${q.text.retained}/${q.text.total}　接続 ${q.connections.retained}/${q.connections.total}　画像 ${q.images.length} 件</p>
        <img loading="lazy" alt="左が変換前、右が変換後" src="${file}.png">
        <p><a href="${scene}" download>Excalidraw を保存</a>　<a href="${file}">編集情報入り SVG</a></p>
        <details><summary>警告 ${row.warnings.length} 件</summary><pre>${detail}</pre></details></section>`);
    }
    writeFileSync(resolve(out,'report.json'),JSON.stringify(report,null,2)+'\n');
    writeFileSync(resolve(out,'index.html'),`<!doctype html><html lang="ja"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1"><title>Excalidraw 変換の比較</title>
      <style>body{font:16px/1.6 system-ui;max-width:751px;margin:auto;padding:2rem 1rem;color:#172533}section{border-top:1px solid #abc;padding:1rem 0 2rem}img{width:100%}h2{font-size:1rem;overflow-wrap:anywhere}a{color:#0758a5}pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:50vh;overflow:auto}summary{cursor:pointer}</style>
      <h1>Excalidraw 変換の比較</h1><p>左が原図、右が変換結果。幅 375px で RGB のいずれかの差が 32 を超えた画素の割合を示す。背景と余白も含む。</p>
      <p><a href="report.json" download>計測値と対象別の警告を JSON で保存</a></p>
      ${cards.join('\n')}</html>`);
  } finally { await browser.close(); }
}
