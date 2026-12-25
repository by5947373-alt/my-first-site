// 以 canvas 繪製的貼圖：石材、書頁、花窗、說明卡、標題字
import * as THREE from 'three';

export const SERIF = "'Tale Serif','Noto Serif TC','Songti TC','PMingLiU',serif";
export const LATIN = "'Fell','IM Fell English','Times New Roman',serif";

export function rng(seed) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };

export function texture(c, { srgb = true, repeat = false } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// 可無縫拼接的雜訊
function noise(size, seed, octaves, base = 4) {
  const r = rng(seed), out = new Float32Array(size * size);
  let amp = 1, sum = 0;
  for (let o = 0; o < octaves; o++) {
    const f = base << o, g = Float32Array.from({ length: f * f }, r);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = x / size * f, w = y / size * f, i = u | 0, j = w | 0;
      let a = u - i, b = w - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
      const i1 = (i + 1) % f, j1 = (j + 1) % f;
      out[y * size + x] += amp * ((g[j * f + i] * (1 - a) + g[j * f + i1] * a) * (1 - b) + (g[j1 * f + i] * (1 - a) + g[j1 * f + i1] * a) * b);
    }
    sum += amp; amp *= 0.55;
  }
  return out.map((q) => q / sum);
}

// 石牆／石地：回傳 { map, bump }。slabs = 每張貼圖的石板列數
export function stone(seed, { slabs = 0, size = 1024, lo = 95, hi = 200, cracks = 1 } = {}) {
  const n = noise(size, seed, 7), m = noise(size, seed + 9, 3, 3), r = rng(seed + 3);
  const [c, g] = canvas(size, size), [d, h] = canvas(size, size);
  const A = g.createImageData(size, size), B = h.createImageData(size, size);
  const cols = slabs ? slabs / 2 : 0, tone = Array.from({ length: 256 }, () => 0.82 + r() * 0.3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const k = y * size + x, q = n[k];
    const crack = Math.max(0, 1 - Math.abs(m[k] - 0.5) * 160) * (q > 0.47 ? cracks : 0);
    let t = 1, e = 0;
    if (slabs) {
      const row = Math.floor(y / size * slabs), sx = x / size * cols + (row % 2) * 0.5, col = Math.floor(sx) % cols;
      const fy = (y / size * slabs) % 1, fx = sx % 1;
      const edge = Math.min(Math.min(fy, 1 - fy) / slabs, Math.min(fx, 1 - fx) / cols) * size;
      e = Math.max(0, 1 - edge / 3.2); t = tone[row * 16 + col];
    }
    const s = Math.min(1, Math.max(0, (q - 0.28) * 2.1)), L = (lo + (hi - lo) * s) * t * (1 - 0.6 * e) * (1 - 0.35 * crack);
    A.data[k * 4] = L * 1.0; A.data[k * 4 + 1] = L * 0.985; A.data[k * 4 + 2] = L * 0.97; A.data[k * 4 + 3] = 255;
    const H = 255 * Math.max(0, 0.25 + 0.7 * q - 0.6 * e - 0.15 * crack);
    B.data[k * 4] = B.data[k * 4 + 1] = B.data[k * 4 + 2] = H; B.data[k * 4 + 3] = 255;
  }
  g.putImageData(A, 0, 0); h.putImageData(B, 0, 0);
  const [f, o] = canvas(256, 256); // 金屬的斑駁舊色
  const C = o.createImageData(256, 256);
  for (let k = 0; k < 65536; k++) { const q = n[(k >> 8) * 4 * size + (k & 255) * 4], L = 110 + 145 * Math.min(1, Math.max(0, (q - .32) * 3)); C.data.set([L, L * .97, L * .9, 255], k * 4); }
  o.putImageData(C, 0, 0);
  return { patina: texture(f, { repeat: true }), map: texture(c, { repeat: true }), bump: texture(d, { srgb: false, repeat: true }) };
}

function paperGround(g, w, h, seed, tone = ['#eadfc6', '#cfbd98']) {
  const q = g.createRadialGradient(w * .5, h * .42, 0, w * .5, h * .5, Math.hypot(w, h) * .56);
  q.addColorStop(0, tone[0]); q.addColorStop(1, tone[1]);
  g.fillStyle = q; g.fillRect(0, 0, w, h);
  const r = rng(seed);
  for (let i = 0; i < w * h / 900; i++) {
    g.fillStyle = `rgba(${r() > .5 ? '86,58,26' : '255,248,228'},${r() * .07})`;
    const s = 1 + r() * 3; g.fillRect(r() * w, r() * h, s * (1 + r() * 4), s);
  }
}

const NO_START = '，。、；：？！」』）》…—';
export function wrap(g, text, width) {
  const lines = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const ch of para) {
      if (line && g.measureText(line + ch).width > width && !NO_START.includes(ch)) { lines.push(line); line = ''; }
      line += ch;
    }
    lines.push(line, null);
  }
  lines.pop();
  return lines;
}

