// 人像去背：在 Web Worker 裡執行一個小型分割模型。照片只在觀眾自己的裝置上處理，不會上傳
import { input, ops, consts, data } from './segment-model.js';

const N = 256;
function weights() {
  const raw = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), half = new Uint16Array(raw.buffer), out = {};
  const f = (h) => { const s = h >> 15 ? -1 : 1, e = h >> 10 & 31, m = h & 1023; return e ? s * 2 ** (e - 15) * (1 + m / 1024) : s * m * 2 ** -24; };
  for (const k in consts) { const [at, shape] = consts[k]; const n = shape.reduce((a, b) => a * b, 1); out[k] = { shape, d: Float32Array.from(half.subarray(at, at + n), f) }; }
  return out;
}
const W = weights();
const act = (d, a) => { if (a) for (let i = 0; i < d.length; i++) d[i] = Math.max(0, a === 3 ? Math.min(6, d[i]) : d[i]); };
const same = (n, k, s) => { const o = Math.ceil(n / s); return [o, Math.max(0, (o - 1) * s + k - n) >> 1]; };

const run = {
  conv(x, w, b, s, a) {
    const { n, c, d } = x, [oc, k] = w.shape, [m, pad] = same(n, k, s), out = new Float32Array(m * m * oc), q = w.d;
    for (let y = 0; y < m; y++) for (let i = 0; i < m; i++) for (let o = 0; o < oc; o++) {
      let t = b.d[o];
      for (let v = 0; v < k; v++) { const Y = y * s + v - pad; if (Y < 0 || Y >= n) continue;
        for (let u = 0; u < k; u++) { const X = i * s + u - pad; if (X < 0 || X >= n) continue;
          let p = (Y * n + X) * c, r = ((o * k + v) * k + u) * c; for (const e = p + c; p < e;) t += d[p++] * q[r++]; } }
      out[(y * m + i) * oc + o] = t;
    }
    act(out, a); return { n: m, c: oc, d: out };
  },
  depth(x, w, b, s, a) {
    const { n, c, d } = x, k = w.shape[1], [m, pad] = same(n, k, s), out = new Float32Array(m * m * c), q = w.d;
    for (let y = 0; y < m; y++) for (let i = 0; i < m; i++) {
      const at = (y * m + i) * c; for (let o = 0; o < c; o++) out[at + o] = b.d[o];
      for (let v = 0; v < k; v++) { const Y = y * s + v - pad; if (Y < 0 || Y >= n) continue;
        for (let u = 0; u < k; u++) { const X = i * s + u - pad; if (X < 0 || X >= n) continue;
          const p = (Y * n + X) * c, r = (v * k + u) * c; for (let o = 0; o < c; o++) out[at + o] += d[p + o] * q[r + o]; } }
    }
    act(out, a); return { n: m, c, d: out };
  },
  // 2×2、步幅 2 的轉置卷積
  up2(x, w, b) {
    const { n, c, d } = x, m = n * 2, out = new Float32Array(m * m);
    for (let y = 0; y < m; y++) for (let i = 0; i < m; i++) { let t = b.d[0]; const p = ((y >> 1) * n + (i >> 1)) * c, r = ((y & 1) * 2 + (i & 1)) * c; for (let o = 0; o < c; o++) t += d[p + o] * w.d[r + o]; out[y * m + i] = t; }
    return { n: m, c: 1, d: out };
  },
  size(x, m, corners, half) {
    const { n, c, d } = x, out = new Float32Array(m * m * c), k = corners ? (n - 1) / (m - 1) : n / m;
    const at = (i) => { const f = Math.max(0, half ? (i + .5) * k - .5 : i * k), a = Math.min(n - 1, Math.floor(f)); return [a, Math.min(n - 1, a + 1), f - a]; };
    for (let y = 0; y < m; y++) { const [y0, y1, v] = at(y); for (let i = 0; i < m; i++) { const [x0, x1, u] = at(i);
      for (let o = 0; o < c; o++) { const g = (Y, X) => d[(Y * n + X) * c + o]; out[(y * m + i) * c + o] = (g(y0, x0) * (1 - u) + g(y0, x1) * u) * (1 - v) + (g(y1, x0) * (1 - u) + g(y1, x1) * u) * v; } } }
    return { n: m, c, d: out };
  },
  mean(x) { const out = new Float32Array(x.c), t = x.n * x.n; for (let i = 0; i < x.d.length; i++) out[i % x.c] += x.d[i] / t; return { n: 1, c: x.c, d: out }; },
  add(a, b) { return { ...a, d: a.d.map((q, i) => q + b.d[i]) }; },
  mul(a, b) { return { ...a, d: a.d.map((q, i) => q * b.d[b.n === 1 ? i % b.c : i]) }; },
  relu(x) { return { ...x, d: x.d.map((q) => Math.max(0, q)) }; },
  swish(x) { return { ...x, d: x.d.map((q) => q * Math.min(6, Math.max(0, q + 3)) / 6) }; },
  sigmoid(x) { return { ...x, d: x.d.map((q) => 1 / (1 + Math.exp(-q))) }; },
};

// rgb：256×256×3，0–1。回傳 256×256 的人物機率
export function segment(rgb) {
  const T = { [input]: { n: N, c: 3, d: rgb } }; let last;
  for (const [k, ...q] of ops) {
    if (k === 'conv' || k === 'depth') { const [x, w, b, o, s, a] = q; last = T[o] = run[k](T[x], W[w], W[b], s, a); }
    else if (k === 'up2') { const [x, w, b, o] = q; last = T[o] = run.up2(T[x], W[w], W[b]); }
    else if (k === 'size') { const [x, o, ...r] = q; last = T[o] = run.size(T[x], ...r); }
    else if (k === 'add' || k === 'mul') { const [a, b, o] = q; last = T[o] = run[k](T[a], T[b]); }
    else { const [x, o] = q; last = T[o] = run[k](T[x]); }
  }
  return last.d;
}
if (typeof WorkerGlobalScope !== 'undefined') self.onmessage = (e) => { const m = segment(e.data); self.postMessage(m, [m.buffer]); };
