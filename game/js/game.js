/* Game flow: loading -> title -> planner -> EVA -> debrief. Input, HUD, hazards, re-routing, storm, Earth comms, scoring. */
(function () {
'use strict';
const MW = window.MW, T = MW.T, Wd = MW.W3, A = MW.A, t = MW.t;
const $ = id => document.getElementById(id);
const clamp = T.clamp;
const RES = D.res;
const HOME = { x: D.hab[0] * RES, z: D.hab[1] * RES };
const SITES = D.sites.map(s => ({ id: s.id, x: s.x * RES, z: s.y * RES, value: s.value, task: s.task }));
const SITE = Object.fromEntries(SITES.map(s => [s.id, s]));
const FIELD0 = { kind: 'field', x: D.obstacle.x * RES, z: D.obstacle.y * RES, r: D.obstacle.r, buf: D.obstacle.buf };
const isTouch = matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window && innerWidth < 1100);
if (isTouch) document.body.classList.add('touch');
let quality = isTouch ? 'medium' : 'high';
try { const q = localStorage.getItem('mw_q'); if (q === 'high' || q === 'medium' || q === 'low') quality = q; } catch (e) { /* ignore */ }
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
};
let mode = 'loading';
const fmtKm = m => (m / 1000).toFixed(2) + ' km';
const fmtHM = min => { const m = Math.max(0, Math.round(min)); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };

/* ================= i18n ================= */
function applyLang() {
  const L = MW.lang; document.documentElement.lang = L; document.documentElement.dir = MW.TX[L].dir;
  document.querySelectorAll('[data-t]').forEach(e => { const v = t(e.dataset.t); if (typeof v === 'string') e.textContent = v; });
  $('bLang').textContent = t('lang');
  $('bQual').textContent = t('quality') + ': ' + t({ high: 'qHigh', medium: 'qMedium', low: 'qLow' }[quality]);
  $('bSound').textContent = t('sound') + ': ' + (A.muted ? '✕' : '✓');
  const ctl = t('ctl').map(r => `<kbd>${r[0]}</kbd><span>${r[1]}</span>`).join('') + (isTouch ? `<kbd>☝</kbd><span>${t('touchHint')}</span>` : '');
  $('ctlList').innerHTML = ctl; $('ctlList2').innerHTML = ctl;
  $('aboutList').innerHTML = t('about').map(r => `<b>${r[0]}</b><p>${r[1]}</p>`).join('');
  if (mode === 'planner') renderPlanner();
  if (mode === 'eva') { buildLabels(); updateHUD(true); }
}
function setLang(l) { MW.lang = l; store.set('mw_lang', l); try { localStorage.setItem('mw_lang', l); } catch (e) { /* ignore */ } applyLang(); }

function toast(msg) { const e = $('toast'); e.textContent = msg; e.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => e.classList.remove('on'), 2600); }
function show(id, on) { $(id).classList.toggle('show', on); }

/* ================= boot ================= */
const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
const frameWait = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
async function boot() {
  $('logoL').src = LOGO; $('logoT').src = LOGO; $('favicon').href = LOGO;
  applyLang();
  const step = async (i, f) => { $('lstep').textContent = t('loading')[i]; $('lbar').style.width = (i * 25 + 8) + '%'; await frameWait(); await f(); };
  let pack, tex;
  try {
    await step(0, async () => {
      [pack, tex] = await Promise.all([loadImg(PACK), loadImg(TEXSRC)]);
      const c = document.createElement('canvas'); c.width = D.W; c.height = D.H; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(pack, 0, 0);
      T.decode(x.getImageData(0, 0, D.W, D.H).data);
    });
    await step(1, async () => { MW.buildLayers(tex); });
    await step(2, async () => { Wd.init($('gl'), quality, tex); });
    await step(3, async () => {
      const first = D.route[Math.min(6, D.route.length - 1)];
      Wd.buildHabitat(HOME, { x: first[0] * RES, z: first[1] * RES });
      Wd.buildBoulderField(FIELD0);
      Wd.buildBeacons([]);
      Wd.updateRocks(HOME.x, HOME.z, true);
      Wd.renderer.compile(Wd.scene, Wd.camera);
    });
  } catch (e) {
    console.error(e); $('lstep').textContent = 'Error: ' + (e && e.message || e); $('lstep').style.color = '#ff8a7a'; return;
  }
  $('lbar').style.width = '100%';
  setupUI(); bindInput();
  addEventListener('resize', onResize); onResize();
  show('loading', false); toTitle();
  requestAnimationFrame(loop);
}

/* ================= title ================= */
function toTitle() {
  mode = 'title'; show('title', true); show('planner', false); $('hud').classList.add('off');
  ['ovPause', 'ovEnd', 'ovTac'].forEach(i => show(i, false));
  Wd.setStorm(0); Wd.U.uAR.value = 0; Wd.U.uScanA.value = 0;
  Wd.updateRoute([], 0, 0xffffff);
}
function titleCamera(time) {
  const cx = T.SIZE_X * 0.52, cz = T.SIZE_Z * 0.55, a = time * 0.025 + 2.2, R = 2300;
  const px = cx + Math.cos(a) * R, pz = cz + Math.sin(a) * R;
  const cam = Wd.camera; cam.position.set(px, Wd.y(px, pz) + 210, pz);
  const lx = cx + Math.cos(a + 0.9) * 900, lz = cz + Math.sin(a + 0.9) * 900;
  cam.lookAt(lx, Wd.y(lx, lz) + 40, lz);
  Wd.updateRocks(px, pz);
}

