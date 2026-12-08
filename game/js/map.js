/* Layered 2D map used by the planner, the tactical map, the minimap and the debrief. */
(function () {
'use strict';
const MW = window.MW, T = MW.T;
const L = MW.LAYERS = {};

// colour ramps
function ramp(stops, t) {
  t = T.clamp(t, 0, 1);
  for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) {
    const a = stops[i - 1], b = stops[i], f = (t - a[0]) / (b[0] - a[0]);
    return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
  }
  const l = stops[stops.length - 1]; return [l[1], l[2], l[3]];
}
const ELEV = [[0, 40, 22, 40], [0.25, 92, 42, 70], [0.5, 190, 74, 52], [0.75, 236, 150, 72], [1, 255, 236, 196]];
const ROUGH = [[0, 20, 10, 30], [0.35, 120, 40, 110], [0.7, 240, 110, 60], [1, 255, 240, 150]];
MW.ramps = { ELEV, ROUGH, ramp };

MW.buildLayers = function (texImg) {
  const W = T.W, H = T.H, N = W * H;
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  // imagery
  const img = mk(); img.getContext('2d').drawImage(texImg, 0, 0, W, H); L.img = img;
  // hillshade (sun from the north-west, the map convention)
  const hs = new Float32Array(N), HF = T.HF, RES = T.RES;
  const az = 315 * Math.PI / 180, alt = 40 * Math.PI / 180;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    const dzdx = ((HF[i - W + 1] + 2 * HF[i + 1] + HF[i + W + 1]) - (HF[i - W - 1] + 2 * HF[i - 1] + HF[i + W - 1])) / (8 * RES);
    const dzdy = ((HF[i + W - 1] + 2 * HF[i + W] + HF[i + W + 1]) - (HF[i - W - 1] + 2 * HF[i - W] + HF[i - W + 1])) / (8 * RES);
    const s = Math.atan(1.4 * Math.hypot(dzdx, dzdy)), a = Math.atan2(dzdy, -dzdx);
    hs[i] = Math.max(0, Math.cos(Math.PI / 2 - alt) * Math.cos(s) + Math.sin(Math.PI / 2 - alt) * Math.sin(s) * Math.cos(az - Math.PI / 2 - a));
  }
  const paint = (fn) => { const c = mk(), x = c.getContext('2d'), d = x.createImageData(W, H); for (let i = 0; i < N; i++) { const v = fn(i); d.data[i * 4] = v[0]; d.data[i * 4 + 1] = v[1]; d.data[i * 4 + 2] = v[2]; d.data[i * 4 + 3] = v[3]; } x.putImageData(d, 0, 0); return c; };
  const lo = T.ELO, hi = T.EHI;
  L.elev = paint(i => { if (!T.VAL[i]) return [60, 50, 48, 255]; const c = ramp(ELEV, (T.HM[i] - lo) / (hi - lo)), s = 0.45 + 0.75 * hs[i]; return [c[0] * s, c[1] * s, c[2] * s, 255]; });
  L.slope = paint(i => { if (!T.VAL[i]) return [0, 0, 0, 0]; const s = T.SLP[i];
    return s >= 15 ? [255, 58, 44, 235] : s >= 10 ? [255, 200, 60, 205] : s >= 5 ? [150, 230, 120, 120] : [70, 230, 190, 70]; });
  let rmax = 0; for (let i = 0; i < N; i++) if (T.RGH[i] > rmax) rmax = T.RGH[i];
  const rref = Math.min(rmax, 3);
  L.rough = paint(i => { if (!T.VAL[i]) return [0, 0, 0, 0]; const c = ramp(ROUGH, Math.sqrt(T.RGH[i] / rref)); return [c[0], c[1], c[2], 210]; });
  L.nogo = paint(i => { const x = i % W, y = (i / W) | 0;
    if (!T.VAL[i]) return ((x + y) % 8 < 2) ? [200, 200, 200, 120] : [30, 30, 30, 90];
    return T.SLP[i] > 15 ? (((x - y) % 6 + 6) % 6 < 3 ? [255, 40, 30, 230] : [140, 10, 10, 170]) : [0, 0, 0, 0]; });
  L.hs = hs;
};

