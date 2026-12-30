// 展廳陳設：自動開啟的玻璃門、懸吊海報、章節導言台、影片銀幕，以及六種氛圍
import * as THREE from 'three';
import { CROSS, DOOR, PORTAL, WALL } from './hall.js';
import { mood } from './geo.js';
import { SERIF, LATIN, texture, wrap } from './paint.js';

const make = (w, h) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); return [c, c.getContext('2d')]; };
const image = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
const cover = (g, im, x, y, w, h, top = .3) => { const k = Math.max(w / im.width, h / im.height), W = w / k, H = h / k; g.drawImage(im, (im.width - W) / 2, (im.height - H) * top, W, H, x, y, w, h); };
const basic = (o) => new THREE.MeshBasicMaterial(o);

// ---------- 氛圍 ----------
// key 燭火與投射燈　moon 窗光　amb 環境補光　surf 牆與地的底色　sky 霧與背景　fog 霧的濃度　exp 曝光　beam 光束　cone 作品光錐　chip 選單縮圖
export const MOODS = [
  { name: '燭月書庫', note: '原始設計，暖燭與藍月', key: [1, 1, 1], moon: [1, 1, 1], amb: [0, 0, 0], surf: [1, 1, 1], sky: '#060a14', fog: .019, exp: 1.12, beam: [.2, .42, .85, .07], cone: .15, glass: [.95, 1.15, 1.45], chip: ['#0a1224', '#2b2622', '#e8a45a'] },
  { name: '天窗日光', note: '晨光穿窗，石牆轉亮', key: [.8, .74, .66], moon: [4.6, 3.1, 1.9], amb: [.34, .35, .36], surf: [1.35, 1.3, 1.22], flat: .4, sky: '#3b4148', fog: .012, exp: 1.18, beam: [1, .84, .6, .1], cone: .05, glass: [2.1, 1.9, 1.6], chip: ['#dfe5ea', '#9a9184', '#fff0cc'] },
  { name: '暖金劇院', note: '琥珀燈火，鎏金反光', key: [1.75, 1.35, .82], moon: [1.9, .95, .32], amb: [.1, .055, .02], surf: [1.12, .95, .78], sky: '#140b04', fog: .016, exp: 1.12, beam: [1, .6, .22, .06], cone: .2, glass: [1.7, 1.05, .5], chip: ['#2a1607', '#7a4c1e', '#ffc56e'] },
  { name: '白牆木光', note: '素淨明亮，像當代美術館', key: [.62, .62, .62], moon: [1.5, 1.1, .85], amb: [.8, .78, .74], surf: [3.6, 3.5, 3.35], flat: .8, sky: '#8d8a84', fog: .006, exp: 1.02, beam: [.9, .85, .75, .025], cone: .02, glass: [1.9, 1.95, 2], chip: ['#f4f1ea', '#d9d2c4', '#ffffff'] },
  { name: '深紅帷幕', note: '紅光壓境，慾望與危險', key: [1.35, .6, .5], moon: [2.2, .3, .26], amb: [.07, .008, .012], surf: [1.15, .72, .72], sky: '#12030a', fog: .024, exp: 1.12, beam: [1, .16, .14, .07], cone: .13, glass: [1.7, .32, .3], chip: ['#22040a', '#6b1418', '#ff6a4a'] },
  { name: '墨黑聚光', note: '四周沉入黑暗，只留作品', key: [.3, .28, .27], moon: [.1, .12, .16], amb: [0, 0, 0], surf: [.8, .8, .85], sky: '#010102', fog: .034, exp: 1.12, beam: [.2, .3, .5, .012], cone: .3, glass: [.14, .18, .26], chip: ['#000', '#0c0c10', '#fff2d6'] },
];