/* ================= planner ================= */
const PL = { mode: 'guided', sel: D.guided.slice(), custom: [], profile: 'balanced', res: null, map: null, busy: false };
function learned() { return store.get('mw_hazards_v1', []); }
function openPlanner(m) {
  mode = 'planner'; show('title', false); show('planner', true); $('hud').classList.add('off');
  ['ovPause', 'ovEnd', 'ovTac'].forEach(i => show(i, false));
  if (m) PL.mode = m;
  PL.sel = PL.mode === 'guided' ? D.guided.slice() : PL.custom.slice();
  if (!PL.map) {
    PL.map = new MW.MapView($('pmap'), { labels: true, pad: 16 });
    PL.map.onTap = (wx, wz, p) => {
      if (PL.mode !== 'custom') { toast(t('plPick')); return; }
      let best = null, bd = 1e9; SITES.forEach(s => { const [sx, sy] = PL.map.toScreen(s.x, s.z), d = Math.hypot(sx - p[0], sy - p[1]); if (d < bd) { bd = d; best = s; } });
      if (best && bd < 28) toggleSite(best.id);
    };
  }
  PL.map.fitted = false; PL.dirty = true; renderPlanner(); replan();
}
function toggleSite(id) {
  const i = PL.sel.indexOf(id);
  if (i >= 0) PL.sel.splice(i, 1); else { if (PL.sel.length >= 4) { toast(t('plPick')); return; } PL.sel.push(id); }
  PL.custom = PL.sel.slice(); renderPlanner(); replan();
}
function renderPlanner() {
  document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.m === PL.mode));
  document.querySelectorAll('#profSeg button').forEach(b => b.classList.toggle('on', b.dataset.p === PL.profile));
  $('profDesc').textContent = t({ safe: 'pSafeD', balanced: 'pBalancedD', fast: 'pFastD' }[PL.profile]);
  $('pickHelp').textContent = PL.mode === 'custom' ? t('plPick') + ' ' + t('plOrder') : t('plOrder');
  $('siteList').innerHTML = SITES.map(s => {
    const n = PL.sel.indexOf(s.id) + 1, S = MW.site(s.id), d = Math.hypot(s.x - HOME.x, s.z - HOME.z);
    if (PL.mode === 'guided' && !n) return '';
    return `<button type="button" class="site${n ? ' on' : ''}" data-id="${s.id}" ${PL.mode === 'guided' ? 'disabled' : ''}><span class="n">${n || '+'}</span><span><b>${S[0]}</b><small>${MW.TX[MW.lang].tasks[s.task]} · ${(d / 1000).toFixed(1)} ${t('km')}</small></span><span class="pts">${s.value}</span></button>`;
  }).join('');
  $('siteList').querySelectorAll('.site').forEach(b => b.onclick = () => { if (PL.mode === 'custom') toggleSite(b.dataset.id); });
  const lay = PL.map ? PL.map.layers : null;
  if (lay) {
    const items = [['img', t('lImg'), lay.base === 'img'], ['elev', t('lElev'), lay.base === 'elev'], ['slope', t('lSlope'), lay.slope], ['rough', t('lRough'), lay.rough], ['nogo', t('lNogo'), lay.nogo], ['known', t('lKnown'), lay.known]];
    const html = items.map(i => `<button type="button" data-l="${i[0]}" class="${i[2] ? 'on' : ''}">${i[1]}</button>`).join('');
    $('layerBar').innerHTML = html;
    $('layerBar').querySelectorAll('button').forEach(b => b.onclick = () => { layerToggle(PL.map, b.dataset.l); renderPlanner(); });
    renderLegend($('legend'), lay);
  }
  const kn = learned().length;
  $('known').innerHTML = kn ? `${t('plKnownN', kn)} · <a href="#" id="clearKnown">${t('plClear')}</a>` : '';
  if (kn) $('clearKnown').onclick = e => { e.preventDefault(); store.set('mw_hazards_v1', []); renderPlanner(); replan(); };
  renderStats();
}
function layerToggle(map, l) {
  const ly = map.layers;
  if (l === 'img' || l === 'elev') ly.base = l; else ly[l] = !ly[l];
}
function renderLegend(el, ly) {
  let h = '';
  if (ly.slope) h += `<span><i style="background:#46e6be"></i>${t('legSafe')}</span><span><i style="background:#ffc83c"></i>${t('legCaution')}</span><span><i style="background:#ff3a2c"></i>${t('legNogo')}</span>`;
  if (ly.base === 'elev') h += `<span>${t('legLow')} <i class="ramp" style="background:linear-gradient(90deg,#28162a,#5c2a46,#be4a34,#ec9648,#ffecc4)"></i> ${t('legHigh')}</span><span style="direction:ltr">${Math.round(T.ELO)} → ${Math.round(T.EHI)} m</span>`;
  if (ly.rough) h += `<span>${t('lRough')}: ${t('legLow')} <i class="ramp" style="background:linear-gradient(90deg,#140a1e,#782c6e,#f06e3c,#fff096)"></i> ${t('legHigh')}</span>`;
  el.innerHTML = h;
}
function replan() {
  PL.res = null; PL.busy = true; renderStats();
  clearTimeout(replan.h);
  replan.h = setTimeout(() => {
    const stops = PL.sel.map(id => SITE[id]);
    if (!stops.length) { PL.busy = false; PL.res = { empty: true }; renderStats(); return; }
    const hz = learned();
    PL.res = T.planMission(PL.profile, stops, hz, HOME); PL.busy = false; renderStats();
  }, 40);
}
function renderStats() {
  PL.dirty = true;
  const r = PL.res, st = r && r.stats;
  const cell = (k, v) => `<div><small>${t(k)}</small><b>${v}</b></div>`;
  $('stats').innerHTML = st ? cell('sDist', fmtKm(st.len)) + cell('sClimb', '+' + Math.round(st.up) + ' m') + cell('sMaxS', st.maxS.toFixed(1) + '°') + cell('sTime', fmtHM(st.min) + ' ' + t('h')) + cell('sPwr', Math.round(st.pwr) + '%') + cell('sO2', Math.round(st.o2) + '%')
    : ['sDist', 'sClimb', 'sMaxS', 'sTime', 'sPwr', 'sO2'].map(k => cell(k, '–')).join('');
  const w = $('pWarn'); w.className = 'warn';
  let ok = false;
  if (PL.busy) w.textContent = t('plComputing');
  else if (!r || r.empty) w.textContent = t('plNone');
  else if (r.error) { w.textContent = t('plUnreach'); w.classList.add('bad'); }
  else if (st.o2 > 100) { w.textContent = t('plOver'); w.classList.add('bad'); }
  else if (st.o2 > 85) { w.textContent = t('plTight'); w.classList.add('mid'); ok = true; }
  else { w.textContent = t('plOk'); w.classList.add('good'); ok = true; }
  $('o2plan').textContent = st ? Math.round(st.o2) + '%' : '–';
  const b = $('o2planB'); b.style.width = st ? Math.min(100, st.o2) + '%' : '0'; b.className = st && st.o2 > 100 ? 'low' : st && st.o2 > 85 ? 'mid' : '';
  $('o2res').style.insetInlineStart = '85%';
  $('pBegin').disabled = !ok;
  if (st) {
    let acc = 0; const at = [];
    r.legs.forEach((l, i) => { for (let k = 1; k < l.length; k++) acc += Math.hypot(l[k][0] - l[k - 1][0], l[k][1] - l[k - 1][1]); if (i < r.legs.length - 1) at.push(acc); });
    MW.drawProfile($('prof'), st.prof, at);
  } else MW.drawProfile($('prof'), null);
}
function drawPlannerMap() {
  const r = PL.res;
  const sites = SITES.map(s => ({ x: s.x, z: s.z, label: MW.site(s.id)[0], order: PL.sel.indexOf(s.id) + 1, state: '' }))
    .filter(s => PL.mode === 'custom' || s.order);
  const routes = r && r.legs ? [{ pts: r.legs.flat(), color: { safe: '#4df2cc', balanced: '#ffc08a', fast: '#ff8a4c' }[PL.profile], width: 3.4 }] : [];
  const hz = learned().map(h => Object.assign({ known: true, learned: true }, h));
  PL.map.draw({ routes, sites, hab: HOME, hazards: hz });
}

