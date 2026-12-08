/* 3D world (Three.js r149): terrain mesh with procedural detail and an AR slope overlay, Mars sky, Mount Sharp and
   the Gale crater rim on the horizon, rocks, boulder field, habitat, science-stop beacons, route markers and dust. */
(function () {
'use strict';
const MW = window.MW, T = MW.T;
const Wd = MW.W3 = {};
let renderer, scene, camera, sun, hemi, terrain, terrainMat, sky, skyMat, dust, dustMat, routeMesh, far, mountains;
let rocksS, rocksM, boulders, habitat, sandPatch, beacons = [], rings = [];
let Y0 = 0, quality = 'high';
const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3(), tmpE = new THREE.Euler();
const HAZE = new THREE.Color(0xd9a27c), HAZE_STORM = new THREE.Color(0xb7774f);
const SUN_DIR = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 27), THREE.MathUtils.degToRad(315)); // altitude 27°, from the south-west
Wd.SUN_DIR = SUN_DIR;
const U = {                       // uniforms shared with the terrain shader
  uScanC: { value: new THREE.Vector2() }, uScanR: { value: 0 }, uScanA: { value: 0 },
  uAR: { value: 0 }, uTime: { value: 0 }, uBase: { value: new THREE.Color(0x9a5236) },
  uMask: { value: null }, uPlayer: { value: new THREE.Vector2() }
};
Wd.U = U;
const y = (wx, wz) => T.ground(wx, wz) - Y0;      // world Y of the mesh surface
Wd.y = y;

Wd.init = function (canvas, q, texImg) {
  quality = q;
  Y0 = Math.floor(T.ELO) - 10; Wd.Y0 = Y0;
  renderer = new THREE.WebGLRenderer({ canvas, antialias: q !== 'low', powerPreference: 'high-performance', logarithmicDepthBuffer: true });
  renderer.setPixelRatio(q === 'high' ? Math.min(devicePixelRatio || 1, 1.5) : q === 'medium' ? 1 : 0.75);
  renderer.shadowMap.enabled = q !== 'low'; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  Wd.renderer = renderer; Wd.webgl2 = renderer.capabilities.isWebGL2;
  scene = new THREE.Scene(); Wd.scene = scene;
  scene.fog = new THREE.FogExp2(HAZE.clone(), 0.00024);
  camera = new THREE.PerspectiveCamera(68, 1, 0.1, 175000); camera.rotation.order = 'YXZ'; Wd.camera = camera;

  hemi = new THREE.HemisphereLight(0xf2c9a6, 0x5a2e1c, 0.62); scene.add(hemi);
  sun = new THREE.DirectionalLight(0xfff1e2, 1.25); sun.castShadow = q !== 'low';
  const sm = q === 'high' ? 2048 : 1024; sun.shadow.mapSize.set(sm, sm);
  const sc = sun.shadow.camera; sc.left = -140; sc.right = 140; sc.top = 140; sc.bottom = -140; sc.near = 10; sc.far = 1400;
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.6;
  scene.add(sun); scene.add(sun.target);
  const amb = new THREE.AmbientLight(0xb07050, 0.18); scene.add(amb);

  buildSky(); buildTerrain(texImg); buildFar(); buildMountains(); buildRocks(); buildDust(); buildRouteMarkers();
  Wd.objs = { sky, terrain, far, mountains, dust, sun, rocksS: rocksS.m, rocksM: rocksM.m };
  Wd.resize();
};
Wd.setQuality = q => { quality = q; };
Wd.resize = function () {
  const c = renderer.domElement, w = c.clientWidth || innerWidth, h = c.clientHeight || innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w < h ? 78 : 68; camera.updateProjectionMatrix();
};

/* ---------------- sky ---------------- */
function buildSky() {
  skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uSun: { value: SUN_DIR }, uStorm: { value: 0 }, uHaze: { value: HAZE.clone() } },
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w*0.99999; }',
    fragmentShader: `uniform vec3 uSun; uniform float uStorm; uniform vec3 uHaze; varying vec3 vD;
      void main(){ vec3 d = normalize(vD); float e = d.y;
        vec3 zen = vec3(0.47,0.31,0.24), hor = uHaze*1.04, col = mix(hor, zen, pow(clamp(e,0.,1.),0.5));
        col = mix(col, uHaze*0.9, smoothstep(0.02,-0.12,e));
        float s = max(dot(d,normalize(uSun)),0.);
        col += pow(s,6.)*vec3(0.22,0.16,0.10)*(1.-uStorm);
        col = mix(col, vec3(0.70,0.76,0.86), pow(s,60.)*0.55*(1.-uStorm));     /* the blue halo around the Martian sun */
        col += smoothstep(0.99955,0.99975,s)*vec3(1.6,1.55,1.45)*(1.-0.8*uStorm);
        col = mix(col, uHaze, uStorm*0.8);
        gl_FragColor = vec4(col,1.); }`
  });
  sky = new THREE.Mesh(new THREE.SphereGeometry(160000, 48, 24), skyMat); sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);
}