// 作品右下方的說明小卡
export function card(work, chapter, medium) {
  const w = 900, pad = 74, size = 39, lh = 66;
  const [, probe] = canvas(4, 4);
  probe.font = `${size}px ${SERIF}`;
  const body = wrap(probe, work.description, w - pad * 2);
  const bodyH = body.reduce((s, l) => s + (l === null ? 26 : lh), 0);
  const h = Math.ceil(pad + 48 + 92 + (work.source ? 54 : 0) + 52 + bodyH + (work.draft ? 62 : 0) + pad - 16);
  const [c, g] = canvas(w, h);
  paperGround(g, w, h, h);
  g.strokeStyle = 'rgba(70,40,20,.35)'; g.lineWidth = 2; g.strokeRect(24, 24, w - 48, h - 48);
  g.textBaseline = 'top';
  let y = pad - 6;
  g.fillStyle = '#7a1f1c'; g.font = `32px ${SERIF}`; g.fillText(`${chapter.no}　${chapter.name}`, pad, y); y += 54;
  g.fillStyle = '#21150d'; g.font = `66px ${SERIF}`; g.fillText(work.title, pad, y); y += 92;
  if (work.source) { g.font = `32px ${SERIF}`; g.fillStyle = '#5b4330'; g.fillText(work.source, pad, y); y += 54; }
  g.fillStyle = 'rgba(70,40,20,.4)'; g.fillRect(pad, y + 14, w - pad * 2, 2); y += 46;
  g.font = `${size}px ${SERIF}`; g.fillStyle = '#2b1c12';
  for (const l of body) { if (l === null) { y += 26; continue; } g.fillText(l, pad, y); y += lh; }
  if (work.draft) { g.font = `28px ${SERIF}`; g.fillStyle = '#7d654a'; g.fillText(`${medium}　｜　說明暫擬`, pad, y + 14); }
  return { map: texture(c), aspect: h / w };
}

// 發光標題字；dissolve 讓字的右下角散成光屑
export function glyphs(lines, w, h, { dissolve = false, color = '#ffe2b0' } = {}) {
  const [c, g] = canvas(w, h);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const l of lines) {
    g.font = l.font; g.letterSpacing = l.track || '0px'; g.fillStyle = l.color || color;
    g.fillText(l.text, w / 2 + (parseFloat(l.track) || 0) / 2, l.y);
  }
  if (dissolve) {
    const r = rng(7);
    g.letterSpacing = '0px';
    for (let i = 0; i < 2600; i++) {
      const u = r() ** .6, x = w * (.62 + u * .36), y = h * (.1 + r() * .6), k = Math.max(0, (x / w - .66) * 1.6 + (y / h - .45) * .9);
      if (r() > k) continue;
      g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(x, y, 1 + r() * 5, 0, 7); g.fill();
      g.globalCompositeOperation = 'source-over'; g.fillStyle = color; g.globalAlpha = r() * .8;
      const dx = r() * 90 * k, dy = r() * 130 * k; g.save(); g.translate(x + dx, y + dy); g.rotate(r() * 6); const s = 1 + r() * 4; g.fillRect(-s, -s / 2, s * 2, s); g.restore(); g.globalAlpha = 1;
    }
  }
  return texture(c);
}

