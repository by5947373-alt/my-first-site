// WebXR：手把射線、瞬間移動、轉身，以及放大的說明卡
import * as THREE from 'three';
import { constrain } from './hall.js';

export function setupXR({ renderer, scene, camera, rig, hall, me, $, enter, onEnd, audio, chapters }) {
  const xr = navigator.xr, buttons = [$('vr'), $('vr2')];
  const state = { session: null, reading: null };
  renderer.xr.setReferenceSpaceType('local-floor');
  xr?.isSessionSupported?.('immersive-vr').then((ok) => {
    if (!ok) return;
    for (const b of buttons) { b.hidden = false; b.onclick = begin; }
  }).catch(() => {});

  async function begin() {
    if (state.session) return;
    try {
      const s = await xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
      state.session = s; enter(); me.goal = me.walk = null; camera.clearViewOffset();
      renderer.xr.enabled = true; await renderer.xr.setSession(s);
      hall.setVR(true); rig.position.set(0, 0, 7.6); rig.rotation.set(0, 0, 0);
      s.addEventListener('end', () => {
        hall.setVR(false); film(false); audio.stop(); renderer.xr.enabled = false; state.session = null; board.visible = marker.visible = false; state.reading = null;
        me.x = rig.position.x; me.z = rig.position.z; me.yaw = rig.rotation.y; me.pitch = 0; me.y = 1.62; onEnd();
      });
    } catch (e) { state.session = null; $('how').textContent = 'VR 沒有成功啟動，請確認頭戴裝置已連線並允許瀏覽器使用 VR。'; for (const b of buttons) b.title = $('how').textContent; }
  }

  // 落點光圈
  const marker = new THREE.Mesh(new THREE.RingGeometry(.26, .32, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1, .5), transparent: true, depthWrite: false }));
  marker.visible = false; scene.add(marker);
  // 放大的說明卡，內容與牆上小卡是同一張
  const board = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })); board.visible = false; board.userData = { kind: 'board' }; scene.add(board);

  // 懸浮銀幕：播放形象影片，扣扳機可暫停或關閉
  const video = document.getElementById('cVideo'), screen = new THREE.Group(); screen.visible = false; scene.add(screen);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.8), new THREE.MeshBasicMaterial({ color: 0xffffff })); face.userData = { kind: 'play' };
  const c = Object.assign(document.createElement('canvas'), { width: 640, height: 96 }), g = c.getContext('2d'); g.fillStyle = '#e6d9bd'; g.fillRect(0, 0, 640, 96); g.fillStyle = '#2b1c12'; g.textAlign = 'center'; g.font = "44px 'Tale Serif',serif"; g.fillText('略過，看作品', 320, 64);
  const skip = new THREE.Mesh(new THREE.PlaneGeometry(1.2, .18), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c) })); skip.position.y = -1.06; skip.userData = { kind: 'skip' }; screen.add(face, skip);
  function film(on) {
    screen.visible = on; audio.hush(on); board.visible = false; state.reading = null; if (!on) return video.pause();
    face.material.map ??= Object.assign(new THREE.VideoTexture(video), { colorSpace: THREE.SRGBColorSpace }); face.material.needsUpdate = true;
    headAt(); const d = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion())).setY(0).normalize(); screen.position.set(head.x + d.x * 2.8, 1.7, head.z + d.z * 2.8); screen.rotation.y = Math.atan2(-d.x, -d.z);
    video.currentTime = 0; video.muted = false; video.play().catch(() => { video.muted = true; video.play().catch(() => {}); });
  }
  video.addEventListener('ended', () => { if (screen.visible) film(false); });

  const ray = new THREE.Raycaster(), rot = new THREE.Matrix4(), head = new THREE.Vector3(), tmp = new THREE.Vector3();
  const hands = [0, 1].map((i) => {
    const c = renderer.xr.getController(i); rig.add(c); c.visible = false;
    const line = new THREE.Mesh(new THREE.CylinderGeometry(.0025, .006, 1, 8, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -.5), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, .85, .45), transparent: true, opacity: .7 }));
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(.012, .017, .13, 12).rotateX(-Math.PI / 2).translate(0, 0, .04), new THREE.MeshBasicMaterial({ color: 0x3a2716 }));
    c.add(line, grip);
    const h = { c, line, src: null, turned: false };
    c.addEventListener('connected', (e) => { h.src = e.data; c.visible = true; }); c.addEventListener('disconnected', () => { h.src = null; c.visible = false; });
    c.addEventListener('select', () => { const q = aim(h); if (q) act(q); });
    return h;
  });

  function aim(h) {
    rot.identity().extractRotation(h.c.matrixWorld); ray.ray.origin.setFromMatrixPosition(h.c.matrixWorld); ray.ray.direction.set(0, 0, -1).applyMatrix4(rot);
    return ray.intersectObjects(screen.visible ? [face, skip] : board.visible ? [board, ...hall.hits] : hall.hits, false)[0];
  }
  // 讓「頭」落在目標點，而不是遊戲空間的原點
  function stand(x, z, yaw) {
    if (yaw !== undefined) { const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ'); rig.rotation.y = yaw - e.y; }
    tmp.copy(camera.position).setY(0).applyAxisAngle(THREE.Object3D.DEFAULT_UP, rig.rotation.y);
    rig.position.set(x - tmp.x, 0, z - tmp.z); rig.updateMatrixWorld(true);
  }
  function headAt() { return head.copy(camera.position).applyMatrix4(rig.matrixWorld); }
  function act(q) {
    const u = q.object.userData;
    if (u.kind === 'play') return video.paused ? video.play().catch(() => {}) : video.pause();
    if (u.kind === 'skip') return film(false);
    if (u.kind === 'film') return film(true);
    if (u.kind === 'poster' || u.kind === 'stand') return audio.play(`chapter-${u.chapter + 1}`);
    if (u.kind === 'book') return audio.play('prologue');
    if (u.kind === 'last') return audio.play('finale');
    if (u.kind === 'board') { board.visible = false; state.reading = null; audio.stop(); return; }
    if (u.entry) {
      if (state.reading === u.entry) { board.visible = false; state.reading = null; audio.stop(); return; }
      const e = u.entry, p = tmp.set(.35, 0, 3.9).applyMatrix4(e.matrix); stand(p.x, p.z, e.yaw);
      const w = 1.15, h = w * e.cardSize[1] / e.cardSize[0]; board.material.map = e.cardMap; board.material.color.setScalar(.85); board.material.needsUpdate = true; board.scale.set(w, h, 1);
      board.position.set(e.w / 2 + .55, Math.max(1.55, h / 2 + .3), 1.9).applyMatrix4(e.matrix); headAt(); board.lookAt(head.x, board.position.y, head.z); board.visible = true; state.reading = e; if (!e.work.blank) { audio.stop(); audio.play(e.work.id); } return;
    }
    if (u.kind === 'floor') { headAt(); const p = constrain(hall, q.point.clone(), null); stand(p.x, p.z); board.visible = false; state.reading = null; }
  }

  function update(dt) {
    rig.updateMatrixWorld(true); marker.visible = false;
    for (const h of hands) {
      if (!h.src) continue;
      const q = aim(h); h.line.scale.z = q ? q.distance : 6;
      if (q && q.object.userData.kind === 'floor') { const p = constrain(hall, q.point.clone(), null); marker.position.set(p.x, .02, p.z); marker.visible = true; }
      const a = h.src.gamepad?.axes; if (!a) continue;
      const x = a[2] ?? a[0] ?? 0, y = a[3] ?? a[1] ?? 0;
      if (h.src.handedness === 'left') { // 左搖桿緩步
        if (Math.hypot(x, y) > .2) {
          headAt(); const from = head.clone(), dir = new THREE.Vector3(x, 0, y).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion())).setY(0);
          const p = constrain(hall, head.clone().addScaledVector(dir, dt * 1.8), from); rig.position.x += p.x - from.x; rig.position.z += p.z - from.z;
        }
      } else if (Math.abs(x) > .7 && !h.turned) { // 右搖桿分段轉身
        h.turned = true; headAt(); const hx = head.x, hz = head.z; rig.rotation.y -= Math.sign(x) * Math.PI / 6; rig.updateMatrixWorld(true); stand(hx, hz);
      } else if (Math.abs(x) < .3) h.turned = false;
    }
  }
  return { update, state, act, aim, hands, board };
}