/* ---------------- terrain ---------------- */
const NOISE_GLSL = `
float h21(vec2 p){ p = mod(p, 512.); p = fract(p*vec2(0.1031,0.1030)); p += dot(p, p.yx+33.33); return fract((p.x+p.y)*p.x); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fb(vec2 p){ float s = 0., a = .5; for(int i=0;i<4;i++){ s += a*vn(p); p = p*2.03+17.1; a *= .5; } return s; }`;
function buildTerrain(texImg) {
  const s = quality === 'high' ? 1 : quality === 'medium' ? 2 : 3;
  T.setStep(s); Wd.step = s;
  const PW = T.PW, PH = T.PH, P = T.P, RES = T.RES, HP = T.HPAD;
  const nx = Math.floor((PW - 1) / s) + 1, nz = Math.floor((PH - 1) / s) + 1;
  const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2), sl = new Float32Array(nx * nz);
  for (let iz = 0, k = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++, k++) {
    const gx = ix * s, gz = iz * s, wx = (gx - P) * RES, wz = (gz - P) * RES;
    pos[k * 3] = wx; pos[k * 3 + 1] = HP[gz * PW + gx] - Y0; pos[k * 3 + 2] = wz;
    uv[k * 2] = wx / T.SIZE_X; uv[k * 2 + 1] = wz / T.SIZE_Z;
    sl[k] = T.slope(wx, wz);
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  for (let iz = 0, k = 0; iz < nz - 1; iz++) for (let ix = 0; ix < nx - 1; ix++) {
    const a = iz * nx + ix, b = (iz + 1) * nx + ix, c = (iz + 1) * nx + ix + 1, d = iz * nx + ix + 1;
    idx[k++] = a; idx[k++] = b; idx[k++] = d; idx[k++] = b; idx[k++] = c; idx[k++] = d;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aSlope', new THREE.BufferAttribute(sl, 1)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals(); g.computeBoundingSphere();
  const tex = new THREE.Texture(texImg); tex.flipY = false; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); tex.needsUpdate = true;
  // no-data mask (1 = real terrain)
  const mc = document.createElement('canvas'); mc.width = T.W; mc.height = T.H; const mx = mc.getContext('2d'), md = mx.createImageData(T.W, T.H);
  const vf = new Float32Array(T.W * T.H); for (let i = 0; i < vf.length; i++) vf[i] = T.VAL[i];
  const soft = T.boxBlur(T.boxBlur(vf, T.W, T.H, 4), T.W, T.H, 4);
  for (let i = 0; i < T.W * T.H; i++) { const v = Math.round(soft[i] * 255); md.data[i * 4] = md.data[i * 4 + 1] = md.data[i * 4 + 2] = v; md.data[i * 4 + 3] = 255; }
  mx.putImageData(md, 0, 0); const mt = new THREE.CanvasTexture(mc); mt.flipY = false; U.uMask.value = mt;
  terrainMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.97, metalness: 0 });
  const DBG = new URLSearchParams(location.search); const bump = Wd.webgl2 && !DBG.has('nobump');
  terrainMat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aSlope; varying float vSlope; varying vec3 vWPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSlope = aSlope; vWPos = (modelMatrix*vec4(transformed,1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying float vSlope; varying vec3 vWPos; uniform vec2 uScanC; uniform float uScanR, uScanA, uAR, uTime; uniform vec3 uBase; uniform sampler2D uMask; uniform vec2 uPlayer;
      ${NOISE_GLSL}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      float dCam = length(vWPos.xz - uPlayer);
      float outside = max(max(-vUv.x, vUv.x-1.), max(-vUv.y, vUv.y-1.));
      float msk = texture2D(uMask, clamp(vUv,0.,1.)).r;
      float procF = max(smoothstep(0., 0.02, outside), 1.-smoothstep(0.15,0.85,msk));
      float big = fb(vWPos.xz*0.0035);
      vec3 proc = uBase*(0.82+0.36*big);
      diffuseColor.rgb = mix(diffuseColor.rgb, proc, procF);
      float nHi = 1.-smoothstep(25., 160., dCam), nMid = 1.-smoothstep(120., 900., dCam);
      float d1 = fb(vWPos.xz*0.06), d2 = vn(vWPos.xz*0.9), d3 = vn(vWPos.xz*3.1);
      diffuseColor.rgb *= 0.9 + 0.22*(fb(vWPos.xz*0.012)-0.5) + nMid*0.2*(d1-0.5) + nHi*(0.14*(d2-0.5)+0.07*(d3-0.5));
      float peb = 0.; diffuseColor.rgb *= 0.95 + 0.1*vn(vWPos.xz*7.3)*nHi;
      float bright = smoothstep(0.72, 0.9, fb(vWPos.xz*0.025+9.))*0.12; diffuseColor.rgb *= 1.+bright;
      /* suit AR overlay: slope classes + 5 m contours */
      vec3 cls = vSlope >= 15. ? vec3(1.,0.22,0.16) : vSlope >= 10. ? vec3(1.,0.8,0.2) : vec3(0.3,0.95,0.8);
      float clsA = vSlope >= 15. ? 0.55 : vSlope >= 10. ? 0.42 : smoothstep(4.,10.,vSlope)*0.25;
      float arF = uAR*(1.-smoothstep(500.,1800.,dCam))*(1.-procF);
      diffuseColor.rgb = mix(diffuseColor.rgb, cls*0.9, arF*clsA);
      float ce = vWPos.y/5.; float cl = abs(fract(ce)-0.5)/max(fwidth(ce),1e-4);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.,0.95,0.85), arF*(1.-clamp(cl-0.2,0.,1.))*0.55);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float rd = length(vWPos.xz - uScanC);
      float ring = exp(-pow((rd-uScanR)/5.,2.))*uScanA;
      float grid = (1.-smoothstep(0.,0.08,abs(fract(vWPos.x/20.)-0.5)-0.46)) + (1.-smoothstep(0.,0.08,abs(fract(vWPos.z/20.)-0.5)-0.46));
      float inside = step(rd, uScanR)*uScanA*0.10*exp(-max(uScanR-rd,0.)/80.);
      totalEmissiveRadiance += vec3(0.30,1.0,0.86)*(ring*1.6 + grid*inside);`);
    if (bump) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { float fadeB = 1.-smoothstep(20., 140., dCam);
        float hh = fb(vWPos.xz*0.35)*0.35 + vn(vWPos.xz*2.2)*0.08 + peb*0.05;
        vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
        float hx = dFdx(hh), hy = dFdy(hh);
        vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx); float det = dot(dpx, r1);
        vec3 gr = sign(det)*(hx*r1 + hy*r2);
        normal = normalize(abs(det)*normal - gr*0.55*fadeB); }`);
  };
  terrain = new THREE.Mesh(g, terrainMat); terrain.receiveShadow = renderer.shadowMap.enabled; terrain.castShadow = false;
  scene.add(terrain);
}