/* ---------- MapView ---------- */
class MapView {
  constructor(canvas, opt) {
    this.c = canvas; this.x = canvas.getContext('2d'); this.opt = Object.assign({ interactive: true, pad: 12 }, opt || {});
    this.layers = { base: 'img', slope: false, rough: false, nogo: false, known: true };
    this.k = 1; this.ox = 0; this.oy = 0; this.fitted = false; this.ptrs = new Map(); this.onTap = null;
    if (this.opt.interactive) this.bind();
  }
  size() {
    const dpr = Math.min(2, devicePixelRatio || 1), w = this.c.clientWidth, h = this.c.clientHeight;
    if (this.c.width !== Math.round(w * dpr) || this.c.height !== Math.round(h * dpr)) { this.c.width = Math.round(w * dpr); this.c.height = Math.round(h * dpr); this.fitted = false; }
    this.dpr = dpr; this.w = w; this.h = h;
  }
  fit() {
    const p = this.opt.pad, sx = (this.w - 2 * p) / T.SIZE_X, sz = (this.h - 2 * p) / T.SIZE_Z;
    this.k = Math.min(sx, sz); this.k0 = this.k;
    this.ox = (this.w - T.SIZE_X * this.k) / 2; this.oy = (this.h - T.SIZE_Z * this.k) / 2; this.fitted = true;
  }
  toScreen(x, z) { return [this.ox + x * this.k, this.oy + z * this.k]; }
  toWorld(sx, sy) { return [(sx - this.ox) / this.k, (sy - this.oy) / this.k]; }
  zoomAt(sx, sy, f) {
    const k2 = T.clamp(this.k * f, this.k0 * 0.8, this.k0 * 14), [wx, wz] = this.toWorld(sx, sy);
    this.k = k2; this.ox = sx - wx * k2; this.oy = sy - wz * k2; this.dirty = true;
  }
  centerOn(x, z, k) { if (k) this.k = k; this.ox = this.w / 2 - x * this.k; this.oy = this.h / 2 - z * this.k; }
  bind() {
    const c = this.c; let down = null;
    c.addEventListener('wheel', e => { e.preventDefault(); const r = c.getBoundingClientRect(); this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); const r = c.getBoundingClientRect(); this.ptrs.set(e.pointerId, [e.clientX - r.left, e.clientY - r.top]); down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 }; });
    c.addEventListener('pointermove', e => {
      if (!this.ptrs.has(e.pointerId)) return; const r = c.getBoundingClientRect(), p = [e.clientX - r.left, e.clientY - r.top], prev = this.ptrs.get(e.pointerId);
      if (this.ptrs.size === 2) {
        const [a, b] = [...this.ptrs.values()], d0 = Math.hypot(a[0] - b[0], a[1] - b[1]);
        this.ptrs.set(e.pointerId, p); const [a2, b2] = [...this.ptrs.values()], d1 = Math.hypot(a2[0] - b2[0], a2[1] - b2[1]);
        if (d0 > 0) this.zoomAt((a2[0] + b2[0]) / 2, (a2[1] + b2[1]) / 2, d1 / d0); if (down) down.moved += 99; return;
      }
      this.ox += p[0] - prev[0]; this.oy += p[1] - prev[1]; this.ptrs.set(e.pointerId, p); this.dirty = true;
      if (down) down.moved += Math.abs(p[0] - prev[0]) + Math.abs(p[1] - prev[1]);
    });
    const up = e => {
      const r = c.getBoundingClientRect(), p = [e.clientX - r.left, e.clientY - r.top];
      if (down && down.moved < 8 && this.ptrs.size === 1 && this.onTap) { const [wx, wz] = this.toWorld(p[0], p[1]); this.onTap(wx, wz, p); }
      this.ptrs.delete(e.pointerId); if (!this.ptrs.size) down = null;
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', e => { this.ptrs.delete(e.pointerId); down = null; });
  }
  // state: { routes:[{pts,color,width,dash,alpha}], sites:[{x,z,label,state,order}], hab, hazards:[{x,z,r,kind,known}], player:{x,z,yaw}, track:[[x,z]], scan:{x,z,r} }
  draw(st) {
    this.size(); if (!this.fitted) this.fit();
    const x = this.x, d = this.dpr, k = this.k;
    x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, this.w, this.h);
    x.fillStyle = '#160805'; x.fillRect(0, 0, this.w, this.h);
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    const W = T.SIZE_X * k, H = T.SIZE_Z * k, ly = this.layers;
    x.save(); x.translate(this.ox, this.oy);
    x.drawImage(ly.base === 'elev' ? L.elev : L.img, 0, 0, W, H);
    if (ly.base === 'img') { x.globalAlpha = 0.22; x.globalCompositeOperation = 'multiply'; x.drawImage(L.elev, 0, 0, W, H); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; }
    if (ly.rough) { x.globalAlpha = 0.85; x.drawImage(L.rough, 0, 0, W, H); x.globalAlpha = 1; }
    if (ly.slope) { x.globalAlpha = 0.9; x.drawImage(L.slope, 0, 0, W, H); x.globalAlpha = 1; }
    if (ly.nogo) { x.imageSmoothingEnabled = k > 0.25 ? false : true; x.drawImage(L.nogo, 0, 0, W, H); x.imageSmoothingEnabled = true; }
    x.strokeStyle = 'rgba(255,190,150,.35)'; x.lineWidth = 1; x.strokeRect(0, 0, W, H);
    x.restore();
    const S = (px, pz) => this.toScreen(px, pz);
    // grid scale bar
    this.scaleBar();
    // hazards
    (st.hazards || []).forEach(h => {
      if (!h.known && !this.opt.reveal) return; if (h.learned && !ly.known) return;
      const [cx, cy] = S(h.x, h.z), r = (h.r + (h.buf || 0)) * k;
      x.beginPath(); x.arc(cx, cy, Math.max(4, r), 0, 6.2832);
      x.fillStyle = h.kind === 'sand' ? 'rgba(255,190,90,.22)' : 'rgba(255,60,45,.22)'; x.fill();
      x.setLineDash([5, 4]); x.strokeStyle = h.kind === 'sand' ? '#ffbe5a' : '#ff4a3d'; x.lineWidth = 1.6; x.stroke(); x.setLineDash([]);
      if (r > 14) { x.fillStyle = '#ffd9d2'; x.font = '600 11px var(--mono, monospace)'; x.textAlign = 'center'; x.fillText(h.kind === 'sand' ? '≋' : '⚠', cx, cy + 4); }
    });
    // track
    if (st.track && st.track.length > 1) {
      x.beginPath(); st.track.forEach((p, i) => { const [a, b] = S(p[0], p[1]); i ? x.lineTo(a, b) : x.moveTo(a, b); });
      x.strokeStyle = 'rgba(255,255,255,.95)'; x.lineWidth = 2.2; x.lineJoin = 'round'; x.stroke();
    }
    // routes
    (st.routes || []).forEach(r => {
      if (!r.pts || r.pts.length < 2) return;
      x.beginPath(); r.pts.forEach((p, i) => { const [a, b] = S(p[0], p[1]); i ? x.lineTo(a, b) : x.moveTo(a, b); });
      x.lineJoin = 'round'; x.lineCap = 'round';
      if (!r.dash) { x.strokeStyle = 'rgba(20,6,3,.65)'; x.lineWidth = (r.width || 3) + 3; x.stroke(); }
      x.setLineDash(r.dash || []); x.strokeStyle = r.color; x.globalAlpha = r.alpha || 1; x.lineWidth = r.width || 3; x.stroke(); x.setLineDash([]); x.globalAlpha = 1;
    });
    // scan ring
    if (st.scan) { const [a, b] = S(st.scan.x, st.scan.z); x.beginPath(); x.arc(a, b, st.scan.r * k, 0, 6.2832); x.strokeStyle = 'rgba(77,242,204,.8)'; x.lineWidth = 1.5; x.stroke(); }
    // habitat
    if (st.hab) { const [a, b] = S(st.hab.x, st.hab.z); x.fillStyle = '#fff'; x.strokeStyle = '#2a0d04'; x.lineWidth = 2; x.beginPath(); x.rect(a - 6, b - 6, 12, 12); x.fill(); x.stroke();
      if (this.opt.labels) { x.fillStyle = '#fff'; x.font = '600 12px system-ui, sans-serif'; x.textAlign = 'center'; x.fillText(MW.t('home'), a, b - 11); } }
    // sites
    (st.sites || []).forEach(s => {
      const [a, b] = S(s.x, s.z), sel = s.order > 0, done = s.state === 'done', r = sel || done ? 11 : 8;
      x.beginPath(); x.arc(a, b, r + 3, 0, 6.2832); x.fillStyle = 'rgba(20,6,3,.6)'; x.fill();
      x.beginPath(); x.arc(a, b, r, 0, 6.2832);
      x.fillStyle = done ? '#4df2cc' : s.state === 'next' ? '#ffd2a0' : sel ? '#ff8a4c' : 'rgba(255,220,200,.25)'; x.fill();
      x.strokeStyle = sel || done ? '#2a0d04' : '#ffd8c4'; x.lineWidth = 1.6; x.stroke();
      x.fillStyle = sel || done ? '#2a0d04' : '#ffe9dc'; x.font = '700 11px system-ui, sans-serif'; x.textAlign = 'center';
      x.fillText(done ? '✓' : sel ? String(s.order) : '+', a, b + 4);
      if (this.opt.labels && s.label && (k > this.k0 * 1.15 || this.w > 520)) {
        x.font = '600 12px "IBM Plex Sans Arabic", system-ui, sans-serif'; const tw = x.measureText(s.label).width;
        x.fillStyle = 'rgba(20,6,3,.72)'; x.fillRect(a - tw / 2 - 6, b + r + 5, tw + 12, 19);
        x.fillStyle = '#ffe9dc'; x.fillText(s.label, a, b + r + 19);
      }
    });
    // player
    if (st.player) {
      const [a, b] = S(st.player.x, st.player.z); x.save(); x.translate(a, b); x.rotate(st.player.yaw);
      x.fillStyle = 'rgba(255,236,215,.2)'; x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, 34, -Math.PI / 2 - 0.7, -Math.PI / 2 + 0.7); x.closePath(); x.fill();
      x.fillStyle = '#fff'; x.strokeStyle = '#2a0d04'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(0, -9); x.lineTo(6, 6); x.lineTo(0, 3); x.lineTo(-6, 6); x.closePath(); x.fill(); x.stroke(); x.restore();
    }
    // north arrow
    x.fillStyle = 'rgba(20,6,3,.6)'; x.beginPath(); x.arc(this.w - 22, 22, 14, 0, 6.2832); x.fill();
    x.fillStyle = '#ffe9dc'; x.font = '700 11px system-ui'; x.textAlign = 'center'; x.fillText('N', this.w - 22, 26);
    x.beginPath(); x.moveTo(this.w - 22, 6); x.lineTo(this.w - 26, 13); x.lineTo(this.w - 18, 13); x.closePath(); x.fill();
  }
  scaleBar() {
    if (this.opt.noScale) return;
    const x = this.x, cand = [100, 200, 500, 1000, 2000, 5000]; let m = cand[0];
    for (const c of cand) if (c * this.k < this.w * 0.22) m = c;
    const px = m * this.k, X = 14, Y = this.h - 16;
    x.fillStyle = 'rgba(20,6,3,.6)'; x.fillRect(X - 6, Y - 18, px + 12, 26);
    x.fillStyle = '#ffe9dc'; x.fillRect(X, Y, px, 3); x.fillRect(X, Y - 5, 2, 8); x.fillRect(X + px - 2, Y - 5, 2, 8);
    x.font = '600 11px system-ui'; x.textAlign = 'left'; x.fillText(m >= 1000 ? (m / 1000) + ' km' : m + ' m', X, Y - 6);
  }
}
MW.MapView = MapView;