/* ================= EVA state ================= */
let G = null;
const keys = {};
function beginEVA(sameMission) {
  if (!sameMission) {
    const r = PL.res; if (!r || !r.legs) return;
    MW.mission = { stops: PL.sel.map(id => SITE[id]), legs: r.legs, profile: PL.profile, est: r.stats };
  }
  const M = MW.mission;
  const route = flatLegs(M.legs);
  // hazards: what the crew already knows + what orbit cannot see
  const hz = learned().map(h => Object.assign({}, h, { known: true, learned: true }));
  const knownField = hz.some(h => h.kind === 'field' && Math.hypot(h.x - FIELD0.x, h.z - FIELD0.z) < 80);
  if (!knownField) hz.push(Object.assign({}, FIELD0, { known: false }));
  const sand = placeSand(route, M.stops, hz); if (sand) hz.push(sand);
  const al = Wd.airlock();
  G = {
    x: al.x, z: al.z, yaw: 0, pitch: -0.05, eye: 0, vx: 0, vz: 0, bob: 0,
    route, planned: route.map(p => p.slice()), ri: 0, rerouted: false,
    stops: M.stops.map(s => Object.assign({ done: false }, s)), stage: 0,
    hazards: hz, sci: 0, saf: 1000, rr: 0, detected: 0, o2: 100, pwr: 100, hr: 76, sim: 0, dist: 0,
    track: [[al.x, al.z]], auto: true, warp: false, ar: false, paused: false, ended: false,
    taskT: 0, scan: null, scanCD: 0, earthQ: [], lastEarth: '', msgT: 0, hint: '', steepT: 0,
    storm: null, wind: { level: 0.35, target: 0.35, next: 2, ang: 0.4 }, lastSlope: 0, terr: 'safe', fieldPen: false, sandPen: false,
    leftHab: false, o2warned: 0, t0: performance.now()
  };
  const est = M.est ? M.est.min : 300, guided = PL.mode === 'guided';
  if (guided || Math.random() < 0.65) { const s0 = est * (0.28 + Math.random() * 0.22); G.storm = { start: s0, dur: 40 + Math.random() * 20, k: 0, on: false }; }
  G.earthQ.push({ at: 12, key: 'e_start' });
  // face the route
  const p1 = route[Math.min(8, route.length - 1)]; G.yaw = Math.atan2(p1[0] - G.x, -(p1[1] - G.z));
  G.ri = nearestIdx(G.x, G.z, 0, 40);
  G.eye = Wd.y(G.x, G.z) + 1.75;
  // world
  Wd.buildBeacons(G.stops); G.stops.forEach((s, i) => Wd.setBeaconState(i, i === 0 ? 'next' : 'todo'));
  Wd.buildSand(sand);
  G.hazards.filter(h => h.known).forEach(h => { h.ring = Wd.addHazardRing(h); });
  Wd.setStorm(0); Wd.U.uAR.value = 0;
  Wd.updateRoute(G.route, G.ri, 0xffe2c8); Wd.updateRocks(G.x, G.z, true);
  mode = 'eva'; show('title', false); show('planner', false); $('hud').classList.remove('off');
  ['ovPause', 'ovEnd', 'ovTac'].forEach(i => show(i, false));
  A.init(); A.on(true);
  buildLabels(); updateHUD(true); setAuto(true);
  say(t('mStart'), 'info', 6);
  $('gl').focus();
}
function flatLegs(legs) { const out = []; legs.forEach((l, i) => l.forEach((p, k) => { if (i > 0 && k === 0) return; out.push(p.slice()); })); return out; }
function placeSand(route, stops, hz) {
  let L = 0; const cum = [0]; for (let i = 1; i < route.length; i++) { L += Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1]); cum.push(L); }
  for (let tries = 0; tries < 40; tries++) {
    const f = 0.3 + Math.random() * 0.45, target = L * f; let i = cum.findIndex(c => c >= target); if (i < 1) continue;
    const [x, z] = route[i];
    const far = [HOME].concat(stops).every(s => Math.hypot(s.x - x, s.z - z) > 320) && hz.every(h => Math.hypot(h.x - x, h.z - z) > h.r + 220);
    if (far) return { kind: 'sand', x, z, r: 75, buf: 25, known: false };
  }
  return null;
}
function nearestIdx(x, z, from, span) {
  let bi = from, bd = 1e12; const R = G.route;
  for (let i = Math.max(0, from); i < Math.min(R.length, from + span); i++) { const d = (R[i][0] - x) ** 2 + (R[i][1] - z) ** 2; if (d < bd) { bd = d; bi = i; } }
  return bi;
}
const target = () => G.stage < G.stops.length ? G.stops[G.stage] : HOME;
const routeLeft = () => { let L = 0; const R = G.route; for (let i = Math.max(1, G.ri); i < R.length; i++) L += Math.hypot(R[i][0] - R[i - 1][0], R[i][1] - R[i - 1][1]); if (R[G.ri]) L += Math.hypot(R[G.ri][0] - G.x, R[G.ri][1] - G.z); return L; };
const knownHz = () => G.hazards.filter(h => h.known);
function replanFromHere() {
  const wps = [{ x: G.x, z: G.z }].concat(G.stops.filter(s => !s.done), [HOME]);
  const prof = MW.mission.profile, hz = knownHz(), blk = T.buildBlock(prof, hz), legs = [];
  // if we are standing inside a hazard, the first leg may cross it to get out
  const inside = hz.filter(h => Math.hypot(G.x - h.x, G.z - h.z) < h.r + (h.buf || 20));
  const hz0 = inside.length ? hz.filter(h => !inside.includes(h)) : hz, blk0 = inside.length ? T.buildBlock(prof, hz0) : blk;
  for (let i = 0; i < wps.length - 1; i++) {
    const H0 = i === 0 ? hz0 : hz, B0 = i === 0 ? blk0 : blk;
    let leg = T.planLeg(prof, wps[i].x, wps[i].z, wps[i + 1].x, wps[i + 1].z, H0, B0);
    if (!leg && prof !== 'fast') leg = T.planLeg('fast', wps[i].x, wps[i].z, wps[i + 1].x, wps[i + 1].z, H0);
    if (!leg) return false;
    legs.push(leg);
  }
  G.route = flatLegs(legs); G.ri = 0; G.rerouted = true; Wd.updateRoute(G.route, 0, 0x4df2cc); return true;
}
function routeHits(h) { const rr = (h.r + (h.buf || 20)) ** 2; for (let i = G.ri; i < G.route.length; i++) if ((G.route[i][0] - h.x) ** 2 + (G.route[i][1] - h.z) ** 2 < rr) return true; return false; }
function remember(h) {
  const L = learned(); if (L.some(o => o.kind === h.kind && Math.hypot(o.x - h.x, o.z - h.z) < 60)) return;
  L.push({ kind: h.kind, x: Math.round(h.x), z: Math.round(h.z), r: h.r, buf: h.buf || 20 }); store.set('mw_hazards_v1', L.slice(-12));
}
function detect(h, viaScan) {
  if (h.known) return; h.known = true; h.ring = Wd.addHazardRing(h); remember(h);
  const name = t(h.kind === 'sand' ? 'kSand' : 'kField');
  if (viaScan) { G.sci += 120; G.detected++; }
  if (routeHits(h) || !viaScan) {
    if (replanFromHere()) {
      G.rr++; A.sfx.sent(); say(viaScan ? t('scanFound', name) : t('lateFound', name), viaScan ? 'ok' : 'danger', 6);
      G.earthQ.push({ at: G.sim + 24, key: 'e_ack' }); setTimeout(() => { if (G && !G.ended) say(t('earthSent'), 'earth', 5); }, 6200);
    } else say(t('noRoute'), 'danger', 5);
  } else say(t('scanClear', name), 'ok', 5);
}
function startScan() {
  if (!G || G.paused || G.ended) return;
  if (G.scanCD > 0 || G.scan) { say(t('scanBusy'), 'info', 2); return; }
  G.scan = { x: G.x, z: G.z, t: 0, found: 0 }; G.pwr = Math.max(0, G.pwr - 0.4); A.sfx.scan();
}

