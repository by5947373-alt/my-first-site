// 展廳功能介面：開場短片、形象影片、氛圍、語音、視角、主題簡介、放大欣賞、搖桿、全螢幕與網址捷徑
import data, { label } from './data.js';
import { MOODS } from './stage.js';

const $ = (id) => document.getElementById(id), body = document.body;
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;

// 影片控制列：播放、聲音、進度、時間
function player(v, play, sound, seek, time) {
  let drag = false;
  const show = () => { play.textContent = v.paused ? '播放' : '暫停'; sound.textContent = v.muted ? '開啟聲音' : '靜音'; if (v.duration) { if (!drag) seek.value = v.currentTime / v.duration * 100; time.textContent = `${clock(v.currentTime)} / ${clock(v.duration)}`; } };
  play.onclick = () => (v.paused ? v.play().catch(() => {}) : v.pause()); sound.onclick = () => { v.muted = !v.muted; if (!v.muted) v.play().catch(() => {}); show(); };
  seek.oninput = () => { drag = true; if (v.duration) v.currentTime = seek.value / 100 * v.duration; }; seek.onchange = () => { drag = false; };
  for (const e of ['play', 'pause', 'timeupdate', 'loadedmetadata', 'volumechange', 'ended']) v.addEventListener(e, show); show();
}

// 展廳載入前就能使用的部分
export function lobby(audio) {
  const v = $('intro'), n = data.works.length;
  $('count').textContent = `${data.chapters.length} 個主題　${n} 件作品`;
  for (const a of document.querySelectorAll('.booklet')) if (data.booklet) { a.hidden = false; a.href = data.booklet; a.target = '_blank'; a.rel = 'noopener'; }
  player(v, $('iPlay'), $('iSound'), $('iSeek'), $('iTime')); v.muted = true;
  v.addEventListener('playing', () => body.classList.add('rolling')); if (!calm) v.play().catch(() => {});
  document.addEventListener('visibilitychange', () => { if (document.hidden) v.pause(); else if (!body.classList.contains('in') && !$('cinema').open && !calm) v.play().catch(() => {}); });
  // 形象影片
  const c = $('cVideo'), d = $('cinema'); let after = null;
  player(c, $('cPlay'), $('cSound'), $('cSeek'), $('cTime'));
  $('cAgain').onclick = () => { c.currentTime = 0; c.play().catch(() => {}); }; $('cSkip').onclick = () => d.close(); c.addEventListener('click', () => $('cPlay').click());
  d.addEventListener('close', () => { c.pause(); audio.hush(false); if (!body.classList.contains('in') && !calm) v.play().catch(() => {}); after?.(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) c.pause(); });
  const cinema = (then) => { after = then; v.pause(); audio.hush(true); $('cSkip').textContent = body.classList.contains('in') ? '略過，看作品' : '返回入口'; d.showModal(); c.muted = false; c.play().catch(() => { c.muted = true; c.play().catch(() => {}); }); };
  $('film0').onclick = () => cinema();
  for (const q of document.querySelectorAll('dialog')) { q.querySelector('.close')?.addEventListener('click', () => q.close()); q.addEventListener('click', (e) => { if (e.target === q && q.classList.contains('sheet')) { const r = q.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) q.close(); } }); }
  return { cinema, leave: () => { v.pause(); v.muted = true; } };
}

