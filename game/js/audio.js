/* Procedural sound: Martian wind, footsteps, suit breathing and alert tones (Web Audio, no files). */
(function () {
'use strict';
const MW = window.MW;
const A = MW.A = { ctx: null, muted: false, master: null };
try { A.muted = localStorage.getItem('mw_mute') === '1'; } catch (e) { /* ignore */ }
let gLow, gMid, gWh, fMid, fWh, stepBuf, breathBuf, breathT = 0;
A.init = function () {
  if (A.ctx) { if (A.ctx.state === 'suspended' && !A.muted) A.ctx.resume(); return; }
  try {
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    const ctx = new C(); A.ctx = ctx;
    const len = ctx.sampleRate * 4, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.12; }
    const fade = Math.floor(ctx.sampleRate * 0.4); for (let i = 0; i < fade; i++) { const k = i / fade; d[i] *= k; d[len - 1 - i] *= k; }
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination); A.master = master;
    const mk = (type, f, q, g) => { const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const ga = ctx.createGain(); ga.gain.value = g; src.connect(fl); fl.connect(ga); ga.connect(master); return [fl, ga]; };
    const lo = mk('lowpass', 240, 0.7, 0.4), mi = mk('bandpass', 650, 0.8, 0.1), wh = mk('bandpass', 1300, 9, 0.01);
    gLow = lo[1]; gMid = mi[1]; fMid = mi[0]; gWh = wh[1]; fWh = wh[0];
    stepBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.25), ctx.sampleRate); const sd = stepBuf.getChannelData(0);
    for (let i = 0; i < sd.length; i++) sd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / sd.length, 2.2);
    breathBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 1.6), ctx.sampleRate); const bd = breathBuf.getChannelData(0);
    for (let i = 0; i < bd.length; i++) { const t = i / bd.length; bd[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * t) * (0.6 + 0.4 * Math.sin(Math.PI * t * 2)); }
    src.start(); master.gain.setTargetAtTime(A.muted ? 0 : 0.85, ctx.currentTime, 0.6);
  } catch (e) { console.warn('audio unavailable', e); }
};
A.on = function (on) {
  const c = A.ctx; if (!c) return;
  try { if (on && !A.muted) { c.resume(); A.master.gain.setTargetAtTime(0.85, c.currentTime, 0.2); } else { A.master.gain.setTargetAtTime(0, c.currentTime, 0.08); } } catch (e) { /* ignore */ }
};
A.setMuted = function (m) { A.muted = m; try { localStorage.setItem('mw_mute', m ? '1' : '0'); } catch (e) { /* ignore */ } A.on(!m); };
A.wind = function (L, storm) {
  const c = A.ctx; if (!c || c.state !== 'running') return; const n = c.currentTime;
  gLow.gain.setTargetAtTime(0.18 + 0.5 * L + 0.3 * storm, n, 0.25);
  gMid.gain.setTargetAtTime(0.03 + 0.28 * L * L + 0.25 * storm, n, 0.25);
  fMid.frequency.setTargetAtTime(450 + 800 * L, n, 0.3);
  gWh.gain.setTargetAtTime(0.004 + 0.045 * L * L * L + 0.03 * storm, n, 0.3);
  fWh.frequency.setTargetAtTime(1000 + 700 * L + 120 * Math.sin(n * 0.7), n, 0.3);
};
A.step = function (v) {
  const c = A.ctx; if (!c || c.state !== 'running' || A.muted) return;
  const s = c.createBufferSource(); s.buffer = stepBuf; s.playbackRate.value = 0.8 + Math.random() * 0.5;
  const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 380 + Math.random() * 300;
  const g = c.createGain(); g.gain.value = 0.16 + 0.45 * v; s.connect(f); f.connect(g); g.connect(A.master); s.start();
};
A.breathe = function (dt, hr) {           // suit breathing paced by heart rate
  const c = A.ctx; if (!c || c.state !== 'running' || A.muted) return;
  breathT -= dt; if (breathT > 0) return; breathT = 60 / Math.max(10, hr / 4.2);
  const s = c.createBufferSource(); s.buffer = breathBuf; s.playbackRate.value = 0.9 + Math.min(0.5, (hr - 80) / 160);
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 0.9;
  const g = c.createGain(); g.gain.value = 0.05 + Math.min(0.08, (hr - 80) / 900); s.connect(f); f.connect(g); g.connect(A.master); s.start();
};
function beep(freq, dur, vol, when, type) {
  const c = A.ctx; if (!c || c.state !== 'running' || A.muted) return;
  const o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + (when || 0);
  o.type = type || 'sine'; o.frequency.value = freq; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(A.master); o.start(t0); o.stop(t0 + dur + 0.05);
}
A.sfx = {
  alert() { beep(880, 0.13, 0.12); beep(660, 0.16, 0.12, 0.17); },
  ok() { beep(660, 0.12, 0.1); beep(990, 0.2, 0.1, 0.13); },
  sent() { beep(520, 0.07, 0.08); beep(780, 0.07, 0.08, 0.09); beep(1170, 0.14, 0.08, 0.18); },
  scan() { const c = A.ctx; if (!c || c.state !== 'running' || A.muted) return; const o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime;
    o.type = 'sine'; o.frequency.setValueAtTime(300, t0); o.frequency.exponentialRampToValueAtTime(1800, t0 + 1.2); g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.08, t0 + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.4);
    o.connect(g); g.connect(A.master); o.start(t0); o.stop(t0 + 1.5); },
  earth() { beep(1320, 0.06, 0.07, 0, 'square'); beep(1320, 0.06, 0.07, 0.12, 'square'); beep(1760, 0.1, 0.06, 0.24, 'square'); },
  tick() { beep(1200, 0.03, 0.04); }
};
})();