export function moods(hall, scene, renderer) {
  let saved = {}; try { saved = JSON.parse(localStorage.getItem('tale.mood')) || {}; } catch {}
  const of = (i) => (MOODS[saved[i]] ? saved[i] : 0), c = new THREE.Color(), { beam, cone, pool, glass } = hall.glow;
  const pool0 = pool.color.clone();
  let first = true;
  return {
    of, set(i, n, all) { if (all) hall.segs.forEach((_, k) => { saved[k] = n; }); else saved[i] = n; try { localStorage.setItem('tale.mood', JSON.stringify(saved)); } catch {} },
    update(i, dt, vr) {
      const m = MOODS[of(i)], k = first ? 1 : Math.min(1, dt * 2.6); first = false;
      mood.uKey.value.lerp(c.setRGB(...m.key), k); mood.uMoon.value.lerp(c.setRGB(...m.moon), k); mood.uAmb.value.lerp(c.setRGB(...m.amb), k); mood.uSurf.value.lerp(c.setRGB(...m.surf), k);
      mood.uFlat.value += ((m.flat || 0) - mood.uFlat.value) * k;
      scene.fog.color.lerp(c.set(m.sky), k); scene.background.copy(scene.fog.color).multiplyScalar(.5); scene.fog.density += (m.fog - scene.fog.density) * k;
      renderer.toneMappingExposure += (m.exp - renderer.toneMappingExposure) * k; glass.color.lerp(c.setRGB(...m.glass), k);
      beam.uniforms.uC.value.lerp(c.setRGB(...m.beam.slice(0, 3)), k);
      const q = vr ? .2 : 1; beam.uniforms.uI.value += (m.beam[3] * q - beam.uniforms.uI.value) * k; cone.uniforms.uI.value += (m.cone * q - cone.uniforms.uI.value) * k;
      pool.color.lerp(c.setRGB(...m.beam.slice(0, 3)).multiplyScalar(vr ? .06 : m.beam[3] * 2.9).lerp(pool0, i < 0 ? 1 : 0), k);
    },
  };
}

// ---------- 玻璃門 ----------
function doorTexture() {
  const w = 1024, h = Math.round(w * DOOR.a / (DOOR.h * 2)), [c, g] = make(w, h), X = (x) => (x / DOOR.h + 1) * w / 2, Y = (y) => h - y / DOOR.a * h;
  const path = (k) => { g.beginPath(); PORTAL.P.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](X(x * k), Y(y * k))); g.closePath(); };
  path(1); g.save(); g.clip();
  const a = g.createLinearGradient(0, 0, w * .6, h); a.addColorStop(0, 'rgba(120,160,215,.20)'); a.addColorStop(.5, 'rgba(36,52,82,.30)'); a.addColorStop(1, 'rgba(150,170,200,.16)'); g.fillStyle = a; g.fillRect(0, 0, w, h);
  g.globalAlpha = .07; g.fillStyle = '#fff'; for (const x of [90, 330, 620, 860]) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 210, 0); g.lineTo(x + 290, 0); g.lineTo(x + 80, h); g.fill(); } g.globalAlpha = 1;
  const gold = g.createLinearGradient(0, 0, w, h); gold.addColorStop(0, '#d9b070'); gold.addColorStop(.35, '#6f4d25'); gold.addColorStop(.6, '#c89a58'); gold.addColorStop(1, '#5b3d1c');
  const line = (t, f) => { for (const [s, k, o] of [['rgba(10,6,3,.7)', t + 5, 3], [gold, t, 0]]) { g.save(); g.translate(o, o); g.strokeStyle = s; g.lineWidth = k; g.beginPath(); f(); g.stroke(); g.restore(); } };
  for (const s of [-1, 1]) for (const x of [1.15, 2.25]) line(7, () => { g.moveTo(X(s * x), h); g.lineTo(X(s * x), 0); });
  for (const y of [1.05, 2.35, 3.65]) line(7, () => { g.moveTo(0, Y(y)); g.lineTo(w, Y(y)); });
  for (const s of [-1, 1]) for (const x of [.58, 1.7]) line(6, () => { g.moveTo(X(s * (x - .56)), Y(3.65)); g.quadraticCurveTo(X(s * (x - .5)), Y(4.6), X(s * x), Y(5)); g.quadraticCurveTo(X(s * (x + .5)), Y(4.6), X(s * (x + .56)), Y(3.65)); });
  line(5, () => { g.arc(X(0), Y(5.55), 52, 0, 7); }); g.restore();
  g.lineJoin = 'round'; path(.985); g.strokeStyle = gold; g.lineWidth = 30; g.stroke();
  line(22, () => { g.moveTo(X(-.055), h); g.lineTo(X(-.055), Y(6.6)); }); line(22, () => { g.moveTo(X(.055), h); g.lineTo(X(.055), Y(6.6)); });
  g.fillStyle = gold; g.fillRect(0, h - 74, w, 74);
  for (const s of [-1, 1]) line(13, () => { g.moveTo(X(s * .3), Y(1.35)); g.lineTo(X(s * .3), Y(2.05)); });
  g.clearRect(w / 2 - 1, 0, 2, h);
  return texture(c);
}

