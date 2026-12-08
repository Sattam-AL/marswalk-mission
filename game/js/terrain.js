/* Terrain model: decodes the heightmap pack, derives layers (slope, roughness, no-go), pads the grid for a seamless
   horizon, gives exact ground heights that match the 3D mesh, and plans routes with A* + line-of-sight smoothing. */
(function () {
'use strict';
const MW = window.MW || (window.MW = {});
const T = MW.T = {};

const RES = D.res, W = D.W, H = D.H, N = W * H;
const P = 96;                               // padding cells around the map (about 1.2 km)
const PW = W + 2 * P, PH = H + 2 * P;
T.RES = RES; T.W = W; T.H = H; T.P = P; T.PW = PW; T.PH = PH;
T.SIZE_X = W * RES; T.SIZE_Z = H * RES;

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
T.clamp = clamp; T.smooth = smooth;

/* ---------- value noise (deterministic) ---------- */
function hash2(i, j) { let h = Math.imul(i | 0, 374761393) ^ Math.imul(j | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0), b = hash2(x0 + 1, y0), c = hash2(x0, y0 + 1), d = hash2(x0 + 1, y0 + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function fbm(x, y, o) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < (o || 4); i++) { s += a * vnoise(x * f, y * f); f *= 2.03; a *= 0.5; } return s; }
T.hash2 = hash2; T.vnoise = vnoise; T.fbm = fbm;

/* ---------- decode ---------- */
let HM, SLP, VAL, RGH, HF, HPAD, BLOCK0;
T.decode = function (pixels) {                // pixels: RGBA Uint8ClampedArray of W*H
  HM = new Float32Array(N); SLP = new Float32Array(N); VAL = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    HM[i] = ((pixels[i * 4] << 8 | pixels[i * 4 + 1]) / 10) - 4700;
    const b = pixels[i * 4 + 2]; VAL[i] = b === 255 ? 0 : 1; SLP[i] = b === 255 ? 0 : b / 8;
  }
  // cells with impossible jumps (over 35 m between neighbours 12 m apart) are decoding errors: treat as no data
  { const bad = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!VAL[i]) continue; const h = HM[i];
      if ((x > 0 && VAL[i - 1] && Math.abs(HM[i - 1] - h) > 35) || (x < W - 1 && VAL[i + 1] && Math.abs(HM[i + 1] - h) > 35) ||
          (y > 0 && VAL[i - W] && Math.abs(HM[i - W] - h) > 35) || (y < H - 1 && VAL[i + W] && Math.abs(HM[i + W] - h) > 35)) bad.push(i); }
    for (const i of bad) VAL[i] = 0; }
  // cells next to the no-data area were decoded from the edge of the source image and are unreliable: drop a margin
  for (let pass = 0; pass < 8; pass++) {
    const src = VAL.slice();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!src[i]) continue;
      if ((x > 0 && !src[i - 1]) || (x < W - 1 && !src[i + 1]) || (y > 0 && !src[i - W]) || (y < H - 1 && !src[i + W])) VAL[i] = 0; }
  }
  for (let i = 0; i < N; i++) if (!VAL[i]) SLP[i] = 0;
  T.HM = HM; T.SLP = SLP; T.VAL = VAL;
  // fill no-data cells from their nearest valid neighbours (multi-source BFS)
  HF = HM.slice(); const q = new Int32Array(N); let qh = 0, qt = 0; const seen = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (VAL[i]) { seen[i] = 1; q[qt++] = i; }
  while (qh < qt) {
    const i = q[qh++], x = i % W, y = (i / W) | 0;
    const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
    for (const j of nb) if (j >= 0 && !seen[j]) { seen[j] = 1; HF[j] = HF[i]; q[qt++] = j; }
  }
  // then relax the filled cells towards a smooth (harmonic) surface so no cliffs appear between different seeds
  const holes = []; for (let i = 0; i < N; i++) if (!VAL[i]) holes.push(i);
  for (let it = 0; it < 700; it++) for (const i of holes) {
    const x = i % W, y = (i / W) | 0;
    const a = HF[x > 0 ? i - 1 : i], b = HF[x < W - 1 ? i + 1 : i], c = HF[y > 0 ? i - W : i], d = HF[y < H - 1 ? i + W : i];
    HF[i] = (a + b + c + d) * 0.25;
  }
  T.HF = HF;
  // roughness: RMS of the residual from a 5x5 local mean (detrended micro-relief), metres
  const m5 = boxBlur(HF, W, H, 2), r2 = new Float32Array(N);
  for (let i = 0; i < N; i++) { const r = HF[i] - m5[i]; r2[i] = r * r; }
  const v5 = boxBlur(r2, W, H, 2); RGH = new Float32Array(N);
  for (let i = 0; i < N; i++) RGH[i] = VAL[i] ? Math.sqrt(v5[i]) : 0;
  T.RGH = RGH;
  // stats
  let lo = 1e9, hi = -1e9, sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, n = 0;
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    const i = y * W + x; if (!VAL[i]) continue; const z = HM[i];
    if (z < lo) lo = z; if (z > hi) hi = z;
    sx += x; sy += y; sz += z; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; n++;
  }
  T.ELO = lo; T.EHI = hi;
  // least-squares plane z = a + b x + c y (map pixels), used to extend the land past the map edge
  const A = [[n, sx, sy], [sx, sxx, sxy], [sy, sxy, syy]], B = [sz, sxz, syz];
  const s = solve3(A, B); T.plane = s;
  buildPad();
  BLOCK0 = new Uint8Array(N); for (let i = 0; i < N; i++) BLOCK0[i] = (!VAL[i] || SLP[i] > 15) ? 1 : 0;
  T.BLOCK0 = BLOCK0;
};
function solve3(A, b) {
  const m = A.map((r, i) => r.concat([b[i]]));
  for (let c = 0; c < 3; c++) {
    let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < 3; r++) if (r !== c) { const f = m[r][c] / m[c][c]; for (let k = c; k < 4; k++) m[r][k] -= f * m[c][k]; }
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
}
function boxBlur(src, w, h, r) {
  const a = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { let s = 0; const o = y * w;
    for (let x = -r; x <= r; x++) s += src[o + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) { a[o + x] = s / (2 * r + 1); s += src[o + clamp(x + r + 1, 0, w - 1)] - src[o + clamp(x - r, 0, w - 1)]; } }
  for (let x = 0; x < w; x++) { let s = 0;
    for (let y = -r; y <= r; y++) s += a[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) { out[y * w + x] = s / (2 * r + 1); s += a[clamp(y + r + 1, 0, h - 1) * w + x] - a[clamp(y - r, 0, h - 1) * w + x]; } }
  return out;
}
T.boxBlur = boxBlur;
const planeAt = (x, y) => T.plane[0] + T.plane[1] * x + T.plane[2] * y;
T.planeAt = planeAt;