/* ---------------- land beyond the map ---------------- */
function farHeight(wx, wz) {
  const RES = T.RES, mx = wx / RES, my = wz / RES;
  const cx = T.clamp(mx, -150, T.W + 150), cy = T.clamp(my, -150, T.H + 150);
  const base = T.planeAt(cx, cy), dd = Math.hypot(mx - cx, my - cy) * RES;
  return base + (T.fbm(wx / 6000, wz / 6000, 4) - 0.5) * 220 * T.smooth(0, 6000, dd) + (T.vnoise(wx / 900, wz / 900) - 0.5) * 30;
}
function buildFar() {
  // a ring of land around the padded map; its inner edge reuses the mesh's own edge vertices, so there is no seam
  const st = Wd.step, P = T.P, RES = T.RES, PW = T.PW, PH = T.PH;
  const nx = Math.floor((PW - 1) / st) + 1, nz = Math.floor((PH - 1) / st) + 1;
  const edge = [];
  for (let i = 0; i < nx - 1; i++) edge.push([i, 0]);
  for (let j = 0; j < nz - 1; j++) edge.push([nx - 1, j]);
  for (let i = nx - 1; i > 0; i--) edge.push([i, nz - 1]);
  for (let j = nz - 1; j > 0; j--) edge.push([0, j]);
  const M = edge.length, cx = T.SIZE_X / 2, cz = T.SIZE_Z / 2;
  const rings = [0, 60, 150, 300, 550, 900, 1400, 2100, 3000, 4200, 6000, 8500, 12000, 17000, 24000, 34000, 47000, 62000];
  const pos = new Float32Array(M * rings.length * 3);
  edge.forEach(([i, j], k) => {
    const gx = i * st, gz = j * st, ex = (gx - P) * RES, ez = (gz - P) * RES, eh = T.HPAD[gz * PW + gx] - Y0;
    let dx = ex - cx, dz = ez - cz; const dl = Math.hypot(dx, dz); dx /= dl; dz /= dl;
    rings.forEach((d, r) => {
      const x = ex + dx * d, z = ez + dz * d, o = (r * M + k) * 3;
      const fh = farHeight(x, z) - Y0, w = T.smooth(0, 2500, d);
      pos[o] = x; pos[o + 1] = eh + (fh - eh) * w - (r ? 0.3 : 0); pos[o + 2] = z;
    });
  });
  const idx = [];
  for (let r = 0; r < rings.length - 1; r++) for (let k = 0; k < M; k++) {
    const k2 = (k + 1) % M, a = r * M + k, b = (r + 1) * M + k, c = (r + 1) * M + k2, d = r * M + k2;
    idx.push(a, d, b, b, d, c);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  // orient faces upward whatever the winding came out as
  const n = g.attributes.normal; let up = 0; for (let i = 0; i < n.count; i += 97) up += n.getY(i);
  if (up < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const tt = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = tt; } g.computeVertexNormals(); }
  far = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x9a5236 })); far.frustumCulled = false; scene.add(far);
}
/* Mount Sharp (Aeolis Mons) to the south-east and the Gale crater rim, drawn as hazy silhouettes */
function buildMountains() {
  const mat = new THREE.ShaderMaterial({
    fog: false, uniforms: { uSun: { value: SUN_DIR }, uHaze: { value: HAZE.clone() }, uStorm: { value: 0 } },
    vertexShader: 'varying vec3 vN; varying vec3 vW; void main(){ vN = normalize(normal); vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }',
    fragmentShader: `uniform vec3 uSun, uHaze; uniform float uStorm; varying vec3 vN; varying vec3 vW;
      void main(){ float l = max(dot(normalize(vN), normalize(uSun)),0.)*0.7+0.3; vec3 c = vec3(0.56,0.33,0.22)*l;
        c = mix(c, vec3(0.64,0.42,0.30)*l, smoothstep(1500.,4500.,vW.y)*0.6);
        float dd = length(vW - cameraPosition); float hz = 1.-exp(-dd/24000.); hz = mix(hz, 1., uStorm);
        gl_FragColor = vec4(mix(c, uHaze, clamp(hz*0.93,0.,1.)),1.); }`
  });
  mountains = new THREE.Group(); Wd.mtnMat = mat;
  const cx = T.SIZE_X / 2 + 24000, cz = T.SIZE_Z / 2 + 33000, R = 31000;
  const g = new THREE.PlaneGeometry(2 * R, 2 * R, 140, 140); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const lx = p.getX(i), lz = p.getZ(i), r = Math.hypot(lx, lz), a = Math.atan2(lz, lx);
    const t = Math.max(0, 1 - r / R);
    const ridges = 0.75 + 0.5 * T.fbm(Math.cos(a) * 3 + r / 9000, Math.sin(a) * 3 + r / 9000, 5);
    let h = 5000 * Math.pow(t, 1.25) * ridges + 260 * T.fbm(lx / 3000, lz / 3000, 4) * t; h += Math.sin(h / 160) * 35 * t;   // layered terraces
    const wx = lx + cx, wz = lz + cz;
    const dRect = Math.hypot(Math.max(0, -wx, wx - T.SIZE_X), Math.max(0, -wz, wz - T.SIZE_Z));
    p.setXYZ(i, wx, farHeight(wx, wz) - Y0 + h - (t <= 0 ? 60 : 0) - (dRect < 4000 ? 1500 : 0), wz);
  }
  g.computeVertexNormals(); mountains.add(new THREE.Mesh(g, mat));
  // crater rim: a ring centred near Mount Sharp, radius about 76 km
  const rim = new THREE.RingGeometry(58000, 96000, 360, 28); rim.rotateX(-Math.PI / 2);
  const q = rim.attributes.position;
  for (let i = 0; i < q.count; i++) {
    const lx = q.getX(i), lz = q.getZ(i), r = Math.hypot(lx, lz), a = Math.atan2(lz, lx);
    const h = 1900 * Math.exp(-Math.pow((r - 77000) / 9500, 2)) * (0.55 + 0.75 * T.fbm(Math.cos(a) * 9 + 5, Math.sin(a) * 9 + 5, 5));
    q.setXYZ(i, lx + cx, T.ELO - Y0 + h - 40, lz + cz);
  }
  rim.computeVertexNormals(); mountains.add(new THREE.Mesh(rim, mat));
  mountains.traverse(o => { o.frustumCulled = false; });
  scene.add(mountains);
}

