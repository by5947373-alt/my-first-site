import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import data from './data.js';
import { buildHall, constrain, segmentAt } from './hall.js';
import { setupXR } from './xr.js';
import { furnish, moods } from './stage.js';
import { sound, script } from './audio.js';
import { studio } from './studio.js';
import { controls, lobby } from './ui.js';

const $ = (id) => document.getElementById(id), body = document.body, canvas = $('stage');
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches, touch = matchMedia('(pointer:coarse)').matches;
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
const paras = (box, text) => text.split('\n').forEach((t) => box.append(el('p', t)));

$('tagline').textContent = data.tagline;
const audio = sound(), { cinema, leave } = lobby(audio);

let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); } catch { flat(); }
if (renderer) start();

// 沒有 WebGL 時仍可閱讀全部作品
function flat() {
  document.documentElement.classList.add('flat'); body.classList.remove('loading');
  const m = el('main'); m.append(el('h2', `《${data.title}》${data.subtitle}`), el('p', '你的瀏覽器無法顯示 3D 展廳，以下是平面版。'));
  for (const c of data.chapters) for (const w of c.works.filter((q) => !q.blank)) { const i = el('img'); i.src = w.image; i.alt = w.title; m.append(i, el('h3', `${c.name}｜${w.title}`)); paras(m, w.description); }
  body.append(m);
}