/* padded grid: real heights inside, edge heights blended into a fitted plane + gentle noise outside */
function buildPad() {
  HPAD = new Float32Array(PW * PH);
  const HB = boxBlur(HF, W, H, 10);
  for (let j = 0; j < PH; j++) for (let i = 0; i < PW; i++) {
    const x = i - P, y = j - P;
    if (x >= 0 && y >= 0 && x < W && y < H) { HPAD[j * PW + i] = HF[y * W + x]; continue; }
    const cx = clamp(x, 0, W - 1), cy = clamp(y, 0, H - 1), k = cy * W + cx;
    const d = Math.hypot(x - cx, y - cy);
    const he = HF[k] + (HB[k] - HF[k]) * smooth(0, 14, d);
    const w = smooth(0, P * 0.9, d);
    const fade = 1 - smooth(P * 0.82, P, d);
    const nz = (fbm(x / 45, y / 45, 4) - 0.5) * 34 + (vnoise(x / 9, y / 9) - 0.5) * 4;
    HPAD[j * PW + i] = he + (planeAt(x, y) - he) * w + nz * w * fade;
  }
  T.HPAD = HPAD;
}

/* ---------- sampling ---------- */
let STEP = 1;
T.setStep = s => { STEP = s; };
T.getStep = () => STEP;
// exact height of the rendered mesh (same triangulation as world.js) at world x,z (metres)
T.ground = function (wx, wz) {
  let gx = wx / RES + P, gz = wz / RES + P;
  const s = STEP, maxX = (Math.floor((PW - 1) / s) - 1) * s, maxZ = (Math.floor((PH - 1) / s) - 1) * s;
  gx = clamp(gx, 0, maxX + s - 0.001); gz = clamp(gz, 0, maxZ + s - 0.001);
  let qx = Math.floor(gx / s) * s, qz = Math.floor(gz / s) * s;
  if (qx > maxX) qx = maxX; if (qz > maxZ) qz = maxZ;
  const u = (gx - qx) / s, v = (gz - qz) / s;
  const a = HPAD[qz * PW + qx], b = HPAD[(qz + s) * PW + qx], c = HPAD[(qz + s) * PW + qx + s], d = HPAD[qz * PW + qx + s];
  // quad a(0,0) b(0,1) c(1,1) d(1,0); triangles (a,b,d) and (b,c,d)
  if (u + v <= 1) return a + (d - a) * u + (b - a) * v;
  return c + (b - c) * (1 - u) + (d - c) * (1 - v);
};
function bil(A, wx, wz) {
  let x = wx / RES, y = wz / RES;
  if (x < 0 || y < 0 || x > W - 1 || y > H - 1) return 0;
  x = Math.min(x, W - 1.001); y = Math.min(y, H - 1.001);
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * W + x0;
  const a = A[i], b = A[i + 1], c = A[i + W], d = A[i + W + 1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
T.slope = (wx, wz) => bil(SLP, wx, wz);
T.rough = (wx, wz) => bil(RGH, wx, wz);
T.elev = (wx, wz) => T.ground(wx, wz);            // absolute elevation in metres (MOLA datum)
T.valid = (wx, wz) => { const x = Math.round(wx / RES), y = Math.round(wz / RES); return x >= 0 && y >= 0 && x < W && y < H && VAL[y * W + x] === 1; };
T.inMap = (wx, wz, m) => wx >= (m || 0) && wz >= (m || 0) && wx <= T.SIZE_X - (m || 0) && wz <= T.SIZE_Z - (m || 0);
T.cls = s => s >= 15 ? 'nogo' : s >= 10 ? 'caution' : 'safe';

/* ---------- walking model (illustrative) ---------- */
// Tobler's hiking function rescaled so flat ground = 2.5 km/h for a suited astronaut
const TOBLER0 = Math.exp(-3.5 * 0.05);
T.walkKmh = grade => 2.5 * Math.exp(-3.5 * Math.abs(grade + 0.05)) / TOBLER0;
T.O2_HOURS = 10; T.PWR_HOURS = 11; T.TASK_MIN = 20;
T.o2Rate = (grade, run) => 100 / (T.O2_HOURS * 60) * (1 + 1.6 * Math.max(0, grade)) * (run ? 1.35 : 1);   // % per sim minute
T.pwrRate = () => 100 / (T.PWR_HOURS * 60);

/* ---------- route planning ---------- */
T.PROFILES = {
  safe:     { k1: 7.0, k2: 3.5, k3: 1.0, k4: 5.0, buf: 4, los: 8 },
  balanced: { k1: 0.8, k2: 1.6, k3: 0.2, k4: 0.4, buf: 2, los: 12 },
  fast:     { k1: 0.0, k2: 0.15, k3: 0.0, k4: 0.0, buf: 1, los: 14.5 }
};
function buildBlock(prof, hazards) {
  const b = BLOCK0.slice();
  for (let pass = 0; pass < prof.buf; pass++) {
    const src = b.slice();
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (!src[i] && (src[i - 1] | src[i + 1] | src[i - W] | src[i + W])) b[i] = 1; }
  }
  for (const o of hazards) {
    const rp = (o.r + (o.buf || 20)) / RES, cx = o.x / RES, cy = o.z / RES;
    for (let y = Math.max(0, Math.floor(cy - rp)); y <= Math.min(H - 1, Math.ceil(cy + rp)); y++)
      for (let x = Math.max(0, Math.floor(cx - rp)); x <= Math.min(W - 1, Math.ceil(cx + rp)); x++)
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= rp * rp) b[y * W + x] = 2;
  }
  return b;
}
function inHazard(hazards, wx, wz) { return hazards.some(o => (wx - o.x) ** 2 + (wz - o.z) ** 2 <= o.r * o.r); }
// heap-based A* on the map grid. returns array of [x,z] world points or null
function astar(blk, prof, ax, az, bx, bz, hazards, box) {
  const sx = clamp(Math.round(ax / RES), 1, W - 2), sy = clamp(Math.round(az / RES), 1, H - 2);
  const gx = clamp(Math.round(bx / RES), 1, W - 2), gy = clamp(Math.round(bz / RES), 1, H - 2);
  const local = blk;
  // clear a small pad at start and goal (unless inside a hazard) so stops on rough ground stay reachable
  const restore = [];
  for (const [px, py] of [[sx, sy], [gx, gy]]) for (let y = py - 3; y <= py + 3; y++) for (let x = px - 3; x <= px + 3; x++) {
    if (x < 1 || y < 1 || x > W - 2 || y > H - 2) continue; const i = y * W + x;
    if (local[i] === 1 && VAL[i] && !inHazard(hazards, x * RES, y * RES)) { restore.push(i); local[i] = 0; }
  }
  const minX = box ? Math.max(1, Math.min(sx, gx) - box) : 1, maxX = box ? Math.min(W - 2, Math.max(sx, gx) + box) : W - 2;
  const minY = box ? Math.max(1, Math.min(sy, gy) - box) : 1, maxY = box ? Math.min(H - 2, Math.max(sy, gy) + box) : H - 2;
  const g = new Float32Array(N).fill(Infinity), par = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const hf = [], hn = [];
  const push = (f, n) => { let i = hf.length; hf.push(f); hn.push(n); while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= f) break; hf[i] = hf[p]; hn[i] = hn[p]; i = p; } hf[i] = f; hn[i] = n; };
  const pop = () => { const rn = hn[0], lf = hf.pop(), ln = hn.pop(), n = hf.length; if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && hf[c + 1] < hf[c]) c++; if (hf[c] >= lf) break; hf[i] = hf[c]; hn[i] = hn[c]; i = c; } hf[i] = lf; hn[i] = ln; } return rn; };
  const s = sy * W + sx, goal = gy * W + gx; g[s] = 0; push(0, s);
  const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1];
  const { k1, k2, k3, k4 } = prof;
  let found = false;
  while (hf.length) {
    const n = pop(); if (closed[n]) continue; closed[n] = 1;
    if (n === goal) { found = true; break; }
    const nx = n % W, ny = (n / W) | 0;
    for (let k = 0; k < 8; k++) {
      const x = nx + DX[k], y = ny + DY[k]; if (x < minX || x > maxX || y < minY || y > maxY) continue;
      const m = y * W + x; if (local[m] || closed[m]) continue;
      const d = k < 4 ? RES : RES * 1.41421, sl = (SLP[n] + SLP[m]) * 0.05, dh = HF[m] - HF[n];
      const ng = g[n] + d * (1 + k1 * sl * sl + k4 * RGH[m]) + (dh > 0 ? dh * k2 : -dh * k3);
      if (ng < g[m]) { g[m] = ng; par[m] = n; push(ng + Math.hypot((x - gx) * RES, (y - gy) * RES), m); }
    }
  }
  for (const i of restore) local[i] = 1;
  if (!found) return null;
  const cells = []; for (let n = goal; n !== -1; n = par[n]) cells.push(n);
  cells.reverse();
  return cells;
}
function segClear(blk, prof, x0, y0, x1, y1) {
  const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(2, Math.ceil(L * 2));
  for (let k = 1; k < n; k++) {
    const t = k / n, x = Math.round(x0 + (x1 - x0) * t), y = Math.round(y0 + (y1 - y0) * t), i = y * W + x;
    if (blk[i] || SLP[i] > prof.los) return false;
  }
  return true;
}
function losSmooth(blk, prof, cells) {
  if (cells.length < 3) return cells.map(n => [n % W, (n / W) | 0]);
  const pts = cells.map(n => [n % W, (n / W) | 0]), out = [pts[0]];
  let a = 0;
  while (a < pts.length - 1) {
    let j = a + 1;
    while (j + 1 < pts.length && Math.hypot(pts[j + 1][0] - pts[a][0], pts[j + 1][1] - pts[a][1]) < 36 && segClear(blk, prof, pts[a][0], pts[a][1], pts[j + 1][0], pts[j + 1][1])) j++;
    out.push(pts[j]); a = j;
  }
  return out;
}
function resample(pts, step) {
  const out = [pts[0].slice()]; let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    let [x0, y0] = pts[i - 1]; const [x1, y1] = pts[i]; let seg = Math.hypot(x1 - x0, y1 - y0);
    while (carry + seg >= step) { const f = (step - carry) / seg; x0 += (x1 - x0) * f; y0 += (y1 - y0) * f; out.push([x0, y0]); seg = Math.hypot(x1 - x0, y1 - y0); carry = 0; }
    carry += seg;
  }
  const l = pts[pts.length - 1], lo = out[out.length - 1]; if (Math.hypot(l[0] - lo[0], l[1] - lo[1]) > 1) out.push(l.slice());
  return out;
}
T.resample = resample;
// gentle Chaikin smoothing for natural-looking corners
function chaikin(p, it) {
  for (let k = 0; k < it; k++) {
    if (p.length < 3) return p; const o = [p[0]];
    for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1]; o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); }
    o.push(p[p.length - 1]); p = o;
  }
  return p;
}
T.planLeg = function (profName, ax, az, bx, bz, hazards, blkCache) {
  const prof = T.PROFILES[profName];
  const blk = blkCache || buildBlock(prof, hazards || []);
  let cells = astar(blk, prof, ax, az, bx, bz, hazards || [], 170);
  if (!cells) cells = astar(blk, prof, ax, az, bx, bz, hazards || [], 0);
  if (!cells) return null;
  let pts = losSmooth(blk, prof, cells).map(p => [p[0] * RES, p[1] * RES]);
  pts[0] = [ax, az]; pts[pts.length - 1] = [bx, bz];
  pts = chaikin(pts, 2);
  return resample(pts, 8);
};
T.buildBlock = (profName, hazards) => buildBlock(T.PROFILES[profName], hazards || []);
// plan a whole mission: habitat -> stops... -> habitat. returns {legs:[pts], pts, stats} or {error, leg}
T.planMission = function (profName, stops, hazards, home) {
  const blk = buildBlock(T.PROFILES[profName], hazards || []);
  const wps = [home].concat(stops, [home]);
  const legs = [];
  for (let i = 0; i < wps.length - 1; i++) {
    const leg = T.planLeg(profName, wps[i].x, wps[i].z, wps[i + 1].x, wps[i + 1].z, hazards, blk);
    if (!leg) return { error: 'unreachable', leg: i };
    legs.push(leg);
  }
  return { legs, stats: T.routeStats(legs, stops.length) };
};
T.routeStats = function (legs, nStops) {
  let len = 0, up = 0, down = 0, maxS = 0, min = 0, o2 = 0, pwr = 0, rough = 0, nogoM = 0;
  const prof = [];             // elevation profile samples [dist, elev, slope, legIndex]
  legs.forEach((pts, li) => {
    for (let i = 0; i < pts.length; i++) {
      const [x, z] = pts[i], e = T.ground(x, z), s = T.slope(x, z);
      if (i > 0) {
        const [x0, z0] = pts[i - 1], d = Math.hypot(x - x0, z - z0), e0 = T.ground(x0, z0), dh = e - e0, gr = d > 0 ? dh / d : 0;
        len += d; if (dh > 0) up += dh; else down -= dh;
        const m = d / 1000 / T.walkKmh(gr) * 60; min += m; o2 += m * T.o2Rate(gr); pwr += m * T.pwrRate();
        if (s >= 15) nogoM += d;
      }
      if (s > maxS) maxS = s; rough = Math.max(rough, T.rough(x, z));
      if (i % 2 === 0 || i === pts.length - 1) prof.push([len, e, s, li]);
    }
  });
  const task = nStops * T.TASK_MIN; min += task; o2 += task * T.o2Rate(0) * 0.9; pwr += task * T.pwrRate();
  return { len, up, down, maxS, min, o2, pwr, rough, nogoM, prof };
};
})();