/* ---------------- rocks ---------------- */
function rockGeo(seed, detail) {
  const g = new THREE.IcosahedronGeometry(1, detail); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    tmpP.fromBufferAttribute(p, i); const n = T.fbm(tmpP.x * 1.7 + seed, tmpP.y * 1.7 + tmpP.z * 1.3 + seed * 2, 3);
    tmpP.multiplyScalar(0.72 + 0.56 * n); tmpP.y *= 0.78; p.setXYZ(i, tmpP.x, tmpP.y, tmpP.z);
  }
  g.computeVertexNormals(); return g;
}
const rockMat = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, flatShading: true });
function rand(seed) { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; }
const POOLS = [];
function buildRocks() {
  const mk = (count, tile, smin, smax, seed, detail) => {
    const m = new THREE.InstancedMesh(rockGeo(seed, detail), rockMat(), count); m.frustumCulled = false;
    m.castShadow = quality !== 'low'; m.receiveShadow = quality !== 'low';
    const r = rand(seed), base = [];
    for (let i = 0; i < count; i++) { const sz = smin + Math.pow(r(), 3) * (smax - smin); base.push({ x: r() * tile, z: r() * tile, s: sz, ry: r() * 6.28, rx: (r() - .5) * .5, sq: 0.7 + r() * 0.6 }); }
    const col = new THREE.Color(); for (let i = 0; i < count; i++) { const v = r(); col.setRGB(0.42 + 0.16 * v, 0.25 + 0.09 * v, 0.17 + 0.06 * v); m.setColorAt(i, col); }
    const pool = { m, tile, base, cx: 1e9, cz: 1e9 }; POOLS.push(pool); scene.add(m); return pool;
  };
  rocksS = mk(quality === 'low' ? 700 : 1500, 150, 0.08, 0.55, 11, 1);
  rocksM = mk(quality === 'low' ? 120 : 260, 520, 0.4, 1.7, 29, 1);
}
Wd.updateRocks = function (px, pz, force) {
  for (const pool of POOLS) {
    if (!force && Math.hypot(px - pool.cx, pz - pool.cz) < 6) continue;
    pool.cx = px; pool.cz = pz; const t = pool.tile;
    pool.base.forEach((b, i) => {
      let x = b.x + Math.round((px - b.x) / t) * t, z = b.z + Math.round((pz - b.z) / t) * t;
      let s = b.s;
      if (!T.inMap(x, z, 5) || inBoulderField(x, z) || nearHab(x, z, 22)) s = 0.0001;
      const sl = T.slope(x, z); if (sl > 12) s *= 1.3;
      tmpP.set(x, y(x, z) - s * 0.14, z); tmpE.set(b.rx, b.ry, 0); tmpQ.setFromEuler(tmpE); tmpS.set(s * b.sq, s, s / b.sq);
      tmpM.compose(tmpP, tmpQ, tmpS); pool.m.setMatrixAt(i, tmpM);
    });
    pool.m.instanceMatrix.needsUpdate = true;
  }
};
let FIELD = null, HAB = null;
const inBoulderField = (x, z) => FIELD && (x - FIELD.x) ** 2 + (z - FIELD.z) ** 2 < (FIELD.r + 4) ** 2;
const nearHab = (x, z, r) => HAB && (x - HAB.x) ** 2 + (z - HAB.z) ** 2 < r * r;
Wd.buildBoulderField = function (field) {
  FIELD = field; if (boulders) scene.remove(boulders);
  const r = rand(4242), cnt = quality === 'low' ? 900 : 2200, list = [];
  for (let i = 0; i < cnt * 3 && list.length < cnt; i++) {
    const a = r() * 6.2832, d = Math.sqrt(r()) * field.r, x = field.x + Math.cos(a) * d, z = field.z + Math.sin(a) * d;
    const dens = 1 - Math.pow(d / field.r, 2.2); if (r() > dens) continue;
    list.push({ x, z, s: 0.5 + Math.pow(r(), 2.2) * 2.3 * (0.6 + 0.6 * dens), ry: r() * 6.28, sq: 0.7 + r() * 0.6 });
  }
  boulders = new THREE.InstancedMesh(rockGeo(77, 2), new THREE.MeshStandardMaterial({ color: 0x5a3122, roughness: 0.9, flatShading: true }), list.length);
  boulders.frustumCulled = false; boulders.castShadow = quality !== 'low'; boulders.receiveShadow = quality !== 'low';
  list.forEach((b, i) => { tmpP.set(b.x, y(b.x, b.z) - b.s * 0.25, b.z); tmpE.set(0, b.ry, 0); tmpQ.setFromEuler(tmpE); tmpS.set(b.s * b.sq, b.s * 0.8, b.s / b.sq); tmpM.compose(tmpP, tmpQ, tmpS); boulders.setMatrixAt(i, tmpM); });
  Wd.boulderList = list; scene.add(boulders);
};

