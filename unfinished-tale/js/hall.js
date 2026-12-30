// 展廳：十字形的哥德式藏書大殿。中央大廳放巨書，四個主題各占一翼，第四翼盡頭接終章
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { Geo, lit } from './geo.js';
import * as paint from './paint.js';
import { label } from './data.js';

export const HALF = 6.5;            // 翼廊半寬
export const CROSS = 9;             // 中央大廳半寬
const SPRING = 7.2, APEX = 11.4;    // 牆頂、拱尖
export const DOOR = { h: 3.3, s: 3.6, a: 6.9 };
export const WALL = 0.9; const BAY = 7;
const WARM = [1, 0.56, 0.22], LAMP = [1, 0.83, 0.62], MOON = [0.36, 0.6, 1];
const mul = (c, k) => c.map((q) => q * k);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// 尖拱輪廓（左腳 → 拱尖 → 右腳），所有輪廓點數一致，可互相縫合
const NV = 16, NA = 12, NP = 2 * (NV + NA);
function arch(h, s, a) {
  const L = [];
  for (let i = 0; i <= NV; i++) L.push([-h, s * i / NV]);
  for (let i = 1; i <= NA; i++) {
    const t = i / NA, u = 1 - t, cy = s + (a - s) * 0.7;
    L.push([u * u * -h + 2 * u * t * -h * 0.96, u * u * s + 2 * u * t * cy + t * t * a]);
  }
  const P = [...L, ...L.slice(0, -1).reverse().map(([x, y]) => [-x, y])];
  const N = P.map((_, i) => {
    const p = P[Math.max(i - 1, 0)], q = P[Math.min(i + 1, NP)], dx = q[0] - p[0], dy = q[1] - p[1], d = Math.hypot(dx, dy) || 1;
    return [dy / d, -dx / d];
  });
  let len = 0; const U = P.map((p, i) => (i ? (len += Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1])) : 0));
  return { P, N, U };
}
const NAVE = arch(HALF, SPRING, APEX); export const PORTAL = arch(DOOR.h, DOOR.s, DOOR.a); const POINT = arch(0.01, 0.01, 0.02), DOME = arch(CROSS, SPRING, 13.6);

// 沿輪廓的內面
const tunnel = (g, A, z0, z1, step, c, flip = 1) => {
  const nz = Math.max(1, Math.round(Math.abs(z1 - z0) / step));
  g.grid(NP, nz, (i, j) => { const z = z0 + (z1 - z0) * j / nz; return { p: [...A.P[i], z], n: [...A.N[i].map((q) => q * flip), 0], t: [z / 4, A.U[i] / 4], c }; });
};
// 沿輪廓的拱肋；o0/o1 為相對輪廓的內縮量
const rib = (g, A, o0, o1, z0, z1, c) => {
  const at = (i, o) => [A.P[i][0] + A.N[i][0] * o, A.P[i][1] + (i === 0 || i === NP ? 0 : A.N[i][1] * o)];
  g.grid(NP, 1, (i, j) => ({ p: [...at(i, o1), j ? z1 : z0], n: [...A.N[i], 0], t: [j * .12, A.U[i] / 4], c }));
  for (const [z, s] of [[z0, Math.sign(z0 - z1)], [z1, Math.sign(z1 - z0)]])
    g.grid(NP, 2, (i, j) => ({ p: [...at(i, o0 + (o1 - o0) * j / 2), z], n: [0, 0, s], t: [j * .06, A.U[i] / 4], c }));
};
const gable = (g, inner, z, s, c, outer = NAVE) => g.grid(NP, 16, (i, j) => {
  const k = j / 16, x = inner.P[i][0] * (1 - k) + outer.P[i][0] * k, y = inner.P[i][1] * (1 - k) + outer.P[i][1] * k;
  return { p: [x, y, z], n: [0, 0, s], t: [x / 4, y / 4], c };
});

// 牆面局部座標：原點在牆上，+z 指向中殿，+x 為觀者右手邊
export function wallMatrix(side, z) {
  return new THREE.Matrix4().makeRotationY(side < 0 ? Math.PI / 2 : -Math.PI / 2).setPosition(side * HALF, 0, z);
}

