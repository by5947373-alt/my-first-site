// 背景音樂與語音導覽。導覽播放時音樂自動轉小聲；沒有錄音的段落改用裝置朗讀
import { script } from './script.js';

const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
export { script };

export function sound() {
  const music = new Audio(); music.loop = true; music.preload = 'none'; music.src = 'assets/media/score.mp3';
  const subs = new Set(), tell = () => { mix(); subs.forEach((f) => f()); };
  let on = store.get('tale.music') !== 'off', hush = false, started = false;
  const synth = window.speechSynthesis, g = { id: null, state: '', device: store.get('tale.voice') === 'device', clip: null, utter: null };
  const talking = () => g.state === 'playing' || g.state === 'loading';
  function mix() { const low = talking(); music.volume = low ? .05 : .3; music.muted = low && music.volume > .1; } // iPhone 不允許網頁調整音量，改為導覽時靜音
  function sync() { mix(); if (on && started && !hush && !document.hidden) { if (music.paused) music.play().then(tell).catch(tell); } else music.pause(); }
  for (const e of ['playing', 'pause', 'error']) music.addEventListener(e, () => subs.forEach((f) => f()));

  function twVoice() {
    const v = (synth?.getVoices() || []).filter((q) => /^(zh|cmn)[-_](Hant[-_])?(TW|Hant)/i.test(q.lang));
    return v.find((q) => /hsiao|yating|hanhan|mei-?jia|曉|美佳|雅婷/i.test(q.name)) || v[0];
  }
  function stop() {
    const { clip } = g; g.clip = null; if (clip) { clip.pause(); clip.removeAttribute('src'); clip.load(); }
    if (g.utter) { g.utter = null; synth.cancel(); } g.id = null; g.state = ''; tell();
  }
  function speak(it) {
    if (!synth || !window.SpeechSynthesisUtterance) { g.state = 'error'; return tell(); }
    synth.cancel(); const u = g.utter = new SpeechSynthesisUtterance(it.text), v = twVoice(); u.lang = 'zh-TW'; if (v) u.voice = v; u.rate = .92;
    u.onend = () => { if (g.utter === u) { g.utter = null; g.state = 'done'; tell(); } }; u.onerror = () => { if (g.utter === u) { g.utter = null; g.state = 'error'; tell(); } };
    g.state = 'playing'; synth.resume(); synth.speak(u); tell();
  }
  function play(id) {
    const it = script.find((s) => s.id === id); if (!it) return;
    if (g.id === id && g.state === 'playing') { if (g.clip) g.clip.pause(); else synth.pause(); g.state = 'paused'; return tell(); }
    if (g.id === id && g.state === 'paused') { if (g.clip) g.clip.play().catch(() => {}); else synth.resume(); g.state = 'playing'; return tell(); }
    stop(); g.id = id; if (g.device) return speak(it);
    const c = g.clip = new Audio(`assets/voice/${id}.mp3`); g.state = 'loading'; tell();
    const back = () => { if (g.clip === c) { g.clip = null; speak(it); } };
    c.onplaying = () => { if (g.clip === c) { g.state = 'playing'; tell(); } }; c.ontimeupdate = () => { if (g.clip === c) subs.forEach((f) => f()); };
    c.onended = () => { if (g.clip === c) { g.clip = null; g.state = 'done'; tell(); } }; c.onerror = back; c.play().catch(back);
  }
  document.addEventListener('visibilitychange', sync); addEventListener('pagehide', () => { music.pause(); stop(); });
  return {
    listen: (f) => { subs.add(f); f(); }, guide: g, play, stop,
    progress: () => (g.clip?.duration ? g.clip.currentTime / g.clip.duration : 0),
    device(v) { g.device = v; store.set('tale.voice', v ? 'device' : 'record'); stop(); },
    start() { started = true; sync(); }, hush(v) { hush = v; if (v) stop(); sync(); },
    get music() { return on && !music.error; }, toggle() { on = !on; started = true; store.set('tale.music', on ? 'on' : 'off'); sync(); tell(); },
  };
}