/* ---------------- habitat ---------------- */
Wd.buildHabitat = function (hab, faceTo) {
  HAB = hab; if (habitat) scene.remove(habitat);
  const G = new THREE.Group(), white = new THREE.MeshStandardMaterial({ color: 0xe6e0d8, roughness: 0.55, metalness: 0.1 });
  const grey = new THREE.MeshStandardMaterial({ color: 0x8c8780, roughness: 0.7, metalness: 0.3 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d2433, roughness: 0.35, metalness: 0.6 });
  const accent = new THREE.MeshStandardMaterial({ color: 0xff8a4c, roughness: 0.5, emissive: 0x401500 });
  const add = (geo, mat, x, yy, z, rx, ry, rz) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, yy, z); m.rotation.set(rx || 0, ry || 0, rz || 0); m.castShadow = m.receiveShadow = quality !== 'low'; G.add(m); return m; };
  add(new THREE.CylinderGeometry(11, 12, 0.8, 40), grey, 0, 0.1, 0);
  add(new THREE.SphereGeometry(6.5, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), white, 0, 0.5, 0);
  for (let i = 0; i < 8; i++) add(new THREE.TorusGeometry(6.55, 0.08, 6, 40, Math.PI), grey, 0, 0.5, 0, 0, i * Math.PI / 8, 0);
  add(new THREE.CylinderGeometry(2.3, 2.3, 9, 24), white, 9.5, 2.3, 0, 0, 0, Math.PI / 2);
  add(new THREE.CylinderGeometry(2.3, 2.3, 9, 24), white, -2, 2.3, 9.5, Math.PI / 2, 0, 0);
  add(new THREE.BoxGeometry(3.2, 3.2, 3.6), white, 15, 1.9, 0);                       // airlock
  add(new THREE.BoxGeometry(0.2, 2.2, 1.4), accent, 16.65, 1.6, 0);                    // hatch
  add(new THREE.TorusGeometry(2.32, 0.12, 8, 30), accent, 5.2, 2.3, 0, 0, Math.PI / 2, 0);
  for (let i = 0; i < 3; i++) {                                                        // solar arrays tilted at the sun
    const px = -14, pz = -10 + i * 7.5;
    add(new THREE.CylinderGeometry(0.12, 0.12, 2.2, 8), grey, px, 1.1, pz);
    const panel = add(new THREE.BoxGeometry(6, 0.12, 3), dark, px, 2.3, pz); panel.rotation.set(0, Math.atan2(SUN_DIR.x, SUN_DIR.z), 0); panel.rotateX(-0.6);
  }
  add(new THREE.CylinderGeometry(0.14, 0.2, 11, 8), grey, -6, 5.5, -9);                 // antenna mast
  add(new THREE.SphereGeometry(1.4, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2.4), white, -6, 10.6, -9, -0.9, 0.6, 0);
  const beaconL = add(new THREE.SphereGeometry(0.22, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff3020 }), -6, 11.2, -9); Wd.habBlink = beaconL;
  // pressurised rover
  const rv = new THREE.Group(); rv.position.set(4, 0, -16); rv.rotation.y = 0.5; G.add(rv);
  const body = new THREE.Mesh(new THREE.BoxGeometry(6.5, 2.4, 3.2), white); body.position.y = 2.1; rv.add(body);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.6, 2.9), dark); cab.position.set(3.2, 2.3, 0); rv.add(cab);
  for (let i = 0; i < 6; i++) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.5, 18), grey); w.rotation.x = Math.PI / 2; w.position.set(-2.4 + (i % 3) * 2.4, 0.75, i < 3 ? 1.75 : -1.75); rv.add(w); }
  rv.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = quality !== 'low'; });
  const lamp = new THREE.PointLight(0xffc89a, 1.2, 40, 2); lamp.position.set(17.5, 3.6, 0); G.add(lamp);
  G.position.set(hab.x, y(hab.x, hab.z) - 0.2, hab.z);
  G.rotation.y = Math.atan2(-(faceTo.z - hab.z), faceTo.x - hab.x);   // airlock faces the first leg
  habitat = G; scene.add(G);
  Wd.airlock = () => { const v = new THREE.Vector3(19, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), G.rotation.y); return { x: hab.x + v.x, z: hab.z + v.z }; };
};