// 尖拱花窗：月光、鉛條與結霜
export function lancet() {
  const w = 512, h = 1024, [c, g] = canvas(w, h), r = rng(21);
  const path = (k) => { g.beginPath(); g.moveTo(k, h); g.lineTo(k, h * .36); g.quadraticCurveTo(k, h * .12, w / 2, k); g.quadraticCurveTo(w - k, h * .12, w - k, h * .36); g.lineTo(w - k, h); g.closePath(); };
  path(0); g.save(); g.clip();
  const q = g.createLinearGradient(0, 0, 0, h);
  q.addColorStop(0, '#6f9fd0'); q.addColorStop(.45, '#a9cdec'); q.addColorStop(1, '#3f6391');
  g.fillStyle = q; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(${r() > .5 ? '225,240,255' : '20,44,84'},${r() * .09})`; g.beginPath(); g.ellipse(r() * w, r() * h, 20 + r() * 110, 14 + r() * 70, r() * 3, 0, 7); g.fill(); }
  // 霜花從窗角往上長
  g.lineCap = 'round';
  for (let i = 0; i < 260; i++) {
    let x = r() * w, y = h - r() * 14, a = -Math.PI / 2 + (r() - .5) * 1.5; const edge = Math.abs(x / w - .5) * 2, len = 8 + (r() * 24) * (.35 + edge * edge * 1.5);
    g.strokeStyle = `rgba(240,248,255,${.12 + r() * .4})`; g.lineWidth = .6 + r() * 1.8; g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < len; k++) { a += (r() - .5) * .5; x += Math.cos(a) * 6; y += Math.sin(a) * 6; g.lineTo(x, y); }
    g.stroke();
  }
  g.strokeStyle = '#04060b'; g.lineWidth = 7;
  for (let k = -12; k < 22; k++) { g.beginPath(); g.moveTo(0, k * 86); g.lineTo(w, k * 86 + 300); g.moveTo(w, k * 86); g.lineTo(0, k * 86 + 300); g.stroke(); }
  g.lineWidth = 24; g.beginPath(); g.moveTo(w / 2, h * .2); g.lineTo(w / 2, h); g.moveTo(0, h * .62); g.lineTo(w, h * .62); g.stroke();
  g.beginPath(); g.arc(w / 2, h * .2, 66, 0, 7); g.stroke();
  g.restore(); g.lineWidth = 46; path(8); g.stroke();
  return texture(c);
}

// 散落書頁
export function leaf() {
  const [c, g] = canvas(256, 352), r = rng(5);
  paperGround(g, 256, 352, 4);
  g.fillStyle = 'rgba(50,30,16,.55)';
  for (let y = 40; y < 310; y += 13) g.fillRect(34, y, 188 * (r() > .82 ? r() : 1), 3);
  return texture(c);
}

// 入口巨書的內頁
export function spread(data) {
  const w = 1600, h = 1100, [c, g] = canvas(w, h);
  paperGround(g, w, h, 11);
  const s = g.createLinearGradient(w * .4, 0, w * .6, 0);
  s.addColorStop(0, 'rgba(60,34,12,0)'); s.addColorStop(.5, 'rgba(60,34,12,.5)'); s.addColorStop(1, 'rgba(60,34,12,0)');
  g.fillStyle = s; g.fillRect(0, 0, w, h);
  data.concept.slice(0, 2).forEach((q, i) => {
    const x = 90 + i * w / 2, W = w / 2 - 180;
    g.textBaseline = 'top'; g.fillStyle = '#7a1f1c'; g.font = `50px ${SERIF}`; g.fillText(q.heading, x, 90);
    g.fillStyle = 'rgba(80,46,20,.45)'; g.fillRect(x, 168, W, 2);
    g.fillStyle = '#2b1c12'; g.font = `33px ${SERIF}`;
    let y = 204; for (const l of wrap(g, q.text, W)) { if (l === null) { y += 26; continue; } g.fillText(l, x, y); y += 58; }
  });
  return texture(c);
}

export function spines() {
  const [c, g] = canvas(64, 256);
  const q = g.createLinearGradient(0, 0, 64, 0); q.addColorStop(0, '#555'); q.addColorStop(.35, '#fff'); q.addColorStop(1, '#4a4a4a');
  g.fillStyle = q; g.fillRect(0, 0, 64, 256);
  g.fillStyle = '#ffdf9a'; for (const y of [26, 34, 200, 226]) g.fillRect(4, y, 56, 3);
  g.fillStyle = 'rgba(255,214,140,.75)'; g.fillRect(16, 66, 32, 5); g.fillRect(20, 78, 24, 4);
  return texture(c);
}

// 終章的最後一頁：文字隨觀者靠近慢慢寫出
export function lastPage(lines) {
  const w = 1024, h = 1400, [c, g] = canvas(w, h), map = texture(c), total = lines.join('').length;
  let shown = -1;
  g.font = `52px ${SERIF}`; const blocks = lines.map((l) => wrap(g, l, w - 300));
  const write = (k) => {
    const nChars = Math.floor(total * Math.min(1, Math.max(0, k)));
    if (nChars === shown) return; shown = nChars;
    paperGround(g, w, h, 31, ['#fff6e2', '#e3cfa6']);
    g.textBaseline = 'top'; g.fillStyle = '#2b1c12'; g.font = `52px ${SERIF}`;
    let y = 330, left = nChars;
    for (const b of blocks) { for (const l of b) { if (left <= 0) break; g.fillText(l.slice(0, left), 150, y); left -= l.length; y += 96; } y += 90; }
    map.needsUpdate = true;
  };
  write(0);
  return { map, write };
}

export function emptyPage(name) {
  const [c, g] = canvas(600, 800);
  const q = g.createRadialGradient(300, 380, 20, 300, 400, 560); q.addColorStop(0, '#3a3225'); q.addColorStop(1, '#0c0b0c');
  g.fillStyle = q; g.fillRect(0, 0, 600, 800);
  g.textAlign = 'center'; g.fillStyle = '#c9b48a'; g.font = `40px ${SERIF}`; g.fillText('這一頁，尚未寫下', 300, 390);
  g.font = `26px ${SERIF}`; g.fillStyle = '#8d7c5e'; g.fillText(name, 300, 446);
  return texture(c);
}