/* ---------- elevation profile ---------- */
MW.drawProfile = function (canvas, prof, stopsAt, cursor) {
  const dpr = Math.min(2, devicePixelRatio || 1), w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const x = canvas.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h);
  if (!prof || prof.length < 2) return;
  const L = prof[prof.length - 1][0]; let lo = 1e9, hi = -1e9; prof.forEach(p => { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); });
  const padT = 14, padB = 18, padL = 4, padR = 4, rng = Math.max(40, hi - lo);
  const X = d => padL + d / L * (w - padL - padR), Y = e => padT + (1 - (e - lo) / rng) * (h - padT - padB);
  x.beginPath(); x.moveTo(X(0), h - padB); prof.forEach(p => x.lineTo(X(p[0]), Y(p[1]))); x.lineTo(X(L), h - padB); x.closePath();
  const g = x.createLinearGradient(0, padT, 0, h - padB); g.addColorStop(0, 'rgba(255,138,76,.45)'); g.addColorStop(1, 'rgba(255,138,76,.04)'); x.fillStyle = g; x.fill();
  for (let i = 1; i < prof.length; i++) {
    const a = prof[i - 1], b = prof[i], s = b[2];
    x.strokeStyle = s >= 15 ? '#ff4a3d' : s >= 10 ? '#ffd24d' : '#4df2cc'; x.lineWidth = 2.2;
    x.beginPath(); x.moveTo(X(a[0]), Y(a[1])); x.lineTo(X(b[0]), Y(b[1])); x.stroke();
  }
  x.fillStyle = 'rgba(255,233,220,.75)'; x.font = '500 10px "IBM Plex Mono", monospace'; x.textAlign = 'left';
  x.fillText(Math.round(hi) + ' m', padL + 2, padT - 3); x.fillText(Math.round(lo) + ' m', padL + 2, h - 5);
  x.textAlign = 'right'; x.fillText((L / 1000).toFixed(1) + ' km', w - padR, h - 5);
  (stopsAt || []).forEach((d, i) => { const px = X(d); x.strokeStyle = 'rgba(255,233,220,.5)'; x.setLineDash([3, 3]); x.beginPath(); x.moveTo(px, padT); x.lineTo(px, h - padB); x.stroke(); x.setLineDash([]);
    x.fillStyle = '#ff8a4c'; x.beginPath(); x.arc(px, padT + 2, 7, 0, 6.2832); x.fill(); x.fillStyle = '#2a0d04'; x.textAlign = 'center'; x.font = '700 9px system-ui'; x.fillText(String(i + 1), px, padT + 5); });
  if (cursor != null) { const px = X(cursor); x.strokeStyle = '#fff'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(px, padT); x.lineTo(px, h - padB); x.stroke(); }
};
})();