/* ---------------- science-stop beacons ---------------- */
const beamMat = color => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide,
  uniforms: { uC: { value: new THREE.Color(color) }, uA: { value: 1 }, uT: { value: 0 } },
  vertexShader: 'varying vec2 vU; varying vec3 vW; void main(){ vU = uv; vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }',
  fragmentShader: `uniform vec3 uC; uniform float uA, uT; varying vec2 vU; varying vec3 vW;
    void main(){ float d = length(vW - cameraPosition); float near = smoothstep(25., 90., d);
      float a = pow(1.-vU.y, 1.6)*(0.55+0.45*sin(vU.y*40.-uT*3.))*uA*near*(0.35+0.65*smoothstep(4000.,300.,d)+0.25);
      gl_FragColor = vec4(uC*a, a); }`
});
Wd.buildBeacons = function (sites) {
  beacons.forEach(b => scene.remove(b.g)); beacons = [];
  sites.forEach((s, i) => {
    const g = new THREE.Group(), gy = y(s.x, s.z); g.position.set(s.x, gy, s.z);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 600, 16, 1, true), beamMat(0xffa060)); beam.position.y = 300; g.add(beam);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 8), new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.5, roughness: 0.4 })); pole.position.y = 1.3; g.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.55), new THREE.MeshStandardMaterial({ color: 0xff8a4c, side: THREE.DoubleSide, emissive: 0x552000 })); flag.position.set(0.47, 2.25, 0); g.add(flag);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.45, 0.5), new THREE.MeshStandardMaterial({ color: 0xe8e2da, roughness: 0.5 })); box.position.set(-0.8, 0.22, 0.6); g.add(box);
    g.traverse(o => { if (o.isMesh && o !== beam) o.castShadow = quality !== 'low'; });
    scene.add(g); beacons.push({ g, beam, flag, site: s });
  });
  rings.forEach(r => scene.remove(r)); rings = [];
  sites.forEach(s => { const r = groundRing(s.x, s.z, 30, 0xffb070, 0.9, 0.55); scene.add(r); rings.push(r); });
};
Wd.setBeaconState = function (i, state) {     // 'next' | 'todo' | 'done'
  const b = beacons[i]; if (!b) return;
  const c = state === 'done' ? 0x4df2cc : state === 'next' ? 0xffd2a0 : 0xff8a4c;
  b.beam.material.uniforms.uC.value.set(c); b.beam.material.uniforms.uA.value = state === 'next' ? 1.25 : state === 'done' ? 0.55 : 0.7;
  b.flag.material.color.set(state === 'done' ? 0x4df2cc : 0xff8a4c);
  if (rings[i]) rings[i].material.color.set(state === 'done' ? 0x4df2cc : 0xffb070);
};
// a ribbon that follows the ground (for site work zones and hazard boundaries)
function groundRing(cx, cz, r, color, width, opacity) {
  const seg = Math.max(48, Math.round(r * 0.6)), pos = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const a = i / seg * 6.2832, ca = Math.cos(a), sa = Math.sin(a);
    for (const rr of [r - width / 2, r + width / 2]) { const x = cx + ca * rr, z = cz + sa * rr; pos.push(x, y(x, z) + 0.35, z); }
    if (i < seg) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }));
  m.renderOrder = 2; return m;
}
Wd.addHazardRing = function (h) { const m = groundRing(h.x, h.z, h.r + (h.buf || 20), 0xff4a3d, 2.4, 0.85); scene.add(m); rings.push(m); return m; };