async function start() {
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x03050a); scene.fog = new THREE.FogExp2(0x060a14, .019);
  const camera = new THREE.PerspectiveCamera(56, 1, .08, 120); camera.rotation.order = 'YXZ';
  const rig = new THREE.Group(); rig.add(camera); scene.add(rig);

  // 字型就緒後才繪製說明卡與標題
  const all = JSON.stringify(data) + '序章終章最後一頁這尚未寫下的說明暫擬本章故事仍在書寫中｜　件作品點選海報看簡介形象影片';
  await Promise.race([Promise.all([document.fonts.load("40px 'Tale Serif'", all), document.fonts.load("40px 'Fell'"), document.fonts.load("italic 40px 'Fell'")]).catch(() => {}), new Promise((r) => setTimeout(r, 9000))]);
  $('bar').style.transform = 'scaleX(.3)';
  await new Promise((r) => setTimeout(r, 30));

  const hall = buildHall(data, scene, { reflection: touch ? 512 : 1024 });
  await hall.ready((k) => { $('bar').style.transform = `scaleX(${.3 + k * .6})`; });
  const stage = await furnish(hall, data), mood = moods(hall, scene, renderer);

  // 金屬需要可反射的環境：一間只有燭光與月光的小房間
  { const env = new THREE.Scene(); env.background = new THREE.Color(0x05070c);
    const b = (x, y, z, w, h, d, c, k) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(...c).multiplyScalar(k) })); m.position.set(x, y, z); env.add(m); };
    b(0, 6, 0, 3, .2, 6, [1, .7, .4], 7); b(-6, 1, 2, .2, 4, 2, [.3, .55, 1], 4); b(6, 0, -2, .2, 3, 2, [1, .55, .25], 4); b(0, -4, 0, 9, .2, 9, [.3, .2, .12], .5);
    const p = new THREE.PMREMGenerator(renderer); hall.mats.gold.envMap = p.fromScene(env, .05).texture; hall.mats.gold.needsUpdate = true; p.dispose(); }

  // 會隨觀者醒來的即時燈：照亮最近的作品並投下畫框的影子
  const spot = new THREE.SpotLight(0xffd6a6, 0, 13, .4, .95, 1.6);
  spot.castShadow = true; spot.shadow.mapSize.set(1024, 1024); spot.shadow.bias = -.0006; spot.shadow.normalBias = .02; spot.shadow.radius = 5; spot.shadow.camera.near = 1;
  scene.add(spot, spot.target);
  const lantern = new THREE.PointLight(0xff9a4a, 2.2, 7, 1.7); scene.add(lantern);
  scene.add(new THREE.HemisphereLight(0x2c4670, 0x1c130c, .32));

  // ---------- 後製 ----------
  // Quest 瀏覽器會在每次 resolve 後丟棄多重取樣緩衝，光暈疊加時底圖就不見了，因此在那裡不用 MSAA
  const samples = navigator.userAgent.includes('OculusBrowser') ? 0 : touch ? 2 : 4;
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples }));
  const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), .5, .75, .92);
  // 燭光擦過牆面時會出現單點極亮的像素，光暈會把它抹成整片白霧，因此取樣前先限制亮度
  { const m = bloom.materialHighPassFilter; m.fragmentShader = m.fragmentShader.replace('65504.0', '6.0'); }
  const film = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uT: { value: 0 } },
    vertexShader: 'varying vec2 u; void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: 'uniform sampler2D tDiffuse; uniform float uT; varying vec2 u; void main(){ vec3 c=texture2D(tDiffuse,u).rgb; vec2 q=u-.5; c*=1.-dot(q,q)*.85; float g=fract(sin(dot(gl_FragCoord.xy+fract(uT)*61.,vec2(12.9898,78.233)))*43758.5); c+=(g-.5)*.022; gl_FragColor=vec4(c,1.);}' });
  composer.addPass(new RenderPass(scene, camera)); composer.addPass(bloom); composer.addPass(new OutputPass()); composer.addPass(film);

  let busy = false, W = 1, H = 1, scale = Math.min(devicePixelRatio, touch ? 1.5 : 1.75);
  const portrait = () => W / H < .8;
  function resize() {
    if (renderer.xr.isPresenting) return;
    W = innerWidth; H = innerHeight; renderer.setPixelRatio(scale); renderer.setSize(W, H, false);
    composer.setPixelRatio(scale); composer.setSize(W, H);
    camera.aspect = W / H; camera.fov = portrait() ? 72 : 56; camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize); resize();

  // ---------- 觀者 ----------
  const EYE = 1.62;
  const me = { x: 0, z: 9.4, y: 1.9, yaw: 0, pitch: .1, goal: null, walk: null, shift: [0, 0], want: [0, 0] };
  const pose = () => { rig.position.set(me.x, 0, me.z); rig.rotation.y = me.yaw; camera.position.set(0, me.y, 0); camera.rotation.set(me.pitch, 0, 0); };
  if (portrait()) me.pitch = .06;
  const landing = location.hash; let open = null, entered = false, stop = 0, seg = -1, chapterTimer;

  // 站在作品前，讓畫作與小卡同時入鏡
  function viewOf(e) {
    const side = panelRoom(), aw = (W - side[0]) / H, tan = Math.tan(camera.fov * Math.PI / 360), withCard = !open;
    const w = e.w + .8 + (withCard ? e.cardSize[0] * 2 + .7 : 0), h = (e.h + 1.5) / (1 - side[1] / H);
    const d = Math.min(9.6, Math.max(h / 2 / tan, w / 2 / (tan * aw)));
    const p = new THREE.Vector3(withCard && portrait() ? .5 : 0, 0, d).applyMatrix4(e.matrix);
    return { x: p.x, z: p.z, y: e.cy - (open ? .05 : .3), yaw: e.yaw, pitch: 0 };
  }
  const panelRoom = () => (!open ? [0, 0] : innerWidth <= 760 ? [0, H * .52] : [Math.min(440, W * .4), 0]);
  const viewStop = (s) => {
    if (s.kind === 'work') return viewOf(s.entry);
    if (s.kind === 'prologue') return { x: 0, z: 9.2, y: EYE, yaw: 0, pitch: .12 };
    return { x: 0, z: hall.zEnd + 10.2, y: EYE, yaw: 0, pitch: .13 };
  };
  const near = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d; };

  function glide(v, time) {
    const d = Math.hypot(v.x - me.x, v.z - me.z);
    me.walk = null; me.goal = { a: { ...me }, b: { ...v, yaw: near(me.yaw, v.yaw) }, t: 0, T: calm ? .01 : time || Math.min(3.2, .9 + d * .16) };
  }
  function place(v) { Object.assign(me, v); me.goal = me.walk = null; }
  let turning = false;
  function travel(v, target) {
    if (turning) return;
    const far = target === 0 && Math.hypot(v.x - me.x, v.z - me.z) > 6; // 中央大廳：別從巨書中間穿過
    if (segmentAt(hall, me.x, me.z) === target && !far) return glide(v);
    turning = true; $('turn').classList.add('go');
    setTimeout(() => place(v), calm ? 420 : 750); setTimeout(() => { $('turn').classList.remove('go'); turning = false; }, calm ? 900 : 1500);
  }
  function go(i, keep) {
    if (turning) return; audio.stop();
    stop = (i + hall.stops.length) % hall.stops.length; const s = hall.stops[stop];
    if (open && s.kind === 'work' && keep) { show(s.entry); travel(viewOf(s.entry), s.seg); }
    else { shut(); travel(viewStop(s), s.seg); }
    here();
  }
  function here() {
    const s = hall.stops[stop]; $('here').textContent = s.name;
    document.querySelectorAll('#list button').forEach((b) => (+b.dataset.i === stop ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
    if (entered) mark(s);
  }

  // 網址捷徑：#work-05、#chapter-2、#book、#finale 可直接分享
  const slug = (s) => (s.kind === 'work' ? `work-${String(s.entry.work.no).padStart(2, '0')}` : s.kind === 'epilogue' ? 'finale' : 'book');
  let marked = '';
  function mark(s) { if (location.hash === '#debug') return; marked = typeof s === 'string' ? s : slug(s); try { history.replaceState(null, '', '#' + marked); } catch {} }
  function toChapter(n) { const i = n + 1, s = hall.segs[i], p = s.at(0, 0, -.9); shut(); stop = hall.stops.findIndex((q) => q.seg === i); travel({ x: p.x, z: p.z, y: EYE, yaw: s.yaw, pitch: .08 }, i); here(); mark(`chapter-${i}`); }
  const toWork = (w) => { const i = hall.stops.findIndex((q) => q.entry?.work === w); if (i >= 0) go(i); };
  function jump(h) {
    const c = /^#chapter-(\d)$/.exec(h); if (c && data.chapters[c[1] - 1]) { toChapter(c[1] - 1); return true; }
    const i = hall.stops.findIndex((q) => '#' + slug(q) === h); if (i >= 0) go(i); return i >= 0;
  }
  addEventListener('hashchange', () => { if (entered && location.hash !== '#' + marked) jump(location.hash); });

  // 自由行走時，導覽列跟著目前位置
  function follow(i, e) {
    const s = hall.stops[stop]; if (s.seg === i && (s.kind !== 'work' || !e || s.entry === e)) return;
    const n = hall.stops.findIndex((q) => q.seg === i && (q.kind !== 'work' || !e || q.entry === e)); if (n >= 0 && n !== stop) { stop = n; here(); }
  }

  // ---------- 說明頁 ----------
  function panel(fill) {
    const t = $('text'); t.replaceChildren(); fill(t); $('page').inert = false; $('page').classList.add('on'); body.classList.add('reading'); $('page').scrollTop = 0; drawer(false); t.focus({ preventScroll: true });
  }
  function show(e) {
    open = e;
    panel((t) => {
      t.append(el('p', `${e.chapter.no}　${e.chapter.name}`, 'ch'), el('h2', e.work.title)); t.append(el('p', e.work.source || '', 'src'));
      paras(t, e.work.description);
      if (!e.work.blank) {
        const v = el('button', '聽解說', 'solid'), p = el('button', '與作品合照', 'line'), z = el('button', '放大欣賞', 'line'), a = el('div', '', 'acts');
        v.dataset.voice = e.work.id; v.dataset.idle = '聽解說'; v.onclick = () => audio.play(e.work.id); p.onclick = () => figure.open(e); z.onclick = () => ui.zoom(e.work); a.append(v, p, z); t.append(a);
      }
      if (e.work.draft) t.append(el('p', `${data.medium}　｜　說明暫擬`, 'note')); else if (!e.work.blank) t.append(el('p', data.medium, 'note'));
      if (e.work.missing) t.append(el('p', '這幅作品的圖片沒有載入成功，請重新整理頁面。', 'note'));
      const n = el('div', '', 'turns'), l = el('button', '‹ 上一件'), q = el('button', '下一件 ›'); l.onclick = () => near2(-1); q.onclick = () => near2(1); n.append(l, q); t.append(n);
    });
  }
  const near2 = (d) => { const L = hall.stops.map((q, i) => i).filter((i) => hall.stops[i].kind === 'work'), k = L.indexOf(stop); go(L[(k + d + L.length) % L.length], true); };
  function shut(back) {
    if (!$('page').classList.contains('on')) return;
    const was = open; open = null; audio.stop(); $('page').classList.remove('on'); body.classList.remove('reading'); $('page').inert = true;
    if (back && was && was !== true) glide(viewOf(was), .9); canvas.focus?.();
  }
  const about = () => { open = true; panel((t) => { t.append(el('h2', `《${data.title}》`)); const e = el('em', data.subtitle); e.lang = 'en'; t.append(e); if (data.artist) t.append(el('p', data.artist, 'ch')); for (const c of data.concept) { t.append(el('h3', c.heading)); paras(t, c.text); } }); };
  const help = () => { open = true; panel((t) => {
    t.append(el('h2', '操作說明'), el('em', 'How to wander')); const dl = el('dl');
    for (const [a, b] of [
      ['行走', touch ? '推左邊的「行走」搖桿，或點地面走過去' : 'W A S D、左邊的「行走」搖桿，或點地面走過去'],
      ['環視', touch ? '單指拖曳畫面，或推右邊的「環視」搖桿' : '按住滑鼠拖曳、方向鍵，或右邊的「環視」搖桿'],
      ['進出展區', '走近玻璃門會自動打開，離開後自動關上。點門邊的海報可先看主題簡介'],
      ['看作品', '點畫作或右下方的小卡，開啟創作說明，也可以聽解說、放大欣賞、拍合照'],
      ['找作品', '從下方目錄搜尋作品、主題或童話名稱，箭頭可前往上一站、下一站'],
      ['視角', '直接轉向左牆、右牆、端窗或各展區入口'],
      ['我的人物', '選一張單人照，自動去背後就能以自己的身影逛展，並與作品合照。照片只在你的裝置上處理，不會上傳，重新整理後即清除'],
      ['氛圍', '六種燈光，每個空間可以不同，也能套用到全館'],
      ['語音導覽', '每件作品與主題都有解說，播放時音樂會自動變小。也可改用裝置朗讀'],
      ['形象影片', '點大廳的銀幕或上方按鈕播放，隨時可以略過'],
      ['VR', '用 VR 頭戴裝置的瀏覽器開啟本頁，選「進入 VR」。扣扳機指向地面可移動，指向作品可閱讀並聽解說；左搖桿行走，右搖桿轉身']]) dl.append(el('dt', a), el('dd', b));
    t.append(dl); }); };
  function drawer(on) { $('contents').classList.toggle('on', on); $('contents').inert = !on; $('index').setAttribute('aria-expanded', on); if (on) { ui.pop(); if (!touch) $('find').focus(); else $('contents').querySelector('.close').focus(); } }

  // 目錄
  hall.segs.forEach((s, si) => {
    const first = hall.stops.findIndex((q) => q.seg === si), b = el('button', s.name, 'c'); b.dataset.i = s.kind === 'chapter' ? -1 : first; b.dataset.t = s.name;
    b.onclick = () => { drawer(false); if (s.kind === 'chapter') ui.chapter(si - 1); else go(first); };
    $('list').append(b);
    hall.stops.forEach((q, i) => {
      if (q.seg !== si || q.kind !== 'work') return; const k = q.entry.work, w = el('button', '', 'w' + (k.blank ? ' none' : '')), t = el('span', q.name); w.dataset.i = i; w.dataset.t = `${q.name} ${k.source || ''} ${k.description}`;
      if (k.blank) w.append(el('i')); else { const m = el('img'); m.src = k.image; m.alt = ''; m.loading = 'lazy'; w.append(m); t.append(el('small', k.source)); }
      w.append(t); w.onclick = () => { drawer(false); go(i); }; $('list').append(w);
    });
  });

  // ---------- 操作 ----------
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(), keys = new Set();
  const pick = (x, y) => {
    ptr.set(x / W * 2 - 1, 1 - y / H * 2);
    ray.setFromCamera(ptr, camera); return ray.intersectObjects(hall.hits, false)[0];
  };
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { if (!entered || down) return; down = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: false }; try { canvas.setPointerCapture(e.pointerId); } catch {} });
  canvas.addEventListener('pointermove', (e) => {
    if (!entered) return;
    if (!down) { if (e.pointerType === 'mouse') { const h = pick(e.clientX, e.clientY); canvas.classList.toggle('hot', !!h && !['floor', 'wall'].includes(h.object.userData.kind)); } return; }
    if (e.pointerId !== down.id) return;
    if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 7) { down.moved = true; canvas.classList.add('drag'); me.goal = null; }
    if (down.moved) { const k = camera.fov * Math.PI / 180 / H * 1.25; me.yaw += (e.clientX - down.lx) * k; me.pitch = Math.max(-1.2, Math.min(1.3, me.pitch + (e.clientY - down.ly) * k)); }
    down.lx = e.clientX; down.ly = e.clientY;
  });
  const up = (e) => {
    if (!down || e.pointerId !== down.id) return; const tap = !down.moved && e.type === 'pointerup'; down = null; canvas.classList.remove('drag'); if (!tap) return;
    if ($('contents').classList.contains('on')) return drawer(false);
    if (ui.popped()) return ui.pop();
    const h = pick(e.clientX, e.clientY); if (h) act(h);
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  function act(h) {
    const u = h.object.userData;
    if (u.entry) { const i = hall.stops.findIndex((s) => s.entry === u.entry); stop = i; show(u.entry); travel(viewOf(u.entry), hall.stops[i].seg); here(); }
    else if (u.kind === 'book') about();
    else if (u.kind === 'poster' || u.kind === 'stand') { shut(); ui.chapter(u.chapter); }
    else if (u.kind === 'film') { shut(); cinema(); }
    else if (u.kind === 'last') go(hall.stops.length - 1);
    else if (u.kind === 'floor') { shut(); me.goal = null; me.walk = { x: h.point.x, z: h.point.z, stuck: 0 }; }
    else shut();
  }
  const LOOK = { KeyQ: [1, 0], KeyE: [-1, 0], ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  const MOVE = { KeyW: [0, -1], KeyS: [0, 1], KeyA: [-1, 0], KeyD: [1, 0] };
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !entered || document.querySelector('dialog[open]') || /^(INPUT|SELECT)$/.test(document.activeElement?.tagName)) { if (e.code === 'Escape' && $('contents').classList.contains('on')) drawer(false); return; }
    if (e.code === 'Escape') { if (ui.popped()) return ui.pop(); if ($('contents').classList.contains('on')) { drawer(false); $('index').focus(); } else shut(true); return; }
    if ($('page').contains(document.activeElement) && e.code.startsWith('Arrow')) return;
    if ($('contents').contains(document.activeElement)) return;
    if (MOVE[e.code] || LOOK[e.code]) { keys.add(e.code); e.preventDefault(); if (MOVE[e.code]) shut(); me.goal = me.walk = null; }
  });
  addEventListener('keyup', (e) => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
  $('prev').onclick = () => go(stop - 1, true); $('next').onclick = () => go(stop + 1, true);
  $('index').onclick = () => { const on = !$('contents').classList.contains('on'); if (on) shut(); drawer(on); };
  $('contents').querySelector('.close').onclick = () => { drawer(false); $('index').focus(); }; $('page').querySelector('.close').onclick = () => shut(true);

  // ---------- 功能介面 ----------
  const side = (i, a) => { const s = hall.segs[i], z = s.z1 / 2, p = s.at(a * -3.2, 0, z); return { x: p.x, z: p.z, y: EYE, yaw: s.yaw - a * Math.PI / 2, pitch: .06 }; };
  function views() {
    if (!seg || seg < 0) return [
      ...data.chapters.map((c, n) => [`${c.no}　${c.name}入口`, () => { const s = hall.segs[n + 1], p = s.at(0, 0, 5.1); glide({ x: p.x, z: p.z, y: EYE, yaw: s.yaw, pitch: .12 }); }]),
      ['巨書與展名', () => go(0)], ['閱讀完整理念', about], ['形象影片銀幕', () => { const p = hall.segs[4].at(-4, 0, 6.6); glide({ x: p.x, z: p.z, y: EYE, yaw: .1, pitch: .16 }); }], ['看拱頂', () => glide({ x: 0, z: 6.4, y: EYE, yaw: 0, pitch: .85 })]];
    const s = hall.segs[seg], at = (x, z, turn, pitch = .06) => { const p = s.at(x, 0, z); return { x: p.x, z: p.z, y: EYE, yaw: s.yaw + turn, pitch }; };
    const out = ['回看中央大廳', () => glide(at(0, s.z1 + 6, Math.PI, .08))], home = ['返回中央大廳', () => go(0)];
    if (s.kind !== 'chapter') return [['最後一頁', () => go(hall.stops.length - 1)], out, home];
    return [['左牆', () => glide(side(seg, -1))], ['正前方', () => glide(at(0, -1, 0, .1))], ['右牆', () => glide(side(seg, 1))], out, ['主題簡介', () => ui.chapter(seg - 1)], home];
  }
  // 合照：借用展廳的攝影機，讓人物站在畫作旁
  function shoot(e, a, w, h, target) {
    const keep = { ...me }, k = scale, ratio = composer._pixelRatio, vis = hall.mirror.visible; busy = true;
    const p = new THREE.Vector3(a * .45, 0, 6.6).applyMatrix4(e.matrix); Object.assign(me, { x: p.x, z: p.z, y: 2.05, yaw: e.yaw, pitch: -.035 }); pose(); camera.clearViewOffset();
    renderer.setPixelRatio(1); renderer.setSize(w, h, false); composer.setPixelRatio(1); composer.setSize(w, h); camera.aspect = w / h; camera.fov = 46; camera.updateProjectionMatrix(); rig.updateMatrixWorld(true); camera.getWorldPosition(eye);
    spot.position.set(.9, 7, 3.4).applyMatrix4(e.matrix); spot.target.position.set(.35, 2.2, 0).applyMatrix4(e.matrix); spot.target.updateMatrixWorld(); spot.intensity = 48; e.art.material.color.setScalar(.98); e.card.material.color.setScalar(.82);
    for (const f of hall.fades) f.m.opacity = 0; mood.update(hall.segs.findIndex((s) => s.entries?.includes(e)), 9);
    for (const f of hall.ticks) f(T, eye, h); composer.render(0); target.getContext('2d').drawImage(canvas, 0, 0, target.width, target.height);
    Object.assign(me, keep); scale = k; hall.mirror.visible = vis; busy = false; lit = null; power = 0; resize(); pose();
  }
  const figure = studio({ scene, data, shoot, allowed: (x, z) => { const p = constrain(hall, new THREE.Vector3(x, 0, z), null); return Math.hypot(p.x - x, p.z - z) < .05; }, onWalk: (on, closed) => { $('tMe').classList.toggle('live', on); if (on && !closed) shut(); } });
  const ui = controls({ hall, audio, mood, script, cinema, help, go, shut, toWork, toChapter, views, studio: figure, seg: () => Math.max(0, seg), take: () => { shut(); me.goal = me.walk = null; },
    current: () => { const s = hall.stops[stop]; return s.kind === 'work' && !s.entry.work.blank ? s.entry.work.id : s.kind === 'epilogue' ? 'finale' : seg > 0 && seg <= data.chapters.length ? `chapter-${seg}` : 'prologue'; },
    visit: (id) => { const it = script.find((q) => q.id === id); if (it.work) toWork(it.work); else if (it.chapter) toChapter(data.chapters.indexOf(it.chapter)); else go(id === 'finale' ? hall.stops.length - 1 : 0); } });
  const spotted = () => hall.stops[stop].entry;
  $('fRead').onclick = () => { const e = spotted(); show(e); glide(viewOf(e), 1); }; $('fVoice').onclick = () => audio.play(spotted().work.id); $('fVoice').dataset.voice = ''; $('fVoice').dataset.idle = '聽解說'; $('fPhoto').onclick = () => figure.open(spotted());

  function enter() {
    if (entered) return; entered = true; leave(); audio.start(); body.classList.add('in'); $('dock').hidden = $('top').hidden = false; here(); if (!jump(landing)) glide(viewStop(hall.stops[0]), 2.4);
  }
  $('enter').onclick = enter;

  function announce(i) {
    if (i === seg) return; const first = seg < 0; seg = i; if (first || !entered) return;
    const c = $('chapter'); c.textContent = hall.segs[i].name; c.classList.add('on'); clearTimeout(chapterTimer); chapterTimer = setTimeout(() => c.classList.remove('on'), 2600);
  }

  // ---------- 每一格 ----------
  const xr = setupXR({ renderer, scene, camera, rig, hall, me, $, enter, audio, chapters: data.chapters, onEnd: () => { resize(); pose(); } });
  const eye = new THREE.Vector3(), step = new THREE.Vector3(), from = new THREE.Vector3(), flame = new THREE.Vector3();
  const lamps = hall.segs.flatMap((s) => s.lights.filter((l) => l.c[2] / l.c[0] < .3 && l.p.y < 2).map((l) => l.p));
  let lit = null, power = 0, T = 0, last = performance.now(), slow = 0, frames = 0, spent = 0, tier = 0, epiloge = 0;

  let moving = false;
  function move(dt) {
    moving = !!me.goal;
    if (me.goal) {
      const g = me.goal; g.t = Math.min(1, g.t + dt / g.T); const k = g.t < .5 ? 4 * g.t ** 3 : 1 - (-2 * g.t + 2) ** 3 / 2;
      for (const q of ['x', 'z', 'y', 'yaw', 'pitch']) me[q] = g.a[q] + (g.b[q] - g.a[q]) * k;
      if (g.t >= 1) me.goal = null; return;
    }
    let sx = 0, sz = 0;
    for (const k of keys) { if (MOVE[k]) { sx += MOVE[k][0]; sz += MOVE[k][1]; } if (LOOK[k]) { me.yaw += LOOK[k][0] * dt * 1.5; me.pitch += LOOK[k][1] * dt; } }
    const { move: mv, look: lk } = ui.sticks; sx += mv[0]; sz += mv[1]; me.yaw -= lk[0] * dt * 1.7; me.pitch = Math.max(-1.2, Math.min(1.3, me.pitch - lk[1] * dt * 1.1)); moving = !!(sx || sz || me.walk);
    if (!sx && !sz && !me.walk) return;
    from.set(me.x, 0, me.z);
    if (me.walk) { step.set(me.walk.x - me.x, 0, me.walk.z - me.z); const d = step.length(); if (d < .12) { me.walk = null; return; } step.multiplyScalar(Math.min(1, d / .9) / d); }
    else step.set(sx, 0, sz).clampLength(0, 1).applyAxisAngle(THREE.Object3D.DEFAULT_UP, me.yaw);
    // 被巨書擋住時沿著書緣繞行
    const bx = me.x - hall.BOOK.x, bz = me.z - hall.BOOK.z, bd = Math.hypot(bx, bz);
    if (bd < 3.6 && step.x * bx + step.z * bz < 0) { const s = Math.sign(bz * step.x - bx * step.z) || 1; step.set(bz / bd * s, 0, -bx / bd * s); }
    const p = constrain(hall, new THREE.Vector3(me.x + step.x * dt * 3.4, 0, me.z + step.z * dt * 3.4), from);
    if (me.walk) { me.walk.stuck = Math.hypot(p.x - me.x, p.z - me.z) < dt * .4 ? me.walk.stuck + dt : 0; if (me.walk.stuck > .4) me.walk = null; }
    me.x = p.x; me.z = p.z; me.y += (EYE - me.y) * Math.min(1, dt * 4);
  }

  // 先降解析度，再縮小倒影，最後才關掉光暈與倒影
  function ease() {
    if (tier > 4) return; tier++;
    if (tier < 3) { scale = Math.max(.75, scale * .78); resize(); }
    if (tier === 2) hall.mirror.getRenderTarget().setSize(512, 512);
    if (tier === 3) bloom.enabled = false;
  }

  function frame(now) {
    const dt = Math.min(.05, (now - last) / 1000 || 0), raw = now - last; last = now; T += dt; const vr = renderer.xr.isPresenting;
    if (busy || (!vr && ($('cinema').open || $('zoom').open || (!entered && !$('intro').paused && T > 1)))) return;
    if (vr) xr.update(dt); else {
      move(dt); pose();
      if (!entered && !calm) { me.yaw = Math.sin(T * .16) * .06; me.pitch = (portrait() ? .06 : .1) + Math.sin(T * .21) * .012; }
      // 說明頁開啟時把畫面重心移到剩下的空間
      const r = open ? panelRoom() : [0, 0]; me.want = [r[0] / 2, r[1] / 2];
      for (const i of [0, 1]) me.shift[i] += (me.want[i] - me.shift[i]) * Math.min(1, calm ? 1 : dt * 5);
      if (me.shift[0] > .3 || me.shift[1] > .3) camera.setViewOffset(W, H, me.shift[0], me.shift[1], W, H); else if (camera.view?.enabled) camera.clearViewOffset();
    }
    rig.updateMatrixWorld(true); camera.getWorldPosition(eye);
    const i = segmentAt(hall, eye.x, eye.z); announce(i);
    // 畫作在有人靠近時亮起
    let best = null, bd = 12;
    for (const s of hall.segs) for (const e of s.entries || []) {
      const d = Math.hypot(eye.x - e.pos.x, eye.z - e.pos.z), same = hall.segs[i] === s;
      const k = same ? 1 - THREE.MathUtils.smoothstep(d, 5, 13) : 0; e.awake += (k - e.awake) * Math.min(1, dt * 2);
      const b = e.work.blank ? .8 : .5 + .48 * e.awake; e.art.material.color.setRGB(b, b, b); const c = .42 + .4 * e.awake; e.card.material.color.setRGB(c, c * .97, c * .9);
      if (same && d < bd) { bd = d; best = e; }
    }
    if (lit !== best) { power += -power * Math.min(1, dt * 6); if (power < .03) { lit = best; if (lit) { spot.position.set(.9, 7, 3.4).applyMatrix4(lit.matrix); spot.target.position.set(.35, 2.2, 0).applyMatrix4(lit.matrix); spot.target.updateMatrixWorld(); } } }
    else if (lit) power += (1 - power) * Math.min(1, dt * 2.2);
    spot.intensity = power * 48;
    let ld = 1e9; for (const p of lamps) { const d = p.distanceToSquared(eye); if (d < ld) { ld = d; flame.copy(p); } }
    lantern.position.lerp(flame, Math.min(1, dt * 5)); lantern.intensity = 2.2 + .5 * Math.sin(T * 11) * Math.sin(T * 6.3);
    if (i === hall.segs.length - 1 && entered) { epiloge += dt; hall.last.write(epiloge / 6.5); }

    stage.update(T, eye, dt); mood.update(i, dt, vr); figure.update(me, camera, dt, T, moving, vr || !entered || !!open || !!(me.goal && lit && eye.distanceTo(lit.pos) < 6));
    { const e = hall.stops[stop].entry, on = entered && !vr && !open && !turning && !me.goal && e && !e.work.blank && best === e && bd < 8; $('focus').hidden = !on; if (on) $('fVoice').dataset.voice = e.work.id; }
    // 章名只在所屬展間內顯現
    for (const f of hall.fades) { const on = f.on(i) ? 1 : 0; f.k ??= on; f.k += (on - f.k) * Math.min(1, dt * 2.5); f.m.opacity = f.k; }
    if (!vr && entered && !me.goal && !turning && !open) follow(i, best);

    const h = vr ? (renderer.xr.getBaseLayer?.()?.framebufferHeight || 1600) : H * scale;
    for (const f of hall.ticks) f(T, eye, h);
    hall.mirror.visible = !vr && tier < 4;
    if (vr) renderer.render(scene, camera); else { film.uniforms.uT.value = T; composer.render(dt); }

    // 效能不足時逐級降低解析度
    if (!vr && entered && document.visibilityState === 'visible') {
      frames++; slow += raw > 30 ? 1 : 0; spent += raw;
      if (frames > 90 || spent > 3000) {
        if (slow > frames * .6) ease();
        frames = slow = spent = 0;
      }
    }
  }
  pose(); renderer.compile(scene, camera); frame(performance.now());
  renderer.setAnimationLoop(frame);
  $('bar').style.transform = 'scaleX(1)'; body.classList.remove('loading'); $('enter').disabled = false; $('enter').textContent = '進入展廳';
  if (location.hash === '#debug') window.tale = { tier: () => tier, hall, me, go, enter, place, camera, renderer, scene, rig, xr, ui, audio, mood, stage, figure, data };
}