export function controls(app) {
  const { hall, audio, mood } = app;
  // ---------- 彈出面板 ----------
  const pops = { moods: 'tMood', voice: 'tVoice', looks: 'tLook' };
  function pop(id) { for (const k in pops) { const on = k === id && $(k).hidden; $(k).hidden = !on; $(pops[k]).setAttribute('aria-expanded', on); } menu(false); }
  const menu = (on) => { $('tools').classList.toggle('on', on); $('more').setAttribute('aria-expanded', on); };
  $('more').onclick = () => { const on = !$('tools').classList.contains('on'); pop(); menu(on); };
  for (const k in pops) { $(pops[k]).onclick = () => { fill[k](); pop(k); }; $(k).querySelector('.close').onclick = () => { pop(); $(pops[k]).focus(); }; }
  const tool = (id, f) => { $(id).onclick = () => { pop(); f(); }; };
  tool('tFilm', () => { app.shut(); app.cinema(); }); tool('tMe', () => app.studio.open()); tool('help', app.help); tool('brand', () => app.go(0));
  $('tMusic').onclick = () => audio.toggle();
  document.querySelector('#tools .booklet').onclick = () => menu(false);
  if (document.fullscreenEnabled || document.webkitFullscreenEnabled) tool('tFull', () => { const d = document, r = d.documentElement, p = d.fullscreenElement || d.webkitFullscreenElement ? (d.exitFullscreen || d.webkitExitFullscreen).call(d) : (r.requestFullscreen || r.webkitRequestFullscreen).call(r); p?.catch?.(() => {}); }); else $('tFull').hidden = true;
  document.addEventListener('fullscreenchange', () => { $('tFull').lastElementChild.textContent = document.fullscreenElement ? '離開全螢幕' : '全螢幕'; });

  const fill = {
    moods() { const i = app.seg(); $('moodWhere').textContent = `目前空間：${hall.segs[i].kind === 'prologue' ? '中央大廳' : hall.segs[i].name}`; $('moodNote').textContent = ''; [...$('moodList').children].forEach((b, n) => b.setAttribute('aria-pressed', n === mood.of(i))); },
    voice() { const s = app.current(); if (!audio.guide.id) pick(s); },
    looks() { $('lookName').textContent = app.seg() ? '展牆視角' : '大廳視角'; $('lookList').replaceChildren(...app.views().map(([t, f]) => { const b = el('button', t); b.onclick = () => { pop(); f(); }; return b; })); },
  };
  // ---------- 氛圍 ----------
  MOODS.forEach((m, n) => { const b = el('button'), i = el('b'), s = el('span', m.name); ['a', 'b', 'c'].forEach((k, q) => i.style.setProperty('--' + k, m.chip[q])); s.append(el('small', m.note)); b.append(i, s); b.onclick = () => { mood.set(app.seg(), n); fill.moods(); }; $('moodList').append(b); });
  $('moodAll').onclick = () => { mood.set(app.seg(), mood.of(app.seg()), true); $('moodNote').textContent = '全館已換成這個氛圍，下次來訪也會記得。'; };

  // ---------- 語音 ----------
  const V = $('vPick'); app.script.forEach((s) => V.add(new Option(s.name, s.id)));
  const pick = (id) => { V.value = id; $('vText').textContent = app.script.find((s) => s.id === id)?.text || ''; };
  V.onchange = () => { audio.stop(); pick(V.value); app.visit(V.value); }; $('vPlay').onclick = () => audio.play(V.value); $('vStop').onclick = audio.stop;
  $('vFrom').value = audio.guide.device ? 'device' : 'record'; $('vFrom').onchange = (e) => audio.device(e.target.value === 'device');
  const word = { '': '', loading: '載入中', playing: '播放中', paused: '已暫停', done: '播放完畢', error: '這台裝置無法朗讀，請改用導覽錄音。' };
  audio.listen(() => {
    const { id, state } = audio.guide, on = state === 'playing' || state === 'loading';
    if (id && V.value !== id) pick(id);
    $('vPlay').textContent = on ? '暫停' : state === 'paused' ? '繼續播放' : '播放解說'; $('vStop').disabled = !on && state !== 'paused'; $('vState').textContent = word[state]; $('vBar').style.transform = `scaleX(${state === 'done' ? 1 : audio.progress()})`;
    $('tVoice').classList.toggle('live', on); $('tMusic').setAttribute('aria-pressed', audio.music); $('tMusic').lastElementChild.textContent = audio.music ? '音樂開' : '音樂關';
    for (const b of document.querySelectorAll('[data-voice]')) b.textContent = id === b.dataset.voice && on ? '暫停解說' : id === b.dataset.voice && state === 'paused' ? '繼續解說' : b.dataset.idle;
  });

  // ---------- 主題簡介 ----------
  let ch = 0; const card = $('chapterCard');
  function chapter(n) {
    ch = (n + data.chapters.length) % data.chapters.length; const c = data.chapters[ch], first = c.works.find((w) => !w.blank);
    $('ccImage').hidden = !first; if (first) { $('ccImage').src = first.image; $('ccImage').alt = `主題代表作〈${first.title}〉`; }
    $('ccNo').textContent = c.no; $('ccName').textContent = c.name; $('ccText').textContent = c.intro || ''; $('ccDraft').textContent = c.draft ? '導言暫擬' : '';
    $('ccWorks').replaceChildren(...c.works.map((w) => { const b = el('button', label(w), w.blank ? 'none' : ''); b.onclick = () => { card.close(); app.toWork(w); }; return b; }));
    $('ccGo').textContent = app.seg() === ch + 1 ? '走到主題入口' : '進入展區'; const v = $('ccVoice'); v.dataset.voice = `chapter-${ch + 1}`; v.dataset.idle = v.textContent = '聽主題導言'; v.onclick = () => audio.play(v.dataset.voice);
    if (!card.open) card.showModal(); card.scrollTop = 0;
  }
  $('ccPrev').onclick = () => chapter(ch - 1); $('ccNext').onclick = () => chapter(ch + 1); $('ccGo').onclick = () => { card.close(); app.toChapter(ch); }; card.addEventListener('close', () => { if (audio.guide.id?.startsWith('chapter-')) audio.stop(); });

  // ---------- 放大欣賞 ----------
  const box = $('zBox'); $('zImage').onclick = (e) => { const r = $('zImage').getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height; if (box.classList.toggle('big')) { const i = $('zImage'); box.scrollTo(i.offsetWidth * x - innerWidth / 2, i.offsetHeight * y - innerHeight / 2); } };
  const zoom = (w) => { box.classList.remove('big'); $('zImage').src = w.image; $('zImage').alt = w.title; $('zoom').showModal(); };

  // ---------- 搖桿 ----------
  const sticks = { move: [0, 0], look: [0, 0] };
  for (const k of ['move', 'look']) {
    const pad = $(k + 'Pad'), dot = pad.querySelector('i'), v = sticks[k]; let id = null; pad.hidden = false;
    const set = (x, y) => { const m = Math.hypot(x, y), q = Math.max(1, m); v[0] = m < .12 ? 0 : x / q; v[1] = m < .12 ? 0 : y / q; const r = pad.clientWidth * .3; dot.style.transform = `translate(${v[0] * r}px,${v[1] * r}px)`; };
    const at = (e) => { const b = pad.getBoundingClientRect(); set((e.clientX - b.left - b.width / 2) / (b.width * .36), (e.clientY - b.top - b.height / 2) / (b.width * .36)); };
    pad.onpointerdown = (e) => { if (id !== null) return; e.preventDefault(); id = e.pointerId; pad.setPointerCapture(id); app.take(); at(e); }; pad.onpointermove = (e) => { if (e.pointerId === id) at(e); };
    const end = (e) => { if (e.pointerId === id) { id = null; set(0, 0); } }; for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(n, end); pad.oncontextmenu = (e) => e.preventDefault();
    const K = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    pad.onkeydown = (e) => { if (!K[e.code]) return; e.preventDefault(); e.stopPropagation(); app.take(); set(...K[e.code]); }; pad.onkeyup = pad.onblur = () => set(0, 0);
  }
  addEventListener('blur', () => { for (const v of Object.values(sticks)) v[0] = v[1] = 0; for (const i of document.querySelectorAll('.stick i')) i.style.transform = ''; });

  // ---------- 目錄搜尋 ----------
  $('find').oninput = () => {
    const q = $('find').value.trim().toLowerCase(); let any = false, head = null, hit = false;
    for (const b of $('list').children) { const t = b.dataset.t.toLowerCase().includes(q); if (b.classList.contains('c')) { if (head) head.hidden = !hit; head = b; hit = t; b.hidden = false; any ||= t; continue; } b.hidden = !t; hit ||= t; any ||= t; }
    if (head) head.hidden = !hit; $('none').hidden = any;
  };
  return { pop, chapter, zoom, sticks, popped: () => Object.keys(pops).some((k) => !$(k).hidden) || $('tools').classList.contains('on') };
}