/* ---------------- soft-sand trap ---------------- */
Wd.buildSand = function (sand) {
  if (sandPatch) { scene.remove(sandPatch); sandPatch = null; } if (!sand) return;
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  const gr = x.createRadialGradient(64, 64, 10, 64, 64, 64); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.7, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  const g = new THREE.PlaneGeometry(sand.r * 2.2, sand.r * 2.2, 28, 28); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const wx = p.getX(i) + sand.x, wz = p.getZ(i) + sand.z; p.setXYZ(i, wx, y(wx, wz) + 0.06, wz); }
  g.computeVertexNormals();
  sandPatch = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xc98a5a, roughness: 1, transparent: true, alphaMap: new THREE.CanvasTexture(c), depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  sandPatch.receiveShadow = true; scene.add(sandPatch);
};

/* ---------------- route markers ---------------- */
const RM_N = 150;
function buildRouteMarkers() {
  const g = new THREE.RingGeometry(0.22, 0.5, 20); g.rotateX(-Math.PI / 2);
  routeMesh = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0xffe2c8, transparent: true, opacity: 0.85, depthWrite: false }), RM_N);
  routeMesh.frustumCulled = false; routeMesh.renderOrder = 3; routeMesh.count = 0; scene.add(routeMesh);
}
Wd.updateRoute = function (route, fromIdx, color) {
  let n = 0; routeMesh.material.color.set(color);
  for (let i = Math.max(0, fromIdx); i < route.length && n < RM_N; i++) {
    const [x, z] = route[i]; tmpP.set(x, y(x, z) + 0.12, z); tmpQ.identity(); const s = 1 + Math.min(1.4, n * 0.012); tmpS.set(s, 1, s);
    tmpM.compose(tmpP, tmpQ, tmpS); routeMesh.setMatrixAt(n++, tmpM);
  }
  routeMesh.count = n; routeMesh.instanceMatrix.needsUpdate = true;
};