const glows = [];
const additive = (fragment, uniforms = {}) => { const m = new THREE.ShaderMaterial({
  uniforms: { uT: { value: 0 }, uC: { value: new THREE.Color(1, 1, 1) }, uI: { value: 1 }, ...uniforms },
  vertexShader: `varying vec2 vUv; varying vec3 vN, vV, vW;
    void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vec4 m=viewMatrix*w; vV=-m.xyz; vN=normalMatrix*normal; gl_Position=projectionMatrix*m; }`,
  fragmentShader: `uniform float uT,uI; uniform vec3 uC; varying vec2 vUv; varying vec3 vN,vV,vW;
    float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
    float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
    void main(){ float a; ${fragment} a*=smoothstep(1.,6.5,length(vV)); gl_FragColor=vec4(uC*uI*a,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
}); glows.push(m); return m; };

export function buildHall(data, scene, { reflection = 1024 } = {}) {
  const rand = paint.rng(1835);
  const group = new THREE.Group(); scene.add(group);
  const ticks = [], hits = [], works = [], flames = [], fades = [];

  // ---------- 材質 ----------
  const wallTex = paint.stone(3, { slabs: 8, lo: 58, hi: 138, cracks: .15 }), floorTex = paint.stone(8, { slabs: 4, lo: 30, hi: 92 });
  const mats = {
    wall: lit(new THREE.MeshStandardMaterial({ map: wallTex.map, bumpMap: wallTex.bump, bumpScale: 4, roughness: .9 }), .03, 12, true),
    floor: lit(new THREE.MeshStandardMaterial({ map: floorTex.map, bumpMap: floorTex.bump, bumpScale: 2.5, roughness: .45 }), .22, 60, true),
    gold: lit(new THREE.MeshStandardMaterial({ color: 0x9c7c4a, map: wallTex.patina, bumpMap: wallTex.patina, bumpScale: .8, metalness: 1, roughness: .34, envMapIntensity: .8 }), .8, 30),
    wood: lit(new THREE.MeshStandardMaterial({ color: 0x4a2f1f, roughness: .6 }), .1, 24),
    book: lit(new THREE.MeshStandardMaterial({ map: paint.spines(), roughness: .6 }), .12, 24),
    wax: lit(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .5, emissive: 0x2a1206 }), .1, 20),
  };
  mats.gold.envMap = null;

  const BOOK = V(0, 0, 0);

  // ---------- 平面配置 ----------
  // 每一段都用自己的局部座標建造（入口在 z=0，往 -z 延伸），再由 frame 轉到十字的對應方位
  const segs = [], stops = [];
  const frame = (yaw, out) => new THREE.Matrix4().makeRotationY(yaw).multiply(new THREE.Matrix4().makeTranslation(0, 0, -out));
  const setBase = (s, m) => { s.base = m; for (const k in s.g) s.g[k].base.copy(m); };
  const addLight = (s, ...ls) => { for (const l of ls) s.lights.push({ ...l, p: l.p.clone().applyMatrix4(s.base), d: l.d && l.d.clone().transformDirection(s.base) }); };
  const add = (yaw, out, len, tint, extra) => {
    const s = { yaw, len, z0: 0, z1: -len, tint: new THREE.Color(tint), lights: [], g: {}, bays: [], ...extra };
    for (const k in mats) { s.g[k] = new Geo(); if (k === 'wall') s.g[k].uvs = .25; }
    s.frame = frame(yaw, out); setBase(s, s.frame); segs.push(s);
    s.at = (x, y, zz) => V(x, y, zz).applyMatrix4(s.frame);
    return s;
  };
  const pro = add(0, 0, 0, '#2b4a78', { kind: 'prologue', name: '序章' });
  const YAW = [-Math.PI / 2, Math.PI, Math.PI / 2, 0]; // 自入口右手邊起順時針，第四章在正前方
  data.chapters.forEach((ch, n) => {
    const bays = [], list = ch.works;
    for (let i = 0; i < list.length; i += 2) {
      bays.push({ items: [{ w: list[i], side: -1 }, ...(i + 1 < list.length ? [{ w: list[i + 1], side: 1 }] : [])], windows: i + 1 < list.length ? [] : [1] });
      if (i + 2 < list.length) bays.push({ items: [], windows: [-1, 1] });
    }
    const s = add(YAW[n], CROSS + WALL, bays.length * BAY + 3, ch.tint, { kind: 'chapter', chapter: ch, name: `${ch.no}　${ch.name}`, bays });
    bays.forEach((b, i) => { b.z = -1.6 - BAY * (i + .5); });
  });
  const wing = segs.at(-1), epi = add(0, CROSS + WALL * 2 + wing.len, 16, '#8a7550', { kind: 'epilogue', name: '終章' });

  // 可行走範圍（世界座標的矩形）；相鄰的矩形在門洞處重疊
  const areas = [], rect = (s, x, za, zb) => { const a = s.at(-x, 0, za), b = s.at(x, 0, zb); return [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.z, b.z), Math.max(a.z, b.z)]; };
  areas.push([-CROSS + 1.2, CROSS - 1.2, -CROSS + 1.2, CROSS - 1.2]);
  for (const s of segs.slice(1)) {
    areas.push(rect(s, HALF - 1.25, -.75, s.z1 + (s === epi ? 5 : 1.3)), rect(s, DOOR.h - .5, WALL + 1.4, -.8));
    s.zone = rect(s, HALF + .5, WALL / 2, s.z1 - WALL / 2);
  }

  // ---------- 花窗、光束、書櫃 ----------
  const lancetTex = paint.lancet();
  const glass = new THREE.MeshBasicMaterial({ map: lancetTex, transparent: true, color: new THREE.Color(.95, 1.15, 1.45) });
  const beam = additive(`float e=smoothstep(0.,.3,vUv.y)*smoothstep(1.,.7,vUv.y); float n=.55+.9*ns(vec2(vUv.x*2.+uT*.03,vUv.y*7.))*ns(vec2(vUv.x*5.-uT*.05,vUv.y*3.+uT*.02)); a=e*pow(1.-vUv.x,.8)*n*smoothstep(0.,.06,vUv.x);`);
  beam.uniforms.uC.value.setRGB(.2, .42, .85); beam.uniforms.uI.value = .07;
  const pool = new THREE.MeshBasicMaterial({ map: lancetTex, color: new THREE.Color(.06, .1, .17), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const beamGeo = new Geo(), poolGeo = new Geo(), glassGeo = new Geo();
  const SLOPE = 1.35, WY = [3.05, 6.95], WW = 2.1;

  function windowBay(s, M, L = 5.4, beams = true) {
    for (const g of [beamGeo, poolGeo, glassGeo]) { g.m.copy(M); g.base.copy(s.base); }
    const quad = (g, a, b, c, d, n, uv) => g.grid(1, 1, (i, j) => ({ p: [a, b, c, d][j * 2 + i], n, t: uv[j * 2 + i] }));
    quad(glassGeo, [-WW / 2, WY[0], .04], [WW / 2, WY[0], .04], [-WW / 2, WY[1], .04], [WW / 2, WY[1], .04], [0, 0, 1], [[0, 0], [1, 0], [0, 1], [1, 1]]);
    if (beams) for (let k = 0; k < 6; k++) {
      const x = (k / 5 - .5) * WW * .84, lift = WY[1] - Math.abs(x) * .9;
      quad(beamGeo, [x, WY[0], .05], [x, 0, WY[0] * SLOPE], [x, lift, .05], [x, 0, lift * SLOPE], [1, 0, 0], [[0, 0], [1, 0], [0, 1], [1, 1]]);
    }
    if (beams) quad(poolGeo, [-WW / 2, .012, WY[0] * SLOPE], [WW / 2, .012, WY[0] * SLOPE], [-WW / 2, .012, WY[1] * SLOPE], [WW / 2, .012, WY[1] * SLOPE], [0, 1, 0], [[0, 0], [1, 0], [0, 1], [1, 1]]);
    const at = (x, y, zz) => V(x, y, zz).applyMatrix4(M);
    const dir = at(0, 0, 5 * SLOPE).sub(at(0, 5, 0)).normalize();
    addLight(s, { p: at(0, 5.6, .3), d: dir, k0: .97, k1: .86, c: mul(MOON, beams ? 26 : 9), r: 15 });
    addLight(s, { p: at(0, 5, 1.1), c: mul(MOON, 1.5), r: 6 });
    addLight(s, { p: at(0, .5, 6.4), c: mul(MOON, 1.1), r: 7 });
    // 窗框與窗台
    const w = s.g.wall; w.m.copy(M);
    for (const x of [-1, 1]) w.box(x * (WW / 2 + .1), 4.5, .1, .22, 3.1, .22, [.8, .8, .85]);
    w.box(0, WY[0] - .1, .16, WW + .7, .2, .34, [.9, .9, .95]);
    // 書櫃
    const W = s.g.wood, B = s.g.book; W.m.copy(M); B.m.copy(M);
    const H = 2.62, D = .46;
    W.box(0, H / 2, .03, L, H, .04, [.35, .35, .35], 'Z');
    for (const x of [-L / 2, -L / 6, L / 6, L / 2]) W.box(x, H / 2, D / 2, .07, H, D);
    for (let r = 0; r <= 4; r++) W.box(0, .1 + r * .62, D / 2, L, .05, D);
    W.box(0, H + .06, D / 2 + .03, L + .2, .12, D + .1); W.box(0, .06, D / 2 + .02, L + .12, .12, D + .06);
    const tones = [[.3, .05, .04], [.06, .1, .17], [.34, .25, .13], [.13, .08, .05], [.05, .11, .1], [.45, .36, .22], [.2, .03, .06]];
    for (let r = 0; r < 4; r++) for (let q = 0; q < 3; q++) {
      let x = -L / 2 + q * L / 3 + .05; const end = x + L / 3 - .1;
      while (x < end - .09) {
        if (rand() < .035) { x += .1 + rand() * .3; continue; }
        const t = Math.min(.032 + rand() * .055, end - x), h = .34 + rand() * .17, d = .26 + rand() * .1, k = .7 + rand() * .8;
        B.box(x + t / 2, .125 + r * .62 + h / 2, .05 + d / 2, t - .003, h, d, mul(tones[rand() * 7 | 0], k), 'xXYZ');
        x += t;
      }
    }
  }

  // ---------- 燭台：疊書上的蠟燭 ----------
  function candles(s, x, zz, power = 1) {
    const B = s.g.book, X = s.g.wax; let y = 0;
    const stack = 3 + (rand() * 4 | 0);
    for (let i = 0; i < stack; i++) {
      const h = .07 + rand() * .06; B.m.makeRotationY(rand() * 6).setPosition(x, y + h / 2, zz);
      B.box(0, 0, 0, .42 + rand() * .12, h, .32 + rand() * .06, [[.26, .05, .04], [.07, .1, .16], [.3, .22, .12]][rand() * 3 | 0]); y += h;
    }
    const spots = [[0, 0, y], [.34, .16, 0], [-.3, .28, 0], [.1, -.36, 0]];
    for (const [a, b, base] of spots) {
      const h = .16 + rand() * .3, r = .035 + rand() * .025; X.m.identity();
      X.cyl(x + a, base, zz + b, r * 1.1, r, h, [.5, .36, .22], 10, [1.6, .95, .45]);
      flames.push([...V(x + a, base + h + .055, zz + b).applyMatrix4(s.base).toArray(), .8 + rand() * .5]);
    }
    addLight(s, { p: V(x - Math.sign(x) * .25, y + .75, zz), c: mul(WARM, 3.4 * power), r: 7.5 });
  }

  // ---------- 作品 ----------
  const cone = additive(`float f=pow(abs(normalize(vN).z),2.2); a=f*pow(vUv.y,1.7)*(.75+.5*ns(vW.xy*1.4+uT*.06));`);
  cone.uniforms.uC.value.setRGB(1, .72, .42); cone.uniforms.uI.value = .15; cone.side = THREE.FrontSide; // 只畫外側，走進光錐時才不會蒙上灰霧
  const loader = new THREE.TextureLoader(), waiting = [];
  const contain = (r) => (r > .95 ? [Math.min(4.3, 2.9 * r), Math.min(4.3, 2.9 * r) / r] : [3.45 * r, 3.45]);

  function hang(s, item, bay) {
    const { side } = item, w = item.w.blank ? null : item.w, M = wallMatrix(side, bay.z), world = s.frame.clone().multiply(M), root = new THREE.Group();
    root.applyMatrix4(world); group.add(root);
    const work = item.w, page = `${s.chapter.name}　${String(work.no).padStart(2, '0')}`;
    const entry = { work, chapter: s.chapter, seg: s, root, matrix: world, pos: V(0, 0, 0).applyMatrix4(world), awake: 0 };
    { const e = world.elements; entry.yaw = Math.atan2(e[8], e[10]); }
    const place = (tex, ratio) => {
      const [W, H] = contain(ratio), cy = 2.5;
      Object.assign(entry, { w: W, h: H, cy });
      const mat = new THREE.MeshBasicMaterial({ map: tex });
      const art = new THREE.Mesh(new THREE.PlaneGeometry(W, H), mat); art.position.set(0, cy, .07);
      art.userData = { entry, kind: 'art' }; root.add(art); hits.push(art); entry.art = art;
      // 鎏金框：斷面沿四邊繞一圈
      const F = s.g.gold; F.m.copy(M);
      const prof = [[-.015, .075], [0, .13], [.05, .16], [.09, .12], [.13, .125], [.17, .19], [.23, .17], [.27, .07], [.27, 0]];
      for (let k = 0; k < prof.length - 1; k++) {
        const [a, d0] = prof[k], [b, d1] = prof[k + 1], sl = Math.hypot(b - a, d1 - d0), no = -(d1 - d0) / sl, nz = (b - a) / sl;
        for (const [ax, sg] of [[0, 1], [0, -1], [1, 1], [1, -1]]) F.grid(16, 1, (i, j) => {
          const o = j ? b : a, d = j ? d1 : d0, t = i / 8 - 1, X = W / 2 + o, Y = H / 2 + o;
          return ax ? { p: [t * X, cy + sg * Y, d], n: [0, sg * no, nz], t: [t * X * .5, o + sg * .3] } : { p: [sg * X, cy + t * Y, d], n: [sg * no, 0, nz], t: [o + sg * .3, t * Y * .5] };
        });
      }
      // 右下方說明小卡
      const c = paint.card(work, s.chapter, data.medium), cw = .92, chh = cw * c.aspect;
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(cw, chh), new THREE.MeshBasicMaterial({ map: c.map }));
      plate.position.set(W / 2 + .27 + .3 + cw / 2, cy - H / 2 - .27 + chh / 2, .05); plate.userData = { entry, kind: 'card' };
      root.add(plate); hits.push(plate); entry.card = plate; entry.cardSize = [cw, chh]; entry.cardMap = c.map;
      F.box(plate.position.x, plate.position.y, .022, cw + .05, chh + .05, .04);
      // 天頂投射燈與光錐
      const from = V(0, 7, 3.1), to = V(0, cy, 0), len = from.distanceTo(to) + .4;
      const light = new THREE.Mesh(new THREE.ConeGeometry(Math.max(W, H) * .62, len, 40, 1, true).translate(0, -len / 2, 0), cone);
      light.position.copy(from); light.quaternion.setFromUnitVectors(V(0, -1, 0), to.clone().sub(from).normalize()); root.add(light);
      F.cyl(0, 6.98, 3.1, .13, .06, .26, [.7, .7, .7], 14); F.cyl(0, 7.2, 3.1, .012, .012, 3.4, [.4, .4, .4], 5);
      const wp = from.clone().applyMatrix4(M), wt = to.clone().applyMatrix4(M);
      addLight(s, { p: wp, d: wt.sub(wp).normalize(), k0: .965, k1: .87, c: mul(LAMP, w ? 8.5 : 4), r: 11 });
      addLight(s, { p: V(.4, 2, 1.5).applyMatrix4(M), c: mul(LAMP, w ? .35 : .15), r: 5 });
    };
    if (!w) place(paint.emptyPage(page), .75);
    else waiting.push(loader.loadAsync(w.image).then((tex) => {
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; place(tex, tex.image.width / tex.image.height);
    }).catch(() => { work.missing = true; place(paint.emptyPage(page), .75); }));
    if (w) works.push(entry);
    s.entries = [...(s.entries || []), entry];
  }

  // ---------- 門洞 ----------
  // 目前的 base 下，門開在 z=0、朝 +z；門後厚度 WALL
  function doorway(s, i, label, y, wide) {
    const c = [1, .97, .95];
    s.g.wall.m.identity(); s.g.gold.m.identity();
    gable(s.g.wall, PORTAL, 0, 1, c, wide ? DOME : NAVE);
    tunnel(s.g.wall, PORTAL, 0, -WALL, .3, c);
    rib(s.g.gold, PORTAL, -.26, -.14, .1, 0, c); rib(s.g.gold, PORTAL, -.06, .02, .07, 0, c);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 1.95), new THREE.MeshBasicMaterial({
      map: paint.glyphs([{ text: label[0], y: 92, font: `58px ${paint.SERIF}`, track: '14px', color: '#d9b27a' }, { text: label[1], y: 250, font: `148px ${paint.SERIF}`, track: '18px' }], 1024, 384),
      transparent: true, depthWrite: false, color: new THREE.Color(1.25, 1.12, .95) }));
    sign.applyMatrix4(s.base.clone().multiply(new THREE.Matrix4().makeTranslation(0, y, .08))); group.add(sign);
    fades.push({ m: sign.material, on: (q) => q === i });
    // 隔著巨書正對這道門時，門楣會與主標題疊字，先隱去
    if (wide) { const inv = s.base.clone().invert(), q = V(0, 0, 0); ticks.push((t, cam) => { if (!cam) return; q.copy(cam).applyMatrix4(inv); if (q.z > CROSS) sign.material.opacity *= THREE.MathUtils.smoothstep(Math.abs(q.x) / (q.z - CROSS), .35, .8); }); }
    addLight(s, { p: V(0, y - .2, 1.6), c: mul(LAMP, 2.6), r: 5 });
    for (const side of [-1, 1]) candles(s, side * (DOOR.h + 1), .75, 1.1);
  }

  // ---------- 中央大廳：四面門牆、花窗與交叉拱頂 ----------
  {
    const s = pro, c = [1, .97, .95], N = 36;
    const top = (q) => { const x = -Math.abs(q), P = DOME.P; let k = NV; while (k < NP / 2 - 1 && P[k + 1][0] < x) k++; const t = (x - P[k][0]) / (P[k + 1][0] - P[k][0] || 1); return P[k][1] + (P[k + 1][1] - P[k][1]) * Math.min(1, Math.max(0, t)); };
    const slope = (q) => (top(q + .05) - top(q - .05)) / .1;
    s.g.wall.m.identity();
    s.g.wall.grid(N, N, (i, j) => {
      const x = (i / N * 2 - 1) * CROSS, z = (j / N * 2 - 1) * CROSS, ax = Math.abs(x) < Math.abs(z), dx = ax ? slope(x) : 0, dz = ax ? 0 : slope(z), l = Math.hypot(dx, dz, 1);
      return { p: [x, Math.max(top(x), top(z)), z], n: [dx / l, -1 / l, dz / l], t: [x / 4, z / 4], c };
    });
    // 對角拱肋與四角立柱
    for (const e of [1, -1]) for (const [a, b, d, n] of [[-.3, .3, .3, 0], [-.3, -.3, 0, -1], [.3, .3, 0, 1]]) s.g.wall.grid(40, 1, (i, j) => {
      const t = (i / 40 * 2 - 1) * CROSS, q = j ? b : a, w = q * .707, drop = n ? (j ? .32 : -.3) : .32;
      return { p: [t + w, top(t) - drop, e * (t - w)], n: n ? [n * .707, 0, -n * e * .707] : [0, -1, 0], t: [t / 4, j * .1], c };
    });
    for (const x of [-1, 1]) for (const z of [-1, 1]) {
      s.g.wall.cyl(x * 8.65, 0, z * 8.65, .62, .62, .7, c, 14); s.g.wall.cyl(x * 8.65, .7, z * 8.65, .4, .36, 6.3, c, 14); s.g.wall.cyl(x * 8.65, 6.9, z * 8.65, .4, .62, .4, c, 14);
    }
    s.g.floor.grid(38, 38, (i, j) => { const x = -9.5 + i * .5, z = -9.5 + j * .5; return { p: [x, 0, z], n: [0, 1, 0], t: [x / 5, z / 5], c }; });
    data.chapters.forEach((ch, n) => {
      setBase(s, frame(YAW[n], CROSS));
      doorway(s, 0, [ch.no, ch.name], 9.95, true);
      for (const x of [-6.35, 6.35]) windowBay(s, new THREE.Matrix4().makeTranslation(x, 0, 0), 3.4, n % 2 === 0);
    });
    setBase(s, s.frame);
    const tint = s.tint.toArray();
    addLight(s, { p: V(0, 10, 0), c: mul(tint, 12), r: 16 });
    for (const x of [-5, 5]) for (const z of [-5, 5]) addLight(s, { p: V(x, 2.4, z), c: mul(tint, 2.6), r: 9 });
  }

  // ---------- 四翼與終章 ----------
  segs.forEach((s, i) => {
    if (!i) return;
    const c = [1, .97, .95], tint = s.tint.toArray(), end = s === wing;
    tunnel(s.g.wall, NAVE, 0, s.z1, .45, c);
    s.g.floor.grid(26, Math.round((s.len + WALL) / .5), (a, b) => {
      const x = -HALF + a * .5, z = Math.max(WALL - b * .5, s.z1 - (end ? 0 : WALL)), w = s.at(x, 0, z); return { p: [x, 0, z], n: [0, 1, 0], t: [w.x / 5, w.z / 5], c };
    });
    // 護牆線腳
    for (const side of [-1, 1]) for (let q = 0; q > s.z1; q -= 1) {
      const l = Math.min(1, q - s.z1); s.g.wall.box(side * (HALF - .05), .16, q - l / 2, .12, .32, l, c, 'xXY'); s.g.wall.box(side * (HALF - .05), SPRING, q - l / 2, .16, .14, l, [.9, .9, .9], 'xXYy');
    }
    // 拱肋落在開間交界
    const edges = s.kind === 'chapter' ? [...s.bays.map((b) => b.z + BAY / 2), s.bays.at(-1).z - BAY / 2] : [-3, -11];
    edges.forEach((q, k) => {
      s.g.wall.m.identity();
      rib(s.g.wall, NAVE, 0, .34, q + .3, q - .3, c); rib(s.g.wall, NAVE, .34, .46, q + .13, q - .13, c);
      for (const side of [-1, 1]) {
        s.g.wall.m.identity(); s.g.wall.box(side * (HALF - .3), .35, q, .72, .7, .86, c); s.g.wall.box(side * (HALF - .27), .74, q, .62, .09, .74, c);
        if (s.kind !== 'chapter' || (k + (side > 0)) % 2 === 0) candles(s, side * (HALF - 1), q - .1, s.kind === 'epilogue' ? .7 : 1);
      }
    });
    // 環境色：拱頂與地面各一組大範圍柔光
    for (let q = -3; q > s.z1; q -= 6) addLight(s, { p: V(0, 8.6, q), c: mul(tint, 5.5), r: 11 }, { p: V(0, 2.2, q), c: mul(tint, 3.4), r: 9 });
    s.g.wall.m.identity();
    gable(s.g.wall, PORTAL, 0, -1, c);
    if (end) { setBase(s, s.frame.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, s.z1))); doorway(s, i, ['終章', '最後一頁'], 8.35, false); setBase(s, s.frame); }
    else gable(s.g.wall, POINT, s.z1, 1, c);
    // 其餘三翼以一扇端窗收尾，月光照回中央
    if (s.kind === 'chapter' && !end) windowBay(s, new THREE.Matrix4().makeTranslation(0, 0, s.z1));
    for (const b of s.bays) {
      for (const side of b.windows) windowBay(s, wallMatrix(side, b.z));
      for (const it of b.items) hang(s, it, b);
    }
  });

  // ---------- 序章：巨書與標題 ----------
  {
    const tilt = new THREE.Matrix4().makeRotationX(.2).setPosition(BOOK.x, .95, BOOK.z);
    const w = pro.g.wall; w.m.identity();
    w.box(0, .1, BOOK.z, 5.6, .2, 4.4); w.box(0, .29, BOOK.z, 4.9, .18, 3.7); w.box(0, .55, BOOK.z - .1, 3.4, .5, 2.2, [.8, .8, .8]);
    const L = pro.g.book; L.m.copy(tilt); L.box(0, -.12, 0, 4.7, .09, 3.2, [.34, .035, .03]);
    const height = (x) => .34 * Math.sin(Math.min(1, Math.abs(x) / 2.2 * 1.15) * Math.PI) ** .6 * (1 - Math.abs(x) / 2.2 * .55) + .02;
    const page = new Geo(); page.m.copy(tilt);
    page.grid(44, 6, (i, j) => { const x = (i / 44 - .5) * 4.4, e = .02, d = (height(x + e) - height(x - e)) / (2 * e), l = Math.hypot(1, d); return { p: [x, height(x), (.5 - j / 6) * 3], n: [-d / l, 1 / l, 0], t: [i / 44, j / 6] }; });
    const side = pro.g.wax; side.m.copy(tilt);
    for (const q of [1, -1]) side.grid(44, 4, (i, j) => { const x = (i / 44 - .5) * 4.4; return { p: [x, -.08 + (height(x) + .08) * j / 4, q * 1.5], n: [0, 0, q], t: [0, 0], c: j % 2 ? [.62, .5, .33] : [.4, .3, .18] }; });
    const lights = [{ p: V(0, 2.4, BOOK.z), c: mul([1, .74, .42], 4.6), r: 7 }, { p: V(0, 1.5, BOOK.z + .4), c: mul([1, .7, .38], .8), r: 4 }];
    addLight(pro, ...lights, { p: V(0, 4.6, BOOK.z - 1), c: mul([1, .7, .38], 6), r: 10 });
    const pages = page.mesh(lit(new THREE.MeshStandardMaterial({ map: paint.spread(data), roughness: .8 }), .04, 14), lights);
    pages.userData = { kind: 'book' }; group.add(pages); hits.push(pages);
    // 書縫湧出的光
    const glow = additive(`float x=abs(vUv.x-.5)*2.; float w=mix(.12,.95,vUv.y); a=smoothstep(w,0.,x)*pow(1.-vUv.y,1.6)*(.55+.75*ns(vec2(vUv.x*7.,vUv.y*3.-uT*.35)));`);
    glow.uniforms.uC.value.setRGB(1, .66, .3); glow.uniforms.uI.value = 1.1; ticks.push((t) => { glow.uniforms.uT.value = t; });
    for (const r of [0, Math.PI / 2]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(r ? 2.8 : 3.6, 3.8), glow); m.rotation.y = r; m.position.set(0, 2.85, BOOK.z); group.add(m); }
    const title = new THREE.Mesh(new THREE.PlaneGeometry(6, 2.625), new THREE.MeshBasicMaterial({
      map: paint.glyphs([{ text: data.title, y: 330, font: `400px ${paint.SERIF}`, track: '34px' }, { text: data.subtitle, y: 690, font: `98px ${paint.LATIN}`, track: '30px', color: '#e9c48c' }], 2048, 896, { dissolve: true }),
      transparent: true, depthWrite: false, color: new THREE.Color(1.5, 1.32, 1.08) }));
    title.position.set(0, 4.3, 0); group.add(title);
    // 從任何一翼回望，標題都轉向觀者
    ticks.push((t, cam) => { title.position.y = 4.3 + Math.sin(t * .5) * .05; if (cam) title.rotation.y = Math.atan2(cam.x, cam.z); });
  }

  // ---------- 終章：最後一頁 ----------
  const zEnd = epi.at(0, 0, epi.z1).z, last = paint.lastPage(data.closing);
  {
    const zc = zEnd + 2.6, g = new Geo(); g.m.makeTranslation(0, 3.35, zc);
    g.grid(16, 24, (i, j) => { const u = i / 16 - .5, w = j / 24 - .5; return { p: [u * 3.9, w * 5.33, .35 * u * u * 2 + (w > .3 ? (w - .3) ** 2 * 6 : 0)], n: [0, 0, 1], t: [i / 16, j / 24] }; });
    const m = g.mesh(new THREE.MeshBasicMaterial({ map: last.map, color: new THREE.Color(1.02, .98, .9), side: THREE.DoubleSide }), []);
    m.userData = { kind: 'last' }; group.add(m); hits.push(m);
    const halo = additive('float d=length((vUv-.5)*vec2(1.5,1.7)); a=pow(max(0.,1.-d*1.25),2.2)*(.9+.2*ns(vUv*5.+uT*.1));');
    halo.uniforms.uC.value.setRGB(1, .7, .38); halo.uniforms.uI.value = .75; ticks.push((t) => { halo.uniforms.uT.value = t; });
    const h = new THREE.Mesh(new THREE.PlaneGeometry(12, 11), halo); h.position.set(0, 3.9, zc - .4); group.add(h);
    epi.lights.push({ p: V(0, 3.4, zc + 2), c: mul([1, .78, .48], 13), r: 15 }, { p: V(0, 5, zc - 1.2), c: mul([1, .72, .4], 9), r: 11 });
  }

  // ---------- 飄散的書頁 ----------
  const nLeaf = 110, leafGeo = new THREE.PlaneGeometry(.3, .41, 6, 6);
  { const p = leafGeo.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, p.getX(i) ** 2 * 1.6 + p.getY(i) ** 3 * .9); leafGeo.computeVertexNormals(); }
  const leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshBasicMaterial({ map: paint.leaf(), side: THREE.DoubleSide }), nLeaf);
  const L = Array.from({ length: nLeaf }, (_, i) => {
    const near = i < 26, k = i / 26, k2 = .7 + rand() * .6;
    const o = near ? { x: Math.cos(k * 15) * (.9 + k * 2.6), y: 1.6 + k * 6, z: BOOK.z - .4 + Math.sin(k * 15) * (.9 + k * 1.6) } : (() => { const s = segs[1 + (rand() * 5 | 0)], p = s.at((rand() - .5) * 9, 3.6 + rand() * 4.6, -rand() * (s.len - 3)); return { x: p.x, y: p.y, z: p.z }; })();
    leaves.setColorAt(i, new THREE.Color().setRGB(...(near ? [.75, .58, .38] : [.16, .19, .25]).map((q) => q * k2)));
    return { ...o, a: rand() * 6, b: rand() * 6, s: .5 + rand() };
  });
  leaves.frustumCulled = false; group.add(leaves);
  const dummy = new THREE.Object3D();
  const drift = (t) => { L.forEach((q, i) => { dummy.position.set(q.x + Math.sin(t * .17 * q.s + q.a) * .5, q.y + Math.sin(t * .23 * q.s + q.b) * .35, q.z + Math.cos(t * .13 + q.a) * .4); dummy.rotation.set(q.a + t * .11 * q.s, q.b + t * .15, Math.sin(t * .2 + q.a)); dummy.updateMatrix(); leaves.setMatrixAt(i, dummy.matrix); }); leaves.instanceMatrix.needsUpdate = true; };
  drift(0); ticks.push(drift);

  // ---------- 火焰、浮塵與雪 ----------
  const pointMat = (vs, fs) => new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 }, uH: { value: 800 }, uCam: { value: V(0, 0, 0) } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute float seed; uniform float uT,uH; uniform vec3 uCam; varying float vS,vF; void main(){ vS=seed; ${vs} }`,
    fragmentShader: `uniform float uT; varying float vS,vF; void main(){ vec3 col; float a; vec2 q=gl_PointCoord-.5; ${fs} gl_FragColor=vec4(col*a,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  const fire = pointMat(`vF=.86+.14*sin(uT*9.+seed*40.)*sin(uT*5.3+seed*17.); vec4 m=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*m; gl_PointSize=.62*uH*projectionMatrix[1][1]*.5/-m.z;`,
    `q.y+=.06; float r=length(q); vec2 f=q*vec2(1.,1.)*vec2(20.,8.8); f.x+=sin(uT*6.+vS*30.)*.12*(-q.y+.1)*8.; f.y+=.12; f.x*=1.+max(0.,-f.y)*1.5;
     float body=smoothstep(1.,.35,length(f)); float halo=pow(max(0.,1.-r*2.1),3.4)*.42;
     col=vec3(1.,.62,.25)*halo*vF+mix(vec3(1.6,.62,.14),vec3(3.2,2.3,1.2),body)*body*vF; a=1.;`);
  const dust = pointMat(`vec3 p=position; p.y=mod(p.y-uT*(.05+seed*.14),8.4); p.x+=sin(uT*.3+seed*50.)*.4; p.xz=mod(p.xz+uT*.03-uCam.xz+13.,26.)-13.+uCam.xz;
      vec4 m=viewMatrix*vec4(p,1.); vF=smoothstep(.4,1.6,-m.z)*smoothstep(15.,5.,-m.z)*(.45+.55*sin(uT*.8+seed*60.)); gl_Position=projectionMatrix*m; gl_PointSize=clamp((.012+.03*seed*seed)*uH*projectionMatrix[1][1]*.5/-m.z,1.,8.);`,
    `a=smoothstep(.5,.05,length(q))*vF*.55; col=vS>.62?vec3(1.,.68,.34):vec3(.62,.8,1.);`);
  const points = (arr, mat) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr.flatMap((q) => q.slice(0, 3)), 3)); g.setAttribute('seed', new THREE.Float32BufferAttribute(arr.map((q) => q[3]), 1)); const p = new THREE.Points(g, mat); p.frustumCulled = false; group.add(p); };
  points(flames, fire);
  points(Array.from({ length: 1900 }, () => [rand() * 26, rand() * 8.4, rand() * 26, rand()]), dust);
  ticks.push((t, cam, h) => { for (const m of [fire, dust]) { m.uniforms.uT.value = t; m.uniforms.uH.value = h; m.uniforms.uCam.value.copy(cam); } beam.uniforms.uT.value = cone.uniforms.uT.value = t; });

  // ---------- 地面倒影 ----------
  const mirror = new Reflector(new THREE.PlaneGeometry((CROSS + WALL + wing.len) * 2, -zEnd + CROSS + WALL + wing.len), {
    textureWidth: reflection, textureHeight: reflection, clipBias: .003, multisample: 0,
    shader: {
      name: 'WetStone', uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, tRough: { value: floorTex.bump } },
      vertexShader: 'uniform mat4 textureMatrix; varying vec4 vP; varying vec3 vW; void main(){ vP=textureMatrix*vec4(position,1.); vW=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `uniform sampler2D tDiffuse,tRough; varying vec4 vP; varying vec3 vW;
        void main(){ vec2 uv=vP.xy/vP.w; float r=texture2D(tRough,vW.xz/5.).r, r2=texture2D(tRough,vW.xz/1.7+.3).r;
          vec3 e=normalize(cameraPosition-vW); float d=length(cameraPosition-vW), fr=mix(.16,.95,pow(1.-e.y,2.6));
          uv+=(vec2(r,r2)-.45)*vec2(.012,.03); vec3 c=vec3(0.); float s=0.; float k=(.004+.02*(1.-r2))*clamp(6./d,.35,1.6);
          for(int i=-4;i<=4;i++){ float w=exp(-float(i*i)*.12); c+=min(texture2D(tDiffuse,uv+vec2(float(i-(i/2)*2)*k*.35,float(i)*k)).rgb,vec3(1.6))*w; s+=w; }
          gl_FragColor=vec4(c/s*fr*smoothstep(.12,.55,r+.12)*.72,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    },
  });
  mirror.material.transparent = true; mirror.material.blending = THREE.AdditiveBlending; mirror.material.depthWrite = false;
  mirror.rotation.x = -Math.PI / 2; mirror.position.set(0, .006, (zEnd + CROSS + WALL + wing.len) / 2); mirror.renderOrder = -1; group.add(mirror);

  // ---------- 圖片到齊後合併與烘焙 ----------
  const ready = async (onProgress = () => {}) => {
    let done = 0; await Promise.all(waiting.map((p) => p.then(() => onProgress(++done / waiting.length))));
    for (const s of segs) {
      const inv = s.frame.clone().invert(), q = V(0, 0, 0);
      const ao = (x, y, z) => { q.set(x, y, z).applyMatrix4(inv); const d = s === pro ? CROSS - Math.max(Math.abs(q.x), Math.abs(q.z)) : HALF - Math.abs(q.x); return .45 + .55 * Math.min(1, y / 1.1 + Math.max(0, d) / 1.4); };
      for (const k in mats) if (s.g[k].i.length) {
        const m = s.g[k].mesh(mats[k], s.lights, k === 'wall' || k === 'floor' ? ao : undefined);
        m.receiveShadow = k !== 'gold'; m.castShadow = k === 'gold' || k === 'wax' || k === 'book'; group.add(m);
        if (k === 'floor') { m.userData = { kind: 'floor' }; hits.push(m); }
        if (k === 'wall') { m.userData = { kind: 'wall' }; hits.push(m); }
      }
      s.g = null;
    }
    group.add(glassGeo.mesh(glass, []), poolGeo.mesh(pool, []), beamGeo.mesh(beam, []));
    // 動線：序章 → 各章作品 → 終章
    stops.push({ kind: 'prologue', name: '序章', seg: 0 });
    segs.forEach((s, i) => { for (const e of s.entries || []) stops.push({ kind: 'work', entry: e, seg: i, name: label(e.work) }); });
    stops.push({ kind: 'epilogue', name: '終章', seg: segs.length - 1 });
  };

  // VR 直接輸出到頭戴裝置（沒有線性後製），疊加光會偏亮，需另外校正
  const setVR = (on) => {
    for (const m of glows) { m.userData.base ??= m.uniforms.uI.value; m.uniforms.uI.value = m.userData.base * (on ? .2 : 1); }
    pool.color.setRGB(.06, .1, .17).multiplyScalar(on ? .3 : 1);
  };
  return { setVR, glow: { beam, cone, pool, glass }, group, segs, stops, works, hits, ticks, fades, mirror, mats, last, zEnd, areas, BOOK, ready };
}

// 角色可站立的範圍：十字各區的矩形聯集，並避開巨書。from 為移動前位置，碰壁時沿牆滑行
const inside = (R, x, z) => x >= R[0] && x <= R[1] && z >= R[2] && z <= R[3];
export function constrain(hall, p, from) {
  const free = (x, z) => hall.areas.some((R) => inside(R, x, z));
  if (!free(p.x, p.z)) {
    if (from && free(p.x, from.z)) p.z = from.z;
    else if (from && free(from.x, p.z)) p.x = from.x;
    else if (from && free(from.x, from.z)) { p.x = from.x; p.z = from.z; }
    else {
      let best = 1e9, bx = 0, bz = 0;
      for (const R of hall.areas) { const x = Math.min(R[1], Math.max(R[0], p.x)), z = Math.min(R[3], Math.max(R[2], p.z)), d = Math.hypot(x - p.x, z - p.z); if (d < best) { best = d; bx = x; bz = z; } }
      p.x = bx; p.z = bz;
    }
  }
  const dx = p.x - hall.BOOK.x, dz = p.z - hall.BOOK.z || 1e-3, d = Math.hypot(dx, dz);
  if (d < 3.4) { p.x = hall.BOOK.x + dx / d * 3.4; p.z = hall.BOOK.z + dz / d * 3.4; }
  return p;
}
export const segmentAt = (hall, x, z) => Math.max(0, hall.segs.findIndex((s) => s.zone && inside(s.zone, x, z)));
