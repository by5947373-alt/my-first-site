import d from '../js/data.js';import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';
// 由 works.js 產生展覽專書 PDF。用法：node tools/booklet.mjs 輸出.pdf（需要 ffmpeg 與 Playwright）
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'book-'));

const ps=t=>t.split('\n').map(x=>`<p>${x}</p>`).join('');const U='https://claude.ai/artifact/W1qjkJXUhfeH7wahy2KhRp';
const I = (p) => { const f = path.join(tmp, path.basename(p, '.webp') + '.jpg'); if (!fs.existsSync(f)) execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(root, p), '-vf', 'scale=1100:-2', '-q:v', '4', f]); return pathToFileURL(f).href; };
const pg=(c,h)=>`<section class="${c}">${h}</section>`;let n=1;
const folio=t=>`<footer><span>《未竟之書》</span><span>${t}</span><span>${++n}</span></footer>`;
let H=pg('cover',`<img src="${pathToFileURL(path.join(root, 'tools/booklet-cover.jpg')).href}"><div><h1>未竟之書</h1><em>THE UNFINISHED TALE</em><p>${d.tagline}</p><small>展覽專書</small></div>`);
H+=pg('text',`<h2>${d.title}</h2>${d.concept.map(c=>`<h3>${c.heading}</h3>${ps(c.text)}`).join('')}${folio('展覽理念')}`);
for(const c of d.chapters){const f=c.works.find(w=>!w.blank);H+=pg('chap',`${f?`<img src="${I(f.image)}">`:`<i style="background:radial-gradient(circle at 50% 35%,${c.tint},#0b0a0e 70%)"></i>`}<div><b>${c.no}</b><h2>${c.name}</h2><p>${c.intro}</p>${c.works.map(w=>`<span>${String(w.no).padStart(2,'0')}　${w.title}</span>`).join('')}</div>`);n++;
 for(const w of c.works)if(!w.blank)H+=pg('work',`<div class=im><img src="${I(w.image)}"></div><div class=tx><b>${c.name}　${String(w.no).padStart(2,'0')}</b><h2>${w.title}</h2><small>${w.source}</small>${ps(w.description)}<small>${d.medium}${w.draft?'　｜　說明暫擬':''}</small></div>${folio(c.name)}`);}
H+=pg('end',`<div>${d.closing.map(x=>`<p>${x}</p>`).join('')}<a href="${U}">進入 3D 展廳</a></div>`);
const html = path.join(tmp, 'book.html'); fs.writeFileSync(html, `<!doctype html><meta charset=utf-8><title>未竟之書　展覽專書</title><link rel=stylesheet href="${pathToFileURL(path.join(root, 'assets/fonts/fonts.css')).href}"><style>
@page{size:210mm 280mm;margin:0}*{box-sizing:border-box;margin:0}body{font:11.5pt/2 'Tale Serif',serif;color:#2b1c12}section{width:210mm;height:280mm;position:relative;overflow:hidden;break-after:page;background:#eadfc6}
h1{font-size:62pt;font-weight:500;letter-spacing:6pt;line-height:1.2}h2{font-weight:500;font-size:28pt;line-height:1.35}h3{font-weight:500;font-size:15pt;color:#7a1f1c;margin:12mm 0 3mm}em{font:16pt 'Fell',serif;letter-spacing:3pt}p{margin-bottom:3mm;text-align:justify}b{font-weight:500;color:#7a1f1c}
.cover,.chap,.end{background:#0a0a0e;color:#efe3c8}.cover img{width:100%;height:100%;object-fit:cover;object-position:50% 50%}.cover div{position:absolute;left:0;right:0;bottom:0;padding:70mm 20mm 24mm;text-align:center;background:linear-gradient(transparent,#07080d 55%)}.cover p{text-align:center;margin:10mm 0 4mm;font-size:13pt}h1{color:#ffe2b0}
.text{padding:30mm 28mm}.text p{font-size:12.5pt}footer{position:absolute;left:20mm;right:20mm;bottom:11mm;display:flex;justify-content:space-between;font-size:9pt;color:#6b5238}
.chap img,.chap i{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.chap div{position:absolute;left:0;right:0;bottom:0;padding:60mm 24mm 24mm;background:linear-gradient(transparent,rgba(7,8,13,.94) 45%)}.chap b{color:#d9b27a}.chap h2{font-size:38pt;color:#ffe9c6;margin-bottom:4mm}.chap span{display:block;color:#cdbf9f;line-height:1.9}.chap span:first-of-type{margin-top:6mm}
.im{height:170mm;background:#0b0a0e;display:grid;place-items:center;padding:9mm}.im img{max-width:100%;max-height:152mm;display:block}.tx{padding:9mm 24mm 0;font-size:11pt;line-height:1.85}.tx h2{font-size:24pt}.tx p{margin-bottom:2mm}.tx small{color:#5b4330;font-size:9.5pt;display:block;margin-bottom:3mm}
.end{display:grid;place-items:center;text-align:center}.end p{text-align:center;font-size:15pt;margin-bottom:8mm;padding:0 25mm}.end a{color:#ffd592;display:inline-block;margin-top:14mm;border:1px solid;padding:3mm 9mm;text-decoration:none}</style>${H}`);

const { chromium } = createRequire(import.meta.url)('playwright'), b = await chromium.launch(), p = await b.newPage();
await p.goto(pathToFileURL(html).href); await p.evaluate(() => document.fonts.ready); await p.pdf({ path: process.argv[2], preferCSSPageSize: true, printBackground: true }); await b.close(); fs.rmSync(tmp, { recursive: true });