/* ---------------- dust ---------------- */
function buildDust() {
  const n = quality === 'low' ? 900 : 2200, p = new Float32Array(n * 3), r = rand(5);
  for (let i = 0; i < n; i++) { p[i * 3] = r() * 90; p[i * 3 + 1] = r() * 30; p[i * 3 + 2] = r() * 90; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  dustMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uCam: { value: new THREE.Vector3() }, uT: { value: 0 }, uWind: { value: new THREE.Vector2(6, 2) }, uA: { value: 0.35 }, uPR: { value: renderer.getPixelRatio() } },
    vertexShader: `uniform vec3 uCam; uniform float uT, uPR; uniform vec2 uWind; varying float vF;
      void main(){ vec3 p = position; p.xz += uWind*uT; p.y += sin(uT*0.7+position.x)*1.5;
        vec3 w = uCam + mod(p - uCam + vec3(45.,6.,45.), vec3(90.,30.,90.)) - vec3(45.,6.,45.);
        vec4 mv = viewMatrix*vec4(w,1.); gl_Position = projectionMatrix*mv; float d = -mv.z; vF = smoothstep(45.,5.,d)*smoothstep(0.5,3.,d);
        gl_PointSize = clamp(42./d, 1., 6.)*uPR; }`,
    fragmentShader: 'uniform float uA; varying float vF; void main(){ vec2 c = gl_PointCoord-0.5; float a = smoothstep(0.5,0.1,length(c))*uA*vF; gl_FragColor = vec4(0.95,0.76,0.6,a); }'
  });
  dust = new THREE.Points(g, dustMat); dust.frustumCulled = false; scene.add(dust);
}

/* ---------------- per-frame ---------------- */
Wd.setStorm = function (k) {           // 0..1
  const c = HAZE.clone().lerp(HAZE_STORM, k);
  scene.fog.color.copy(c); scene.fog.density = 0.00024 + k * 0.0011;
  skyMat.uniforms.uStorm.value = k; skyMat.uniforms.uHaze.value.copy(c);
  Wd.mtnMat.uniforms.uStorm.value = k; Wd.mtnMat.uniforms.uHaze.value.copy(c);
  sun.intensity = 1.25 * (1 - 0.6 * k); hemi.intensity = 0.62 * (1 - 0.25 * k);
  dustMat.uniforms.uA.value = 0.3 + k * 0.6;
};
Wd.frame = function (t, px, pz, wind) {
  U.uTime.value = t; U.uPlayer.value.set(px, pz);
  dustMat.uniforms.uT.value = t; dustMat.uniforms.uCam.value.copy(camera.position); dustMat.uniforms.uWind.value.set(wind.x, wind.z);
  beacons.forEach(b => { b.beam.material.uniforms.uT.value = t; });
  if (Wd.habBlink) Wd.habBlink.visible = (t % 1.6) < 0.25;
  // keep the shadow box around the player
  const sy = y(px, pz);
  sun.position.set(px + SUN_DIR.x * 700, sy + SUN_DIR.y * 700, pz + SUN_DIR.z * 700); sun.target.position.set(px, sy, pz);
  sky.position.copy(camera.position);
  renderer.render(scene, camera);
};
Wd.project = function (x, yy, z) { tmpP.set(x, yy, z).project(camera); return { x: tmpP.x, y: tmpP.y, z: tmpP.z }; };
})();