function doors(hall) {
  const map = doorTexture(), mat = basic({ map, transparent: true, side: THREE.DoubleSide, depthWrite: false, color: new THREE.Color(.62, .6, .58) }), list = [], q = new THREE.Vector3();
  const leaf = [0, 1].map((r) => { const g = new THREE.PlaneGeometry(DOOR.h, DOOR.a).translate((r ? 1 : -1) * DOOR.h / 2, DOOR.a / 2, 0), u = g.attributes.uv; for (let i = 0; i < u.count; i++) u.setX(i, u.getX(i) / 2 + r / 2); return g; });
  hall.segs.slice(1).forEach((s) => {
    const root = new THREE.Group(); root.applyMatrix4(s.frame.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, WALL / 2))); hall.group.add(root);
    const pair = leaf.map((g) => { const m = new THREE.Mesh(g, mat); root.add(m); return m; });
    list.push({ inv: root.matrix.clone().invert(), pair, k: 0, want: 0, t: 0 });
  });
  return { list, mat, update(eye, dt) {
    for (const d of list) {
      q.copy(eye).applyMatrix4(d.inv); const near = Math.abs(q.x) < 4.6 && Math.abs(q.z) < (d.want ? 4.6 : 3.9); d.want = near ? 1 : 0;
      d.t = Math.min(1, Math.max(0, d.t + (near ? dt / .95 : -dt / 1.3))); const k = d.t * d.t * (3 - 2 * d.t);
      d.pair[0].position.x = -k * DOOR.h * .97; d.pair[1].position.x = k * DOOR.h * .97;
    }
  } };
}

