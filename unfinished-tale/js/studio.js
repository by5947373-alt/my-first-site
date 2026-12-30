// 我的人物：在觀眾自己的裝置上去背，帶著自己的身影逛展，並與作品合照。照片不上傳，重新整理後即清除
import * as THREE from 'three';

const $ = (id) => document.getElementById(id);
const make = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) });
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function studio({ scene, shoot, allowed, data, onWalk }) {
  const dlg = $('studio'), view = $('sView'), ctx = view.getContext('2d'), form = $('sEdit');
  let raw = null, cut = null, entry = null, walking = false, flip = false, worker = null, timer = 0, url = null, seq = 0, points = [], queued = false;

  // ---------- 展廳裡的人形 ----------
  const mat = new THREE.MeshBasicMaterial({ transparent: true, alphaTest: .03, side: THREE.DoubleSide, color: 0xd8cfc4 });
  const body = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0, .5, 0), mat), root = new THREE.Group(); root.add(body); root.visible = false; scene.add(root);
  { const c = make(128, 128), g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 2, 64, 64, 62); r.addColorStop(0, 'rgba(0,0,0,.75)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    const s = new THREE.Mesh(new THREE.PlaneGeometry(1.25, .75), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false })); s.rotation.x = -Math.PI / 2; s.position.y = .02; root.add(s); }
  const size = () => { const r = cut.width / cut.height, h = Math.min(1.72, 1.35 / r) * $('sSize').value; return [h * r, h]; };
  function fit(sway = 0) { if (!cut) return; const [w, h] = size(); body.scale.set(w, h, 1); body.position.set($('sX').value * .5, $('sY').value * .8, 0); body.rotation.z = sway; }

  // 只保留人物實際佔據的範圍，腳才會踩在地上
  function use(c) {
    const { width: w, height: h } = c, d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data; let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
    if (x1 - x0 < 8 || y1 - y0 < 8) return false;
    const q = make(x1 - x0 + 1, y1 - y0 + 1); q.getContext('2d').drawImage(c, -x0, -y0); cut = q;
    mat.map?.dispose(); mat.map = new THREE.CanvasTexture(q); mat.map.colorSpace = THREE.SRGBColorSpace; mat.map.anisotropy = 4; mat.needsUpdate = true; fit(); return true;
  }
  const clear = () => { for (const [k, v] of [['sSize', 1], ['sX', 0], ['sY', 0]]) $(k).value = v; };
  const say = (t) => { $('sNote').textContent = t; };

  // ---------- 去背 ----------
  function halt() { clearTimeout(timer); worker?.terminate(); worker = null; ui(); }
  function auto() {
    halt(); if (!raw) return; const src = raw, small = make(256, 256), g = small.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0, 256, 256);
    const im = g.getImageData(0, 0, 256, 256), rgb = new Float32Array(256 * 256 * 3); let holes = 0;
    for (let i = 0; i < 65536; i++) { for (const j of [0, 1, 2]) rgb[i * 3 + j] = im.data[i * 4 + j] / 255; if (im.data[i * 4 + 3] < 20) holes++; }
    if (holes > 1600) { say('這張照片已經去背，直接沿用。'); return ui(); }
    const fail = (t) => { halt(); say(t || '無法完成自動去背，已保留原照片。可以改用「手動圈選」。'); };
    try { worker = new Worker(new URL('./segment.js', import.meta.url), { type: 'module' }); } catch { return fail(); }
    const me = worker; timer = setTimeout(fail, 30000); say('正在你的裝置上去背…'); ui(); me.onerror = () => fail();
    me.onmessage = ({ data: m }) => {
      if (worker !== me) return; halt(); let n = 0;
      for (let i = 0; i < 65536; i++) { if (m[i] > .6) n++; im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = 255; im.data[i * 4 + 3] = 255 * smooth(.35, .8, m[i]); }
      if (n < 500 || n > 64500) return fail('分不出人物和背景。請換一張人物清楚的照片，或改用「手動圈選」。');
      g.putImageData(im, 0, 0); const out = make(src.width, src.height), o = out.getContext('2d', { willReadFrequently: true }); o.drawImage(src, 0, 0); o.globalCompositeOperation = 'destination-in'; o.imageSmoothingQuality = 'high'; o.drawImage(small, 0, 0, out.width, out.height);
      if (!use(out)) return fail(); say('去背完成。邊緣不滿意時，可以手動圈選。'); draw();
    };
    me.postMessage(rgb, [rgb.buffer]);
  }

  $('sFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return; halt(); const id = ++seq, u = URL.createObjectURL(f);
    try {
      const i = new Image(); i.src = u; await i.decode(); if (id !== seq) return;
      const k = Math.min(1, 1600 / Math.max(i.naturalWidth, i.naturalHeight)), c = make(i.naturalWidth * k, i.naturalHeight * k); c.getContext('2d', { willReadFrequently: true }).drawImage(i, 0, 0, c.width, c.height);
      if (!use(c)) throw 0; raw = c; clear(); fit(); draw(); auto();
    } catch { say('讀不到這張照片，請改選 JPG、PNG 或 WebP。'); } finally { URL.revokeObjectURL(u); }
  };
  $('sAuto').onclick = auto;
  $('sBack').onclick = () => { halt(); use(raw); clear(); fit(); say('已還原成原照片。'); draw(); };
  $('sDrop').onclick = () => { halt(); seq++; raw = cut = null; mat.map?.dispose(); mat.map = null; walk(false); clear(); say('已移除人物。'); draw(); };

  // ---------- 手動圈選 ----------
  const tc = $('sTrace'), tg = tc.getContext('2d');
  function trace() {
    tg.clearRect(0, 0, tc.width, tc.height); tg.drawImage(raw, 0, 0, tc.width, tc.height); $('tDone').disabled = points.length < 3; $('tUndo').disabled = $('tClear').disabled = !points.length; if (!points.length) return;
    const k = tc.width / (tc.clientWidth || 400); tg.beginPath(); points.forEach(([x, y]) => tg.lineTo(x * tc.width, y * tc.height)); tg.save(); if (points.length > 2) { tg.fillStyle = 'rgba(243,194,122,.24)'; tg.fill(); } tg.restore();
    tg.lineJoin = 'round'; for (const [c, w] of [['#1a0f08', 5], ['#ffd592', 2.4]]) { tg.strokeStyle = c; tg.lineWidth = w * k; tg.stroke(); }
    tg.beginPath(); tg.arc(points[0][0] * tc.width, points[0][1] * tc.height, 6 * k, 0, 7); tg.fillStyle = '#ffd592'; tg.fill();
  }
  const mode = (m) => { dlg.dataset.mode = m; dlg.scrollTop = 0; };
  $('sTraceOn').onclick = () => { halt(); const k = Math.min(1, 1200 / Math.max(raw.width, raw.height)); tc.width = raw.width * k; tc.height = raw.height * k; points = []; mode('trace'); trace(); };
  const mark = (e) => { const r = tc.getBoundingClientRect(), x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)), l = points.at(-1); if (l && Math.hypot((l[0] - x) * r.width, (l[1] - y) * r.height) < 4) return; points.push([x, y]); trace(); };
  let stroke = [];
  tc.onpointerdown = (e) => { tc.setPointerCapture(e.pointerId); stroke.push(points.length); mark(e); }; tc.onpointermove = (e) => { if (tc.hasPointerCapture(e.pointerId)) mark(e); };
  $('tUndo').onclick = () => { points.length = stroke.pop() ?? 0; trace(); }; $('tClear').onclick = () => { points = []; stroke = []; trace(); }; $('tBack').onclick = () => { mode('edit'); draw(); };
  $('tDone').onclick = () => {
    const c = make(raw.width, raw.height), g = c.getContext('2d', { willReadFrequently: true }); g.beginPath(); points.forEach(([x, y]) => g.lineTo(x * c.width, y * c.height)); g.closePath(); g.fill(); g.globalCompositeOperation = 'source-in'; g.drawImage(raw, 0, 0);
    if (!use(c)) return say('圈選的範圍太小，請再試一次。'); clear(); fit(); mode('edit'); say('已套用圈選範圍。'); draw();
  };

  // ---------- 預覽與拍攝 ----------
  function place() { const s = flip ? 1 : -1; root.position.set(s * (entry.w / 2 + 1.12), 0, 1.15).applyMatrix4(entry.matrix); root.rotation.set(0, entry.yaw - s * .1, 0); fit(); root.visible = !!cut; }
  function caption(g, w, h) {
    const k = h / 1440, s = g.createLinearGradient(0, h * .8, 0, h); s.addColorStop(0, 'rgba(5,7,12,0)'); s.addColorStop(1, 'rgba(5,7,12,.88)'); g.fillStyle = s; g.fillRect(0, h * .8, w, h * .2);
    // 文字放在人物的另一側
    const x = flip ? 70 * k : w - 70 * k, d = new Date(); g.textBaseline = 'alphabetic'; g.textAlign = flip ? 'left' : 'right'; g.fillStyle = '#ffe9c6'; g.font = `${48 * k}px 'Tale Serif',serif`; g.fillText(entry.work.title, x, h - 100 * k);
    g.fillStyle = '#cdbf9f'; g.font = `${29 * k}px 'Tale Serif',serif`; g.fillText(`《${data.title}》　${entry.chapter.name}　${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`, x, h - 50 * k); g.textAlign = 'left';
  }
  function render(w, h, target) { place(); shoot(entry, flip ? 1 : -1, w, h, target); root.visible = false; caption(target.getContext('2d'), w, h); }
  function paint() {
    queued = false; if (!dlg.open || dlg.dataset.mode !== 'edit') return ui();
    if (entry) { if (view.width !== 960) { view.width = 960; view.height = 720; } render(960, 720, view); }
    else {
      view.width = 960; view.height = 720; const r = ctx.createRadialGradient(480, 120, 20, 480, 300, 620); r.addColorStop(0, '#6d5130'); r.addColorStop(.5, '#22191a'); r.addColorStop(1, '#07080d'); ctx.fillStyle = r; ctx.fillRect(0, 0, 960, 720);
      ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.ellipse(480, 660, 170, 22, 0, 0, 7); ctx.fill();
      if (cut) { const [w, h] = size(), k = 340; ctx.drawImage(cut, 480 + ($('sX').value * .5 - w / 2) * k, 660 - (h + $('sY').value * .8) * k, w * k, h * k); }
    }
    if (!cut) { ctx.textAlign = 'center'; ctx.fillStyle = '#ffe9c6'; ctx.font = "34px 'Tale Serif',serif"; ctx.shadowColor = '#000'; ctx.shadowBlur = 14; ctx.fillText('先選一張你的照片', entry ? (flip ? 740 : 220) : 480, 400); ctx.shadowBlur = 0; ctx.textAlign = 'left'; }
    ui();
  }
  const draw = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
  function ui() {
    const busy = !!worker; form.hidden = !cut; $('sAuto').disabled = busy || !raw; $('sAuto').textContent = busy ? '去背中…' : '自動去背'; $('sShoot').hidden = $('sFlip').hidden = !entry; $('sShoot').disabled = busy || !cut;
    $('sWalk').hidden = !!entry || walking; $('sWalk').disabled = busy || !cut; $('sFirst').hidden = !walking || !!entry;
  }
  for (const k of ['sSize', 'sX', 'sY']) $(k).oninput = () => { fit(); draw(); };
  $('sFlip').onclick = () => { flip = !flip; draw(); };
  function walk(v) { walking = v; root.visible = false; onWalk(v); }
  $('sWalk').onclick = () => { walk(true); dlg.close(); }; $('sFirst').onclick = () => { walk(false); dlg.close(); };

  $('sShoot').onclick = () => {
    const c = make(1920, 1440), id = ++seq; render(1920, 1440, c);
    c.toBlob((b) => { if (!b || id !== seq || !dlg.open) return say('沒有拍成功，請再試一次。'); URL.revokeObjectURL(url); url = URL.createObjectURL(b); $('sPhoto').src = url; $('sPhoto').blob = b; $('sSave').textContent = '儲存照片'; mode('done'); }, 'image/jpeg', .93);
  };
  $('sAgain').onclick = () => { mode('edit'); draw(); };
  $('sSave').onclick = async () => {
    const name = `未竟之書-合照-${entry.work.title}.jpg`, blob = $('sPhoto').blob; let api = null; try { api = window.claude?.use && await Promise.race([window.claude.use('downloads'), new Promise((r) => setTimeout(r, 2500, null))]); } catch {}
    if (api) { try { await api.save({ filename: name, data: blob }); $('sSave').textContent = '已儲存'; } catch { $('sHow').textContent = '沒有存成。可以長按照片（電腦按右鍵），選「儲存影像」。'; } return; }
    if (!window.claude) { const a = document.createElement('a'); a.href = url; a.download = name; a.click(); $('sSave').textContent = '已儲存'; return; }
    $('sHow').textContent = '這裡無法直接下載。請長按上方照片（電腦按右鍵），選「儲存影像」。';
  };
  dlg.addEventListener('close', () => { halt(); seq++; entry = null; root.visible = false; URL.revokeObjectURL(url); url = null; $('sPhoto').removeAttribute('src'); onWalk(walking, true); });

  const tmp = new THREE.Vector3(); let k = 0;
  return {
    get walking() { return walking && !!cut; },
    open(e = null) { entry = e; $('sTitle').textContent = e ? `與〈${e.work.title}〉合照` : '我的人物'; $('sHow').textContent = '長按照片（電腦按右鍵）也可以儲存影像。'; say(cut ? '' : '選一張單人照，背景會自動去除。照片只留在你的裝置，不會上傳。'); mode('edit'); dlg.showModal(); draw(); },
    // 第三人稱：人物走在觀者左前方
    update(me, camera, dt, t, moving, hide) {
      if (dlg.open) return; const on = walking && cut && !hide; if (!on) { root.visible = false; return; }
      const tan = Math.tan(camera.fov * Math.PI / 360), side = -Math.min(1.15, 3.1 * tan * camera.aspect * .5); let ok = false;
      for (let d = 3.4; d >= 1.9; d -= .3) { tmp.set(side * d / 3.4, 0, -d).applyAxisAngle(THREE.Object3D.DEFAULT_UP, me.yaw); tmp.x += me.x; tmp.z += me.z; if (allowed(tmp.x, tmp.z)) { ok = true; break; } }
      root.visible = ok; if (!ok) return; const j = root.userData.on ? Math.min(1, dt * 7) : 1; root.userData.on = true; root.position.lerp(tmp, j); root.rotation.set(0, me.yaw + .1, 0);
      k += ((moving ? 1 : 0) - k) * Math.min(1, dt * 5); fit(Math.sin(t * 7.5) * .016 * k); body.position.y += Math.abs(Math.sin(t * 7.5)) * .03 * k;
    },
  };
}