/* ================= input ================= */
let drag = null; const joy = { x: 0, y: 0, id: null, ox: 0, oy: 0 };
function bindInput() {
  addEventListener('keydown', e => {
    if (mode !== 'eva') { if (e.code === 'Escape') { if ($('ovAbout').classList.contains('show')) show('ovAbout', false); } return; }
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    keys[e.code] = true;
    if (G.ended) return;
    if (e.code === 'KeyM') { toggleTac(); return; }
    if (e.code === 'KeyP' || e.code === 'Escape') { if ($('ovTac').classList.contains('show')) toggleTac(false); else togglePause(); return; }
    if (G.paused) return;
    if (e.code === 'KeyH') startScan();
    if (e.code === 'KeyR') setAuto(!G.auto);
    if (e.code === 'KeyT') setWarp(!G.warp);
    if (e.code === 'KeyV') setAR(!G.ar);
    if (e.code === 'KeyF') pressF();
  });
  addEventListener('keyup', e => { keys[e.code] = false; });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
  document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'eva' && G && !G.ended && !G.paused) togglePause(true); });
  const gl = $('gl');
  gl.addEventListener('pointerdown', e => {
    if (mode !== 'eva' || !G || G.paused) return;
    const w = gl.clientWidth;
    if (e.pointerType === 'touch' && e.clientX < w * 0.42) { if (joy.id === null) { joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY; try { gl.setPointerCapture(e.pointerId); } catch (_) { /* */ } } return; }
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; try { gl.setPointerCapture(e.pointerId); } catch (_) { /* */ }
  });
  gl.addEventListener('pointermove', e => {
    if (joy.id === e.pointerId) {
      const dx = e.clientX - joy.ox, dy = e.clientY - joy.oy, m = Math.hypot(dx, dy), k = Math.min(1, m / 55);
      joy.x = m ? dx / m * k : 0; joy.y = m ? dy / m * k : 0; $('joyk').style.transform = `translate(${joy.x * 34}px,${joy.y * 34}px)`; return;
    }
    if (!drag || drag.id !== e.pointerId || !G) return;
    const sens = e.pointerType === 'touch' ? 0.006 : 0.0045;
    G.yaw += (e.clientX - drag.x) * sens; G.pitch = clamp(G.pitch - (e.clientY - drag.y) * sens * 0.7, -0.6, 0.5);
    drag.x = e.clientX; drag.y = e.clientY;
  });
  const endPtr = e => { if (joy.id === e.pointerId) { joy.id = null; joy.x = joy.y = 0; $('joyk').style.transform = ''; } if (drag && drag.id === e.pointerId) drag = null; };
  gl.addEventListener('pointerup', endPtr); gl.addEventListener('pointercancel', endPtr);
  const tF = $('tF');
  tF.addEventListener('pointerdown', e => { e.preventDefault(); keys.KeyF = true; pressF(); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => tF.addEventListener(ev, () => { keys.KeyF = false; }));
  $('tH').onclick = () => startScan(); $('tR').onclick = () => G && setAuto(!G.auto); $('tT').onclick = () => G && setWarp(!G.warp);
}
function setAuto(v) { G.auto = v; $('bAuto').classList.toggle('on', v); $('tR').classList.toggle('on', v); if (!v) setWarp(false); }
function setWarp(v) { if (v && !G.auto) setAuto(true); G.warp = v; $('bWarp').classList.toggle('on', v); $('tT').classList.toggle('on', v); }
function setAR(v) { G.ar = v; $('bAR').classList.toggle('on', v); $('bArBtn').classList.toggle('on', v); say(t(v ? 'arOn' : 'arOff'), 'info', 1.6); }
function pressF() {
  if (!G || G.paused || G.ended) return;
  const dH = Math.hypot(G.x - HOME.x, G.z - HOME.z);
  if (dH < 34 && (G.stage >= G.stops.length || G.leftHab)) finish(G.stage >= G.stops.length ? 'win' : 'abort');
}