// ---------- 懸吊海報、導言台、影片銀幕 ----------
async function poster(ch) {
  const w = 720, h = 1440, [c, g] = make(w, h), first = ch.works.find((q) => !q.blank), im = first && await image(first.image);
  g.fillStyle = '#0b0a0e'; g.fillRect(0, 0, w, h);
  if (im) { cover(g, im, 0, 0, w, h, .5); } else { const r = g.createRadialGradient(w / 2, h * .36, 20, w / 2, h * .36, h * .6); r.addColorStop(0, ch.tint); r.addColorStop(1, '#0b0a0e'); g.globalAlpha = .6; g.fillStyle = r; g.fillRect(0, 0, w, h); g.globalAlpha = 1; }
  const s = g.createLinearGradient(0, h * .42, 0, h); s.addColorStop(0, 'rgba(8,7,10,0)'); s.addColorStop(.42, 'rgba(8,7,10,.86)'); s.addColorStop(1, 'rgba(8,7,10,.97)'); g.fillStyle = s; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#a98049'; g.lineWidth = 5; g.strokeRect(22, 22, w - 44, h - 44);
  g.textAlign = 'center'; g.fillStyle = '#d9b27a'; g.font = `40px ${SERIF}`; g.letterSpacing = '12px'; g.fillText(ch.no, w / 2 + 6, h - 420);
  g.fillStyle = '#ffe9c6'; g.font = `96px ${SERIF}`; g.fillText(ch.name, w / 2 + 6, h - 300); g.letterSpacing = '0px';
  g.fillStyle = '#cdbf9f'; g.font = `34px ${SERIF}`; const n = ch.works.filter((q) => !q.blank).length; g.fillText(n ? `${n} 件作品` : '故事仍在書寫中', w / 2, h - 214);
  g.font = `30px ${SERIF}`; g.fillStyle = '#b79a68'; g.fillText('點選海報看本章簡介', w / 2, h - 96);
  return texture(c);
}
function standPage(ch) {
  const w = 1000, h = 720, [c, g] = make(w, h); g.fillStyle = '#d8c9a6'; g.fillRect(0, 0, w, h);
  const r = g.createRadialGradient(w / 2, h / 2, 100, w / 2, h / 2, 640); r.addColorStop(0, 'rgba(255,245,215,.4)'); r.addColorStop(1, 'rgba(90,60,25,.4)'); g.fillStyle = r; g.fillRect(0, 0, w, h);
  g.fillStyle = '#7a1f1c'; g.font = `34px ${SERIF}`; g.fillText(ch.no, 74, 110); g.fillStyle = '#21150d'; g.font = `74px ${SERIF}`; g.fillText(ch.name, 74, 200); g.fillStyle = 'rgba(70,40,20,.45)'; g.fillRect(74, 236, w - 148, 2);
  g.font = `40px ${SERIF}`; g.fillStyle = '#2b1c12'; let y = 310; for (const l of wrap(g, ch.intro || '', w - 148)) { if (l) g.fillText(l, 74, y); y += 66; }
  return texture(c);
}
export async function furnish(hall, data) {
  const V = (x, y, z) => new THREE.Vector3(x, y, z), brass = basic({ color: 0x5a4122 }), wood = basic({ color: 0x1d120b }), sway = [];
  const add = (root, geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); root.add(m); return m; };
  const box = (root, w, h, d, m, x, y, z) => add(root, new THREE.BoxGeometry(w, h, d), m, x, y, z);
  await Promise.all(data.chapters.map(async (ch, n) => {
    const s = hall.segs[n + 1]; s.chapter = ch;
    // 門邊的懸吊海報，掛在中央大廳
    const hang = new THREE.Group(); hang.applyMatrix4(s.frame.clone().multiply(new THREE.Matrix4().makeTranslation(4.75, 0, WALL + 1.5))); hall.group.add(hang);
    const pivot = new THREE.Group(); pivot.position.y = 5; hang.add(pivot);
    const p = add(pivot, new THREE.PlaneGeometry(1.45, 2.9), basic({ map: await poster(ch), color: 0xd2ccc2, side: THREE.DoubleSide }), 0, -1.5, 0); p.userData = { kind: 'poster', chapter: n };
    hall.hits.push(p); for (const y of [-.03, -2.97]) box(pivot, 1.6, .06, .06, brass, 0, y, 0); for (const x of [-.6, .6]) box(pivot, .012, 5, .012, brass, x, 2.5, 0);
    sway.push([pivot, n]);
    // 翼廊入口的導言台
    const st = new THREE.Group(); st.applyMatrix4(s.frame.clone().multiply(new THREE.Matrix4().makeTranslation(3.75, 0, -1.7)).multiply(new THREE.Matrix4().makeRotationY(-.55))); hall.group.add(st);
    box(st, .66, .06, .5, wood, 0, .03, 0); box(st, .1, 1, .1, brass, 0, .5, 0);
    const top = new THREE.Group(); top.position.set(0, 1.08, 0); top.rotation.x = -.62; st.add(top); box(top, 1.12, .84, .05, wood, 0, 0, -.03);
    const pg = add(top, new THREE.PlaneGeometry(1, .72), basic({ map: standPage(ch), color: 0xb5aa98 }), 0, 0, .002); pg.userData = { kind: 'stand', chapter: n }; hall.hits.push(pg);
    s.stand = { x: 3.75, z: -1.7 };
  }));
  // 第四章門左側的影片銀幕，入場時正對觀者
  const s = hall.segs[4], scr = new THREE.Group(); scr.applyMatrix4(s.frame.clone().multiply(new THREE.Matrix4().makeTranslation(-5.2, 0, WALL + 1.7)).multiply(new THREE.Matrix4().makeRotationY(.32))); hall.group.add(scr);
  { const [c, g] = make(1280, 720), im = await image('assets/media/tour.jpg'); g.fillStyle = '#0a0a0e'; g.fillRect(0, 0, 1280, 720); if (im) cover(g, im, 0, 0, 1280, 720, .5);
    g.fillStyle = 'rgba(5,6,10,.42)'; g.fillRect(0, 0, 1280, 720); g.fillStyle = 'rgba(8,8,12,.72)'; g.beginPath(); g.arc(640, 320, 92, 0, 7); g.fill(); g.fillStyle = '#ffe2b0'; g.beginPath(); g.moveTo(612, 268); g.lineTo(702, 320); g.lineTo(612, 372); g.fill();
    g.textAlign = 'center'; g.font = `62px ${SERIF}`; g.letterSpacing = '10px'; g.fillText('形象影片', 645, 520);
    const m = add(scr, new THREE.PlaneGeometry(2.5, 1.406), basic({ map: texture(c), color: 0xcfc8bc }), 0, 3.1, .04); m.userData = { kind: 'film' }; hall.hits.push(m); hall.screen = m;
    box(scr, 2.64, 1.55, .06, brass, 0, 3.1, 0); for (const x of [-1, 1]) box(scr, .014, 6, .014, brass, x, 6.8, 0); }
  const door = doors(hall);
  return { doors: door, update(t, eye, dt) { door.update(eye, dt); for (const [g, n] of sway) { g.rotation.z = Math.sin(t * .5 + n) * .008; g.rotation.x = Math.sin(t * .37 + n * 2) * .012; } } };
}