/* ================= HUD helpers ================= */
function say(text, type, sec) {
  if (type === 'danger') A.sfx.alert(); else if (type === 'ok') A.sfx.ok(); else if (type === 'earth') A.sfx.earth();
  const b = $('banner'); b.className = type; b.textContent = text; if (G) G.msgT = sec || 4;
}
function hint(text) { const h = $('hint'); if (text) { if (h.textContent !== text) h.textContent = text; h.classList.add('on'); } else h.classList.remove('on'); }
let labelEls = [];
function buildLabels() {
  const box = $('labels'); box.innerHTML = ''; labelEls = [];
  if (!G) return;
  G.stops.forEach((s, i) => { const e = document.createElement('div'); e.className = 'lbl'; e.innerHTML = `<b>${i + 1} · ${MW.site(s.id)[0]}</b><small></small>`; box.appendChild(e); labelEls.push({ e, s, i }); });
  const e = document.createElement('div'); e.className = 'lbl home'; e.innerHTML = `<b>⌂ ${t('home')}</b><small></small>`; box.appendChild(e); labelEls.push({ e, s: HOME, i: -1 });
  const steps = $('steps'); steps.innerHTML = G.stops.map(() => '<i></i>').join('') + '<i></i>';
}
function updateLabels() {
  const W = innerWidth, H = innerHeight;
  labelEls.forEach(L => {
    const s = L.s, d = Math.hypot(s.x - G.x, s.z - G.z), p = Wd.project(s.x, Wd.y(s.x, s.z) + (L.i < 0 ? 16 : 7), s.z);
    const vis = p.z < 1 && p.x > -1.1 && p.x < 1.1 && p.y > -1.2 && p.y < 1.2 && d > 12;
    L.e.style.display = vis ? '' : 'none'; if (!vis) return;
    L.e.style.left = ((p.x + 1) / 2 * W).toFixed(1) + 'px'; L.e.style.top = ((1 - p.y) / 2 * H).toFixed(1) + 'px';
    const st = L.i < 0 ? 'home' : L.s.done ? 'done' : L.i === G.stage ? 'next' : '';
    L.e.className = 'lbl ' + st; L.e.lastChild.textContent = d > 999 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m';
    L.e.style.opacity = st === '' ? 0.6 : 1;
  });
}
function updateHUD(force) {
  if (!G) return;
  $('o2t').textContent = Math.max(0, Math.round(G.o2)) + '%'; const ob = $('o2b'); ob.style.width = Math.max(0, G.o2) + '%'; ob.className = G.o2 < 20 ? 'low' : G.o2 < 35 ? 'mid' : '';
  $('pwt').textContent = Math.max(0, Math.round(G.pwr)) + '%'; const pb = $('pwb'); pb.style.width = Math.max(0, G.pwr) + '%'; pb.className = G.pwr < 20 ? 'low' : '';
  $('hrv').textContent = Math.round(G.hr);
  const m = Math.round(G.sim); $('eva').textContent = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  $('walked').textContent = fmtKm(G.dist);
  const tg = target(), home = G.stage >= G.stops.length;
  $('tname').textContent = home ? t('homeGo') : `${G.stage + 1}/${G.stops.length} · ${MW.site(tg.id)[0]}`;
  $('ttask').textContent = home ? '' : MW.site(tg.id)[2];
  const d = Math.hypot(G.x - tg.x, G.z - tg.z); $('tdist').textContent = d > 999 ? (d / 1000).toFixed(2) + ' km' : Math.round(d) + ' m';
  $('elev').textContent = Math.round(Wd.y(G.x, G.z) + Wd.Y0).toLocaleString('en') + ' m';
  const s = G.lastSlope; $('slope').textContent = s.toFixed(1) + '°'; const sb = $('slb'); sb.style.width = Math.min(100, s / 18 * 100) + '%';
  sb.style.background = s >= 15 ? 'var(--danger)' : s >= 10 ? 'var(--warn)' : 'var(--mint)';
  const tr = $('terr'); tr.className = 'pill ' + G.terr; tr.textContent = t(G.terr);
  $('rstat').textContent = G.rerouted ? t('routeRe') : t('routePlan'); $('rstat').style.color = G.rerouted ? 'var(--mint)' : '';
  $('rleft').textContent = fmtKm(routeLeft());
  $('sSci').textContent = Math.round(G.sci); $('sSaf').textContent = Math.round(G.saf); $('sRr').textContent = G.rr;
  const steps = $('steps').children; for (let i = 0; i < steps.length; i++) steps[i].className = i < G.stage ? 'done' : i === G.stage ? 'cur' : '';
  // comms
  $('commsMsg').textContent = G.lastEarth || '—';
  const nx = G.earthQ.length ? G.earthQ.reduce((a, b) => a.at < b.at ? a : b) : null;
  $('commsIn').textContent = nx ? '⟶ ' + t('earthIn', fmtHM(nx.at - G.sim)) : '';
  $('bAuto').textContent = t('autoOn'); $('bWarp').textContent = t('warp'); $('bAR').textContent = 'AR';
}
function drawCompass() {
  const c = $('compass'), cw = Math.max(200, c.clientWidth || 420), dpr = Math.min(2, devicePixelRatio || 1);
  if (c.width !== Math.round(cw * dpr)) { c.width = Math.round(cw * dpr); c.height = Math.round(44 * dpr); }
  const x = c.getContext('2d'), mid = cw / 2; x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height); x.scale(dpr, dpr);
  const hd = ((G.yaw * 180 / Math.PI) % 360 + 360) % 360, ppd = 4.2, span = Math.ceil(mid / ppd) + 2;
  x.fillStyle = 'rgba(30,10,5,.66)'; x.strokeStyle = 'rgba(255,138,76,.4)'; x.lineWidth = 1; rr(x, 0.5, 0.5, cw - 1, 43, 10); x.fill(); x.stroke();
  x.save(); rr(x, 1, 1, cw - 2, 42, 10); x.clip(); x.textAlign = 'center';
  const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  for (let d = -span; d <= span; d++) {
    const deg = Math.round(hd + d); if (deg % 5) continue; const dd = ((deg % 360) + 360) % 360, px = mid + (deg - hd) * ppd, major = dd % 15 === 0;
    x.strokeStyle = dd % 90 === 0 ? '#ffc08a' : 'rgba(255,200,170,.5)'; x.lineWidth = dd % 90 === 0 ? 2 : 1; x.beginPath(); x.moveTo(px, 30); x.lineTo(px, major ? 22 : 26); x.stroke();
    if (major) { x.fillStyle = names[dd] ? '#ffc08a' : '#d9a58c'; x.font = names[dd] ? '700 12px "IBM Plex Mono",monospace' : '500 10px "IBM Plex Mono",monospace'; x.fillText(names[dd] || String(dd), px, 17); }
  }
  const mark = (wx, wz, col, home) => {
    const bb = ((Math.atan2(wx - G.x, -(wz - G.z)) * 180 / Math.PI) + 360) % 360, lim = mid / ppd - 3, df = ((bb - hd + 540) % 360) - 180, px = mid + clamp(df, -lim, lim) * ppd;
    x.fillStyle = col; x.beginPath(); if (home) x.rect(px - 4, 36, 8, 7); else { x.moveTo(px, 35); x.lineTo(px - 6, 43); x.lineTo(px + 6, 43); x.closePath(); } x.fill();
  };
  mark(HOME.x, HOME.z, '#ffffff', true); if (G.stage < G.stops.length) mark(target().x, target().z, '#4df2cc');
  x.restore();
  x.fillStyle = '#ffe9dc'; x.beginPath(); x.moveTo(mid, 36); x.lineTo(mid - 5, 43); x.lineTo(mid + 5, 43); x.closePath(); x.fill();
  x.font = '600 11px "IBM Plex Mono",monospace'; x.fillText(String(Math.round(hd) % 360).padStart(3, '0') + '°', mid, 10);
}
function rr(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }
let mini = null, tac = null;
function mapState(full) {
  return {
    routes: [{ pts: G.route.slice(Math.max(0, G.ri - 1)), color: G.rerouted ? '#4df2cc' : '#ffe2c8', width: full ? 3 : 2.4 }],
    sites: G.stops.map((s, i) => ({ x: s.x, z: s.z, label: MW.site(s.id)[0], order: i + 1, state: s.done ? 'done' : i === G.stage ? 'next' : '' })),
    hab: HOME, hazards: G.hazards, player: { x: G.x, z: G.z, yaw: G.yaw }, track: G.track.concat([[G.x, G.z]]),
    scan: G.scan ? { x: G.scan.x, z: G.scan.z, r: Math.min(450, G.scan.t / 1.6 * 450) } : null
  };
}
function drawMini() {
  if (!mini) mini = new MW.MapView($('mini'), { interactive: false, pad: 0, noScale: true });
  mini.size(); mini.centerOn(G.x, G.z, mini.w / 2400); mini.fitted = true; mini.k0 = mini.k; mini.draw(mapState(false));
}
function toggleTac(on) {
  const el = $('ovTac'), open = on === undefined ? !el.classList.contains('show') : on;
  show('ovTac', open); if (!G) return; G.paused = open; A.on(!open);
  if (open) {
    if (!tac) { tac = new MW.MapView($('tmap'), { labels: true, pad: 14 }); tac.layers.slope = true; }
    tac.fitted = false; tac.size(); tac.fit(); tac.zoomAt(...tac.toScreen(G.x, G.z), 2.2);
    renderTacLayers();
  }
}
function renderTacLayers() {
  const ly = tac.layers, items = [['img', t('lImg'), ly.base === 'img'], ['elev', t('lElev'), ly.base === 'elev'], ['slope', t('lSlope'), ly.slope], ['rough', t('lRough'), ly.rough], ['nogo', t('lNogo'), ly.nogo]];
  $('tacLayers').innerHTML = items.map(i => `<button type="button" data-l="${i[0]}" class="${i[2] ? 'on' : ''}">${i[1]}</button>`).join('');
  $('tacLayers').querySelectorAll('button').forEach(b => b.onclick = () => { layerToggle(tac, b.dataset.l); renderTacLayers(); });
}
function togglePause(force) {
  if (!G || G.ended) return; G.paused = force === undefined ? !G.paused : force;
  show('ovPause', G.paused); A.on(!G.paused);
}

/* ================= EVA update ================= */
const WALK = 15, RUNK = 1.9;
let stepN = 0;
function update(dt) {
  if (G.paused || G.ended) return;
  // ---- steering
  let fw = 0, st = 0, tn = 0;
  if (keys.KeyW || keys.ArrowUp) fw += 1; if (keys.KeyS || keys.ArrowDown) fw -= 1;
  if (keys.KeyD) st += 1; if (keys.KeyA) st -= 1;
  if (keys.KeyE || keys.ArrowRight) tn += 1; if (keys.KeyQ || keys.ArrowLeft) tn -= 1;
  fw -= joy.y; st += joy.x;
  const manual = Math.abs(fw) > 0.05 || Math.abs(st) > 0.05 || tn !== 0;
  const tg = target(), dT = Math.hypot(G.x - tg.x, G.z - tg.z), atStop = G.stage < G.stops.length && dT < 30;
  if (G.auto) {
    if (manual) setAuto(false);
    else {
      const R = G.route; while (G.ri < R.length - 1 && Math.hypot(R[G.ri][0] - G.x, R[G.ri][1] - G.z) < 16) G.ri++;
      const tp = R[Math.min(R.length - 1, G.ri + 2)], want = Math.atan2(tp[0] - G.x, -(tp[1] - G.z));
      let df = want - G.yaw; df = Math.atan2(Math.sin(df), Math.cos(df)); G.yaw += clamp(df, -dt * 2.4, dt * 2.4);
      fw = Math.abs(df) < 0.7 ? 1 : 0.25;
      if (atStop && dT < 22) fw = 0;
      if (G.ri >= R.length - 2 && Math.hypot(G.x - HOME.x, G.z - HOME.z) < 26) fw = 0;
      G.pitch += (-0.05 - G.pitch) * Math.min(1, dt * 1.5);
    }
  }
  G.yaw += tn * dt * 1.8;
  // ---- terrain & hazards at the feet
  const slope = T.slope(G.x, G.z); G.lastSlope = slope;
  let inF = null, inS = null;
  for (const h of G.hazards) { const d = Math.hypot(G.x - h.x, G.z - h.z); if (d < h.r) { if (h.kind === 'field') inF = h; else inS = h; } }
  const run = (keys.ShiftLeft || keys.ShiftRight) && !G.auto;
  let sp = WALK * (run ? RUNK : 1) * (G.auto ? 1.1 : 1) * (G.warp && G.auto ? 4 : 1) * clamp(1 - Math.max(0, slope - 6) / 22, 0.35, 1) * (inF ? 0.5 : 1) * (inS ? 0.45 : 1);
  const mag = Math.min(1, Math.hypot(fw, st)), sa = Math.sin(G.yaw), ca = Math.cos(G.yaw);
  let dx = sa * fw + ca * st, dz = -ca * fw + sa * st; const dl = Math.hypot(dx, dz) || 1; dx = dx / dl * mag; dz = dz / dl * mag;
  G.vx += (dx * sp - G.vx) * Math.min(1, dt * 6); G.vz += (dz * sp - G.vz) * Math.min(1, dt * 6);
  const m = 6; const nx = clamp(G.x + G.vx * dt, m, T.SIZE_X - m), nz = clamp(G.z + G.vz * dt, m, T.SIZE_Z - m);
  const e0 = Wd.y(G.x, G.z), moved = Math.hypot(nx - G.x, nz - G.z); G.x = nx; G.z = nz; const e1 = Wd.y(G.x, G.z);
  G.dist += moved; G.bob += moved * 0.5;
  const nStep = Math.floor(G.bob / Math.PI); if (nStep !== stepN) { stepN = nStep; if (moved / dt > 2 && !G.warp) A.step(Math.min(1, moved / dt / 26)); }
  const bobAmp = Math.min(0.06, moved / Math.max(dt, 0.001) * 0.003) * (G.warp ? 0.3 : 1);
  const eyeT = e1 + 1.75 - (inS ? 0.28 : 0) + Math.sin(G.bob) * bobAmp; G.eye += (eyeT - G.eye) * Math.min(1, dt * 12);
  if (!G.leftHab && Math.hypot(G.x - HOME.x, G.z - HOME.z) > 400) G.leftHab = true;
  // ---- route progress
  if (G.ri < G.route.length - 1) { const j = nearestIdx(G.x, G.z, G.ri, 50); if (Math.hypot(G.route[j][0] - G.x, G.route[j][1] - G.z) < 40) G.ri = Math.max(G.ri, j); }
  const last = G.track[G.track.length - 1]; if (Math.hypot(G.x - last[0], G.z - last[1]) > 15) G.track.push([G.x, G.z]);
  // ---- consumables (simulated minutes from distance walked, Tobler)
  const grade = moved > 0.01 ? (e1 - e0) / moved : 0;
  let dSim = moved > 0.01 ? moved / 1000 / T.walkKmh(clamp(grade, -0.5, 0.5)) * 60 * (inS ? 1.6 : 1) * (inF ? 1.3 : 1) : dt * 0.15;
  const working = keys.KeyF && atStop;
  if (working) dSim += dt * (T.TASK_MIN / 3);
  G.sim += dSim;
  const storm = G.storm && G.storm.on ? G.storm.k : 0;
  G.o2 -= dSim * T.o2Rate(Math.max(0, grade), run) * (1 + 0.15 * storm) * (inS ? 1.5 : 1) * (working ? 0.9 : 1);
  G.pwr -= dSim * T.pwrRate(); G.o2 = Math.max(0, G.o2); G.pwr = Math.max(0, G.pwr);
  const exert = clamp(Math.max(0, grade) * 9, 0, 1) * (moved > 0.05 ? 1 : 0) + (run ? 0.45 : 0) + (inS ? 0.3 : 0) + (inF ? 0.25 : 0);
  const hrT = 74 + 46 * Math.min(1.2, exert) + (moved > 0.05 ? 10 : 0) + storm * 8 + (G.o2 < 20 ? 18 : 0) + (working ? 6 : 0);
  G.hr += (hrT - G.hr) * Math.min(1, dt * 0.6);
  A.breathe(dt, G.hr);
  // ---- terrain class & safety
  G.terr = inF ? 'field' : inS ? 'sand' : T.cls(slope);
  let danger = 0;
  if (slope >= 15) { G.saf -= dt * 14; danger = 2; if (G.steepT <= 0) { say(t('steep'), 'danger', 2.5); G.steepT = 4; } }
  else if (slope >= 10) danger = 1;
  G.steepT -= dt;
  if (inF) { G.saf -= dt * 8; danger = 2; if (!G.fieldPen) { G.fieldPen = true; G.saf -= 150; if (!inF.known) detect(inF, false); else say(t('inField'), 'danger', 3); } } else G.fieldPen = false;
  if (inS) { danger = Math.max(danger, 1); if (!G.sandPen) { G.sandPen = true; G.saf -= 80; if (!inS.known) detect(inS, false); else say(t('inSand'), 'danger', 3); } } else G.sandPen = false;
  G.saf = Math.max(0, G.saf);
  $('pulse').className = danger === 2 ? 'on' : danger === 1 ? 'on warn' : '';
  // ---- passive sensor warning
  for (const h of G.hazards) if (!h.known && !h.warned && Math.hypot(G.x - h.x, G.z - h.z) < h.r + 260) { h.warned = true; say(t('anomaly'), 'danger', 6); }
  // ---- LIDAR scan
  if (G.scan) {
    G.scan.t += dt; const r = Math.min(450, G.scan.t / 1.6 * 450);
    Wd.U.uScanC.value.set(G.scan.x, G.scan.z); Wd.U.uScanR.value = r; Wd.U.uScanA.value = Math.min(1, (2.4 - G.scan.t) * 1.2);
    for (const h of G.hazards) if (!h.known && Math.hypot(G.scan.x - h.x, G.scan.z - h.z) - h.r <= r) { G.scan.found++; detect(h, true); }
    if (G.scan.t > 2.4) { if (!G.scan.found) say(knownHz().length ? t('scanKnown') : t('scanNone'), 'info', 3); G.scan = null; G.scanCD = 5; Wd.U.uScanA.value = 0; }
  }
  G.scanCD = Math.max(0, G.scanCD - dt);
  // ---- AR overlay fade
  Wd.U.uAR.value += ((G.ar ? 1 : 0) - Wd.U.uAR.value) * Math.min(1, dt * 4);
  // ---- storm
  if (G.storm) {
    const S = G.storm, tIn = G.sim - S.start;
    if (!S.on && tIn > 0 && tIn < S.dur) { S.on = true; say(t('storm'), 'danger', 6); G.earthQ.push({ at: G.sim + 3, key: 'e_storm' }); }
    if (S.on) { S.k = clamp(Math.min(tIn / 6, (S.dur - tIn) / 6), 0, 1); Wd.setStorm(S.k); if (tIn >= S.dur) { S.on = false; S.k = 0; Wd.setStorm(0); G.storm = null; say(t('stormEnd'), 'ok', 4); } }
  }
  // ---- wind
  const Wn = G.wind; Wn.next -= dt;
  if (Wn.next <= 0) { Wn.target = Math.random() < 0.25 ? 0.12 + Math.random() * 0.15 : 0.35 + Math.random() * 0.6; Wn.next = 3 + Math.random() * 6; }
  Wn.level += (Math.max(Wn.target, storm) - Wn.level) * (1 - Math.exp(-dt * 0.7));
  A.wind(Wn.level, storm);
  // ---- Earth messages
  for (let i = G.earthQ.length - 1; i >= 0; i--) {
    const q = G.earthQ[i]; if (G.sim < q.at) continue; G.earthQ.splice(i, 1);
    const txt = t(q.key, q.arg); G.lastEarth = txt; say('📡 ' + t('earth') + ' — ' + txt, 'earth', 6);
  }
  // ---- objectives
  let h = '';
  if (atStop) {
    h = t('mHint', 'F');
    if (keys.KeyF) {
      G.taskT += dt; h = t('doing'); $('prog').classList.add('on'); $('prog').firstElementChild.style.width = Math.min(100, G.taskT / 3 * 100) + '%';
      if (G.taskT >= 3) completeTask();
    } else { G.taskT = 0; $('prog').classList.remove('on'); }
  } else {
    G.taskT = 0; $('prog').classList.remove('on');
    const dH = Math.hypot(G.x - HOME.x, G.z - HOME.z);
    if (dH < 34 && G.stage >= G.stops.length) h = t('atHome');
    else if (dH < 34 && G.leftHab) h = t('endEarly');
    else if (G.o2 < 15) h = t('critO2');
    else if (G.hazards.some(z => !z.known && z.warned && Math.hypot(G.x - z.x, G.z - z.z) < z.r + 450)) h = t('mHint', 'H');
  }
  if (G.hint !== h) { G.hint = h; hint(h); }
  if (G.o2 < 25 && G.o2warned < 1) { G.o2warned = 1; say(t('lowO2'), 'danger', 5); }
  if (G.o2 < 10 && G.o2warned < 2) { G.o2warned = 2; say(t('critO2'), 'danger', 5); }
  if (G.o2 <= 0) { finish('lose'); return; }
  if (G.msgT > 0) { G.msgT -= dt; if (G.msgT <= 0) $('banner').className = ''; }
}
function completeTask() {
  const s = G.stops[G.stage]; s.done = true; G.taskT = 0; keys.KeyF = false; $('prog').classList.remove('on');
  const bonus = Math.round(s.value * (G.o2 > 50 ? 0.15 : 0));
  G.sci += s.value + bonus; Wd.setBeaconState(G.stage, 'done');
  G.earthQ.push({ at: G.sim + 12, key: 'e_task', arg: MW.site(s.id)[0] });
  say(t('taskDone', MW.site(s.id)[0], s.value + bonus), 'ok', 4);
  G.stage++;
  if (G.stage < G.stops.length) { Wd.setBeaconState(G.stage, 'next'); setTimeout(() => G && !G.ended && say(t('nextStop', MW.site(G.stops[G.stage].id)[0]), 'info', 4), 4200); }
  else { setTimeout(() => G && !G.ended && say(t('allDone'), 'info', 5), 4200); G.earthQ.push({ at: G.sim + 14, key: 'e_home' }); }
}

/* ================= debrief ================= */
let emap = null;
function finish(kind) {
  G.ended = true; G.auto = false; A.on(false);
  const win = kind === 'win', lose = kind === 'lose';
  const homeB = lose ? 0 : 800, o2B = lose ? 0 : Math.round(G.o2 * 6), saf = Math.round(Math.max(0, G.saf));
  const total = Math.round(G.sci + saf + homeB + o2B);
  const ref = G.stops.reduce((a, s) => a + s.value * 1.15, 0) + 1000 + 800 + 240 + 120;
  const ratio = total / ref, grade = lose ? 'F' : !win ? (ratio > 0.7 ? 'B' : 'C') : ratio >= 0.9 ? 'S' : ratio >= 0.78 ? 'A' : ratio >= 0.64 ? 'B' : 'C';
  G.result = { grade, total };
  $('endTitle').textContent = t(win ? 'winT' : lose ? 'loseT' : 'abortT'); $('grade').textContent = grade;
  const cell = (k, v, c) => `<div class="${c || ''}"><small>${t(k)}</small><b>${v}</b></div>`;
  $('endGrid').innerHTML = cell('dSci', Math.round(G.sci)) + cell('dSaf', saf) + cell('dO2', Math.round(G.o2) + '%') + cell('dHome', '+' + (homeB + o2B)) +
    cell('dStops', G.stops.filter(s => s.done).length + ' / ' + G.stops.length) + cell('dRr', G.rr) + cell('dTime', fmtHM(G.sim) + ' ' + t('h')) + cell('dDist', fmtKm(G.dist)) + cell('dTot', total, 'tot');
  $('endNote').textContent = t(lose ? 'loseN' : 'winN');
  show('ovEnd', true); $('hud').classList.add('off');
  if (!emap) emap = new MW.MapView($('emap'), { labels: false, pad: 10, reveal: true });
  emap.fitted = false;
  const st = { routes: [{ pts: G.planned, color: '#ffb38a', width: 2.2, dash: [6, 5], alpha: 0.95 }, { pts: G.route, color: '#4df2cc', width: 1.6, alpha: G.rerouted ? 0.7 : 0 }],
    sites: G.stops.map((s, i) => ({ x: s.x, z: s.z, order: i + 1, state: s.done ? 'done' : '' })), hab: HOME,
    hazards: G.hazards.map(h => Object.assign({}, h, { known: true })), track: G.track.concat([[G.x, G.z]]) };
  emap.onTap = null; requestAnimationFrame(() => emap.draw(st)); emap.lastState = st;
  mode = 'debrief';
}
async function share() {
  const url = location.href.split('#')[0].split('?')[0], text = t('shareText', G.result.grade, G.result.total);
  try { if (navigator.share) { await navigator.share({ title: 'Marswalk Mission', text, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text + ' ' + url); toast(t('copied')); } catch (e) { toast(text + ' ' + url); }
}

/* ================= UI wiring ================= */
function setupUI() {
  $('bGuided').onclick = () => { A.init(); openPlanner('guided'); };
  $('bPlan').onclick = () => { A.init(); openPlanner('custom'); };
  $('bAbout').onclick = () => show('ovAbout', true); $('bAboutClose').onclick = () => show('ovAbout', false);
  $('bLang').onclick = () => setLang(MW.lang === 'ar' ? 'en' : 'ar');
  $('bQual').onclick = () => { quality = quality === 'high' ? 'medium' : quality === 'medium' ? 'low' : 'high'; try { localStorage.setItem('mw_q', quality); } catch (e) { /* */ } location.reload(); };
  $('bSound').onclick = () => { A.setMuted(!A.muted); applyLang(); };
  $('pBack').onclick = toTitle;
  document.querySelectorAll('#modeSeg button').forEach(b => b.onclick = () => { PL.mode = b.dataset.m; PL.sel = PL.mode === 'guided' ? D.guided.slice() : PL.custom.slice(); renderPlanner(); replan(); });
  document.querySelectorAll('#profSeg button').forEach(b => b.onclick = () => { PL.profile = b.dataset.p; renderPlanner(); replan(); });
  $('pBegin').onclick = () => beginEVA(false);
  $('bResume').onclick = () => togglePause(false);
  $('bRestart').onclick = () => { show('ovPause', false); beginEVA(true); };
  $('bToPlan').onclick = () => { show('ovPause', false); G = null; openPlanner(); };
  $('bToTitle').onclick = () => { show('ovPause', false); G = null; toTitle(); };
  $('bPause').onclick = () => togglePause(); $('bMap').onclick = () => toggleTac(); $('miniWrap').onclick = () => toggleTac();
  $('bArBtn').onclick = () => G && setAR(!G.ar);
  $('bMute').onclick = () => { A.setMuted(!A.muted); $('bMute').textContent = A.muted ? '🔇' : '🔊'; };
  $('bMute').textContent = A.muted ? '🔇' : '🔊';
  $('bTacClose').onclick = () => toggleTac(false);
  $('bAgain').onclick = () => { show('ovEnd', false); beginEVA(true); };
  $('bNewPlan').onclick = () => { show('ovEnd', false); G = null; openPlanner(); };
  $('bShare').onclick = share;
}
function onResize() { Wd.resize(); if (PL.map) { PL.map.fitted = false; PL.dirty = true; } if (emap && mode === 'debrief') { emap.fitted = false; emap.draw(emap.lastState); } }

/* ================= main loop ================= */
let last = 0, hudT = 0, miniT = 0, rocksT = 0, routeT = 0;
const perf = { n: 0, t: 0, w: 0, done: false };
function adapt(dt) {
  if (perf.done) return; if (perf.w < 1.5) { perf.w += dt; return; } perf.n++; perf.t += dt;
  if (perf.t < 4) return; perf.done = true;
  const fps = perf.n / perf.t;
  if (fps < 24 && quality !== 'low') {
    const next = quality === 'high' ? 'medium' : 'low';
    Wd.renderer.setPixelRatio(next === 'medium' ? 1 : 0.75); Wd.resize();
    if (next === 'low' && Wd.objs.sun) Wd.objs.sun.castShadow = false;
    quality = next; try { localStorage.setItem('mw_q', next); } catch (e) { /* */ } applyLang();
  }
}
function loop(ts) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (ts - last) / 1000 || 0); last = ts; const time = ts / 1000;
  try {
    if (mode === 'title') { adapt(dt); if (!window.__camOverride) titleCamera(time); else window.__camOverride(Wd); Wd.frame(time, Wd.camera.position.x, Wd.camera.position.z, { x: 4, z: 1.5 }); }
    else if (mode === 'planner') { if (PL.dirty || PL.map.dirty || !PL.map.fitted) { PL.dirty = false; PL.map.dirty = false; drawPlannerMap(); } }
    else if (mode === 'eva' && G) {
      update(dt);
      const cam = Wd.camera; cam.position.set(G.x, G.eye, G.z); cam.rotation.set(G.pitch, -G.yaw, 0);
      rocksT += dt; if (rocksT > 0.2) { rocksT = 0; Wd.updateRocks(G.x, G.z); }
      routeT += dt; if (routeT > 0.25) { routeT = 0; Wd.updateRoute(G.route, G.ri, G.rerouted ? 0x4df2cc : 0xffe2c8); }
      const w = G.wind, wv = { x: Math.cos(w.ang) * (4 + 26 * w.level), z: Math.sin(w.ang) * (4 + 26 * w.level) };
      if (!$('ovTac').classList.contains('show')) Wd.frame(time, G.x, G.z, wv);
      updateLabels(); drawCompass();
      hudT += dt; if (hudT > 0.1) { hudT = 0; updateHUD(); }
      miniT += dt; if (miniT > 0.2) { miniT = 0; drawMini(); }
      if ($('ovTac').classList.contains('show') && tac) tac.draw(mapState(true));
      const hd = $('hrdot'); hd.style.transform = 'scale(' + (1 + 0.25 * Math.max(0, Math.sin(time * G.hr / 60 * Math.PI * 2))) + ')';
    }
  } catch (e) { console.error(e); showErr(e); }
}
let errShown = false;
function showErr(e) { if (errShown) return; errShown = true; toast('Error: ' + (e && e.message || e)); }
window.__mw = { get G() { return G; }, get mode() { return mode; }, beginEVA, openPlanner, finish: k => finish(k), startScan, PL };
boot();
})();
