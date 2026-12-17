import * as THREE from 'three';
import { G, BLOCK, CAMPUS, COLORS } from './config.js';
import { neon, std, box, cyl, sphere, canvasTex, rand, setDayNeon, clamp, lerp } from './util.js';
import { buildParks } from './parks.js';
import { buildFunpark } from './funpark.js';
import { buildTransit } from './transit.js';
import { buildFuji, buildDeck, fujiViewAngle } from './fuji.js';

const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const C = (h) => new THREE.Color(h);
const PAL = {
  night: { top: C('#050a1f'), hor: C('#1d1a48'), fog: C('#12143a'), hemiS: C('#5a68c8'), hemiG: C('#141428'), sun: C('#9fb0ff') },
  dusk:  { top: C('#5a5fb0'), hor: C('#ffb08a'), fog: C('#f0b8a8'), hemiS: C('#ffd2b0'), hemiG: C('#8a7a7a'), sun: C('#ffb070') },
  day:   { top: C('#3d8ff0'), hor: C('#c9ecff'), fog: C('#bfe2ff'), hemiS: C('#d8efff'), hemiG: C('#8fb07a'), sun: C('#fff6e0') },
};

/** Real local time (or ?hour=HH for previews) → light state. */
export function timeOfDay(override) {
  const d = new Date();
  const h = override != null ? override : d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
  const day = smooth(5.3, 7.6, h) * (1 - smooth(17.2, 19.4, h));
  const dusk = Math.max(Math.exp(-Math.pow((h - 6.4) / 0.9, 2)), Math.exp(-Math.pow((h - 18.2) / 0.9, 2)));
  return { h, day, dusk, night: 1 - day };
}

// >>> crossing-logic — pure helpers (no THREE), shared by cars, walkers and lab agents; tested headlessly
/** Junction cycle: X green 12s → yellow 3s → all-red 2s → Z green 12s → yellow 3s → all-red 2s. `axis` = direction of travel.
 *  (Long amber + all-red so a car that commits on amber, or a slow bus, has cleared the box before cross traffic moves.) */
export const GREEN = 12, AMBER = 3, ALLRED = 2, HALF = GREEN + AMBER + ALLRED, CYC = HALF * 2;
export const sigOf = (p, axis) => { // p = junction phase in [0, CYC) → [state 'g'|'y'|'r', seconds of green left]
  const q = (p + (axis === 'z' ? HALF : 0)) % CYC;
  return q < GREEN ? ['g', GREEN - q] : q < GREEN + AMBER ? ['y', 0] : ['r', 0];
};
/** Amber dilemma: can a car at speed v still stop comfortably `d` metres before its stop line? If not, it should go. */
export const cantStop = (v, d) => d < (v * v) / 8 + 0.6;
/** Cap a vehicle's speed for a signal `stop` metres before the zebra/junction centre; `front` = bumper's distance to it. */
export const carSignalCap = (v, st, front, stop) =>
  st !== 'g' && front > stop - 0.3 && !(st === 'y' && front < stop + 1.2) ? Math.min(v, Math.max(0, (front - stop) * 1.6)) : v;
/** Mid-block zebras (no junction) where lab agents cross from the plaza: centre, and the axis a person walks along. */
export const MID_ZEBRAS = [{ x: 12, z: 0, walk: 'x' }, { x: -12, z: 0, walk: 'x' }, { x: 0, z: 12, walk: 'z' }, { x: 0, z: -12, walk: 'z' }];
export const MID_T = { G: 8, Y: 3, R: 1.5, W: 7, C: 1.5 }; // min car green, yellow, all-red, walk, clearance (cars still red)
export const MID_NEXT = { G: 'Y', Y: 'R', R: 'W', W: 'C', C: 'G' };
/** Push-button signal: cars keep green until someone waits (m.demand), then yellow → all-red → walk → clearance → green. */
export const midStep = (m, dt) => {
  m.t += dt;
  if (m.st === 'G' ? m.demand && m.t >= MID_T.G : m.t >= MID_T[m.st]) { m.st = MID_NEXT[m.st]; m.t = 0; }
  m.demand = false;
};
export const midCar = (m) => (m.st === 'G' ? 'g' : m.st === 'Y' ? 'y' : 'r');
export const midPed = (m) => (m.st === 'W' ? ['g', MID_T.W - m.t] : ['r', 0]);
export const ROAD_HW = 2.1, PED_R = 0.6, VALVE = 3;
/** Seconds a person at `speed` needs to clear a whole carriageway (kerb to kerb, plus body). */
export const crossNeed = (speed) => (2 * (ROAD_HW + PED_R)) / Math.max(0.3, speed) + 0.5;
/** May a person START crossing on this pedestrian signal? Only on green with enough of it left (never asks for more than the phase gives). */
export const pedMayStart = (st, left, need, walkMax) => st === 'g' && left >= Math.min(need, walkMax - 0.5);
/** Which carriageway a body at (x,z) is on, among the roads crossed when walking along `walk` ('x' → the N–S roads x=R):
 *  { walk, R: road centre line } or null. Walking beside a road along its kerb is not crossing it. */
export const bandOf = (x, z, nodes, walk, pad = PED_R) => {
  const c = walk === 'x' ? x : z;
  for (const R of nodes) if (Math.abs(c - R) < ROAD_HW + pad) return { walk, R };
  return null;
};
/**
 * One walking step of a lab agent near the streets. Returns true if it may move to (x1,z1).
 * - Off the road: free.  - Stepping onto a road: only on the pedestrian green with time left (signalled / push-button
 *   zebra; unsignalled roads just need a clear lane); then the agent is committed (a.cross) and cars must yield to it.
 * - Committed: only a car body physically in the way blocks it, and never for longer than VALVE seconds.
 * Agents waiting on the kerb are not on the road, so cars never wait for them — nobody waits for each other.
 * ctx: band(x,z), zebra(band,x,z) → {st,left,walkMax,request?}|null, clear(x,z) (no car in/near that spot), bodyOk(x0,z0,x1,z1).
 */
export function agentCrossStep(a, x0, z0, x1, z1, speed, dt, ctx) {
  const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz) || 1;
  if (a.cross) {
    const w = a.cross.walk;
    if (!ctx.band(x0, z0, w) && !ctx.band(x1, z1, w)) { a.cross = null; a.onRoad = false; a.blocked = 0; a.force = false; return true; }
    a.onRoad = true;
    if (a.force || ctx.bodyOk(x0, z0, x1, z1)) { a.blocked = 0; return true; }
    if ((a.blocked = (a.blocked || 0) + dt) > VALVE) a.force = true; // valve: from now on the car holds back while the agent clears
    return false;
  }
  const walk = Math.abs(dx) >= Math.abs(dz) ? 'x' : 'z';
  const b0 = ctx.band(x0, z0, walk), b1 = ctx.band(x1, z1, walk);
  if (b0) { a.cross = b0; a.onRoad = true; a.blocked = 0; a.wait = 0; return true; } // somehow already on the road: get off it
  a.onRoad = false;
  if (!b1) { a.wait = 0; return true; }
  const zb = ctx.zebra(b1, x1, z1);
  if (zb && zb.request) zb.request();
  const green = !zb || pedMayStart(zb.st, zb.left, crossNeed(speed), zb.walkMax);
  if (green && (ctx.clear(x0 + (dx / l) * 1.5, z0 + (dz / l) * 1.5) || a.wait > VALVE)) { a.cross = b1; a.onRoad = true; a.wait = 0; a.blocked = 0; return true; }
  if (green) a.wait = (a.wait || 0) + dt; // time blocked while it was our turn (summed over cycles) → valve
  return false;
}
// <<< crossing-logic

export function buildWorld(scene, reduced, hourOverride) {
  const ups = [];
  const state = { day: 1, night: 0, dusk: 0, h: 12 };
  const nightOnly = []; // materials that only glow after dark

  // ---------- sky ----------
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTop: { value: C('#000') }, uHor: { value: C('#000') }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunC: { value: C('#fff') }, uNight: { value: 0 } },
    vertexShader: `varying vec3 vW; void main(){ vW = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform vec3 uTop, uHor, uSunC, uSun; uniform float uNight; varying vec3 vW;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(41.3,289.1)))*43758.5); }
      void main(){ float h = vW.y;
        vec3 c = mix(uHor, uTop, smoothstep(-.02, .55, h));
        c = mix(c, uHor*.55, smoothstep(0., -.2, h));
        float s = max(dot(vW, normalize(uSun)), 0.); c += uSunC*(pow(s, 600.)*2. + pow(s, 12.)*.25)*(1.-uNight*.7);
        vec2 g = floor(vW.xz/ max(.15,vW.y) * 140.); float st = step(.997, h21(g)) * smoothstep(.05,.3,h) * uNight;
        c += vec3(st);
        gl_FragColor = vec4(c, 1.); }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), skyMat));
  const fuji = buildFuji(scene);
  buildDeck(scene);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.left = -55; sun.shadow.camera.right = 55; sun.shadow.camera.top = 55; sun.shadow.camera.bottom = -55;
  sun.shadow.camera.far = 400; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  // ---------- ground & far city ----------
  const far = new THREE.Mesh(new THREE.CircleGeometry(880, 64), std('#9bb59a'));
  far.rotation.x = -Math.PI / 2; far.position.y = -0.05; far.receiveShadow = true; scene.add(far);
  const farMat = far.material;

  const winTex = canvasTex(64, 128, (ctx, w, h) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    for (let y = 6; y < h; y += 14) for (let x = 5; x < w; x += 12) if (Math.random() < 0.45) { ctx.fillStyle = Math.random() < 0.8 ? '#ffd9a0' : '#9fe0ff'; ctx.fillRect(x, y, 7, 8); }
  }).tex;
  const pastel = ['#f6e3c8', '#d8e6f5', '#f2d0d8', '#d9efd9', '#e9e0f7', '#fff1c4', '#cfe6ee'];
  const cityMats = [];
  const roads = new THREE.Group(); scene.add(roads);
  for (let i = 0; i < 230; i++) {
    const a = Math.random() * Math.PI * 2, r = rand(92, 330); // the greenbelt park fills 45–90
    const x = Math.sin(a) * r, z = Math.cos(a) * r;
    const camSide = z > 20;
    let h = rand(4, 14) + Math.max(0, r - 80) * rand(0.05, 0.35);
    if (camSide) h = Math.min(h, 3 + Math.max(0, r - 90) * 0.12);
    const vf = fujiViewAngle(x, z); // keep the sightline to Fuji open: none dead ahead, only low ones beside it
    if (vf < 0.25) continue;
    if (vf < 0.45) h = Math.min(h, 6);
    const w = rand(8, 18), d = rand(8, 18);
    const tex = winTex.clone(); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(Math.max(1, Math.round(w / 5)), Math.max(1, Math.round(h / 5)));
    const m = new THREE.MeshToonMaterial({ color: pastel[i % pastel.length], emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0 });
    cityMats.push(m);
    const b = box(w, h, d, m, Math.round(x / 6) * 6, h / 2, Math.round(z / 6) * 6); b.castShadow = r < 120; scene.add(b);
    const roof = box(w * 0.4, 1.2, d * 0.4, std('#8a93a8'), b.position.x, h + 0.6, b.position.z); scene.add(roof);
  }
  // city road grid outside the campus
  const asphalt = std('#5c6273');
  for (let k = -6; k <= 6; k++) {
    const p = k * 48 + 36 * Math.sign(k || 1);
    if (Math.abs(p) < 45) continue;
    roads.add(box(700, 0.04, 7, asphalt, 0, 0.0, p), box(7, 0.04, 700, asphalt, p, 0.0, 0));
  }

  // ---------- campus ground (painted plan) ----------
  const S = CAMPUS * 2 + 8, PX = 2048, k = PX / S;
  const W = (v) => (v + S / 2) * k;
  const plan = canvasTex(PX, PX, (ctx) => {
    ctx.fillStyle = '#7fbf6a'; ctx.fillRect(0, 0, PX, PX); // lawn
    // sidewalk base for the whole campus
    ctx.fillStyle = '#d9dde6'; ctx.fillRect(W(-CAMPUS), W(-CAMPUS), 2 * CAMPUS * k, 2 * CAMPUS * k);
    // streets (6 wide) between blocks + outer loop
    ctx.fillStyle = '#5a6072';
    for (const c of [-12, 12, -36, 36]) { ctx.fillRect(W(c - 3), W(-39), 6 * k, 78 * k); ctx.fillRect(W(-39), W(c - 3), 78 * k, 6 * k); }
    // curbs/sidewalk stripes along streets
    ctx.fillStyle = '#c6ccd8';
    for (const c of [-12, 12, -36, 36]) for (const s of [-1, 1]) { ctx.fillRect(W(c + s * 3 - 0.9), W(-39), 1.8 * k, 78 * k); ctx.fillRect(W(-39), W(c + s * 3 - 0.9), 78 * k, 1.8 * k); }
    ctx.fillStyle = '#5a6072';
    for (const c of [-12, 12, -36, 36]) { ctx.fillRect(W(c - 2.1), W(-38), 4.2 * k, 76 * k); ctx.fillRect(W(-38), W(c - 2.1), 76 * k, 4.2 * k); }
    // lane dashes
    ctx.strokeStyle = '#fff6c8'; ctx.lineWidth = 0.18 * k; ctx.setLineDash([1.6 * k, 1.6 * k]);
    for (const c of [-12, 12, -36, 36]) { ctx.beginPath(); ctx.moveTo(W(c), W(-38)); ctx.lineTo(W(c), W(38)); ctx.stroke(); ctx.beginPath(); ctx.moveTo(W(-38), W(c)); ctx.lineTo(W(38), W(c)); ctx.stroke(); }
    ctx.setLineDash([]);
    // intersections: clean + zebra crossings
    for (const x of [-36, -12, 12, 36]) for (const z of [-36, -12, 12, 36]) {
      ctx.fillStyle = '#5a6072'; ctx.fillRect(W(x - 2.1), W(z - 2.1), 4.2 * k, 4.2 * k);
      ctx.fillStyle = '#f4f6fb';
      for (let i = -3; i <= 3; i++) {
        for (const s of [-1, 1]) {
          ctx.fillRect(W(x + i * 0.55 - 0.18), W(z + s * 3.1 - 0.5), 0.36 * k, 1.0 * k);
          ctx.fillRect(W(x + s * 3.1 - 0.5), W(z + i * 0.55 - 0.18), 1.0 * k, 0.36 * k);
        }
      }
    }
    // mid-block zebras where the lab agents cross from the plaza
    ctx.fillStyle = '#f4f6fb';
    for (const [x, z, alongZ] of [[12, 0, true], [-12, 0, true], [0, 12, false], [0, -12, false]])
      for (let i = -3; i <= 3; i++) {
        if (alongZ) ctx.fillRect(W(x + i * 0.55 - 0.18), W(z - 2.6), 0.36 * k, 5.2 * k);
        else ctx.fillRect(W(x - 2.6), W(z + i * 0.55 - 0.18), 5.2 * k, 0.36 * k);
      }
    // block plots: lawn with paved yard
    for (const bx of [-1, 0, 1]) for (const bz of [-1, 0, 1]) {
      const cx = bx * G, cz = bz * G, hb = BLOCK / 2 - 0.4;
      ctx.fillStyle = bx === 0 && bz === 0 ? '#e7e3f2' : '#86c873';
      ctx.fillRect(W(cx - hb), W(cz - hb), 2 * hb * k, 2 * hb * k);
      if (bx === 0 && bz === 0) { // plaza tiles
        ctx.strokeStyle = 'rgba(120,110,170,.25)'; ctx.lineWidth = 2;
        for (let i = -8; i <= 8; i += 1.5) { ctx.beginPath(); ctx.moveTo(W(cx + i), W(cz - hb)); ctx.lineTo(W(cx + i), W(cz + hb)); ctx.stroke(); ctx.beginPath(); ctx.moveTo(W(cx - hb), W(cz + i)); ctx.lineTo(W(cx + hb), W(cz + i)); ctx.stroke(); }
      }
    }
  });
  plan.tex.anisotropy = 8;
  const groundMat = new THREE.MeshToonMaterial({ map: plan.tex });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(S, S), groundMat);
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

  // ---------- trees, lamps, sensors ----------
  const trunkG = new THREE.CylinderGeometry(0.16, 0.22, 1.4, 6); trunkG.translate(0, 0.7, 0);
  const crownG = new THREE.IcosahedronGeometry(1, 1); crownG.translate(0, 2.2, 0);
  const treeSpots = [];
  for (const c of [-12, 12, -36, 36]) for (let v = -34; v <= 34; v += 5.5) for (const s of [-1, 1]) {
    if ([-36, -12, 12, 36].some((q) => Math.abs(v - q) < 4.5)) continue;
    const p = new THREE.Vector3(c + s * 3.9, 0, v); if (Math.random() < 0.55) treeSpots.push(p);
    const q = new THREE.Vector3(v, 0, c + s * 3.9); if (Math.random() < 0.55) treeSpots.push(q);
  }
  const trees = treeSpots.filter((p) => !(Math.abs(p.x) < 10 && Math.abs(p.z) < 10));
  const trunks = new THREE.InstancedMesh(trunkG, std('#8a5a3a'), trees.length);
  const crowns = new THREE.InstancedMesh(crownG, std('#ffffff'), trees.length);
  const greens = ['#4fbf5a', '#3faa6a', '#6fcf55', '#2f9f5f', '#8ad66a', '#ff9fc8'];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  trees.forEach((p, i) => {
    const s = p.z > 30 ? rand(0.45, 0.6) : rand(0.75, 1.1);
    m4.compose(p, q.setFromEuler(new THREE.Euler(0, rand(0, 6), 0)), sc.set(s, s * rand(0.9, 1.2), s));
    trunks.setMatrixAt(i, m4); crowns.setMatrixAt(i, m4); crowns.setColorAt(i, C(greens[i % greens.length]));
  });
  trunks.castShadow = crowns.castShadow = true; scene.add(trunks, crowns);

  // street lamps along the inner streets (glow at night)
  const lampHead = neon('#ffe2a8', 2.2);
  const poleM = std('#4a5068');
  const pools = [];
  const poolTex = canvasTex(64, 64, (ctx, w, h) => { const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,220,150,1)'); g.addColorStop(1, 'rgba(255,220,150,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); }).tex;
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  for (const c of [-12, 12]) for (const v of [-30, -20, 20, 30, -4.5, 4.5]) for (const swap of [0, 1]) {
    const x = swap ? v : c + 3.4, z = swap ? c + 3.4 : v;
    const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
    g.add(cyl(0.07, 0.09, 3.6, poleM, 6, 0, 1.8, 0), sphere(0.22, lampHead, 0, 3.7, 0, 10));
    const pool = new THREE.Mesh(new THREE.CircleGeometry(2.4, 24), poolMat); pool.rotation.x = -Math.PI / 2; pool.position.y = 0.03; g.add(pool);
  }

  // air-quality sensor poles (LED shows a live AQI colour)
  const sensors = [];
  for (const [x, z] of [[-15.6, -20], [15.6, -28], [-28, 15.6], [28, -15.6], [15.6, 28], [-20, -15.6], [6, 15.6], [-6, -15.6]]) {
    const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
    g.add(cyl(0.06, 0.06, 2.4, poleM, 6, 0, 1.2, 0), box(0.5, 0.6, 0.35, std('#eef2fa'), 0, 2.4, 0));
    const led = new THREE.MeshBasicMaterial({ color: 0x3fd17a }); const l = sphere(0.09, led, 0, 2.45, 0.2, 8); g.add(l);
    sensors.push(led);
  }
  const aqi = ['#3fd17a', '#ffd23f', '#ff9a3c'];
  let sensT = 0;
  ups.push((t, dt) => { sensT -= dt; if (sensT < 0) { sensT = 2.5; sensors.forEach((m) => m.color.set(aqi[(Math.random() * (Math.random() < 0.7 ? 1 : 3)) | 0]).multiplyScalar(1.6)); } });

  // ---------- street network shared by traffic, signals and pedestrians ----------
  const NODES = [-36, -12, 12, 36];
  const nIdx = (i, j) => i * 4 + j;
  const nPos = (n) => new THREE.Vector3(NODES[(n / 4) | 0], 0, NODES[n % 4]);
  const nbr = (n) => { const i = (n / 4) | 0, j = n % 4, o = []; if (i > 0) o.push(nIdx(i - 1, j)); if (i < 3) o.push(nIdx(i + 1, j)); if (j > 0) o.push(nIdx(i, j - 1)); if (j < 3) o.push(nIdx(i, j + 1)); return o; };
  const lit = (n) => nbr(n).length >= 3;               // the 4 outer corners are plain bends
  const obstacles = [];                                 // things cars must not hit (walkers + agents, filled below / by main)
  const cars = [], way = { x: 0, z: 0, yaw: 0 };
  /** How far (x,z), for a body of radius r, intrudes on a vehicle: its body (moving or parked) or the road just ahead of a moving one. 0 = free. */
  const carIntrusion = (x, z, r, bodyOnly = false) => {
    let pen = 0;
    for (const c of cars) {
      const P = c.g.position, rx = x - P.x, rz = z - P.z;
      if (rx * rx + rz * rz > 144) continue;
      const fx = Math.sin(c.g.rotation.y), fz = Math.cos(c.g.rotation.y), ahead = rx * fx + rz * fz, lat = Math.abs(rx * fz - rz * fx);
      const ex = c.len / 2 + r + 0.2 - Math.abs(ahead), ez = 0.55 + r + 0.2 - lat;
      if (ex > 0 && ez > 0) pen = Math.max(pen, 0.5 + Math.min(ex, ez));
      else if (!bodyOnly && c.v >= 0.3 && turningNow(c)) { // mid-turn: the road ahead of it is a curve
        for (let d = 0.5, D = 1.2 + c.v * 1.2; d < D; d += 0.5) { poseAt(c, d, way);
          const qx = x - way.x, qz = z - way.z, sn = Math.sin(way.yaw), cs = Math.cos(way.yaw);
          if (Math.abs(qx * sn + qz * cs) < c.len / 2 + r && Math.abs(qx * cs - qz * sn) < c.wid / 2 + r + 0.3) { pen = Math.max(pen, 0.01 + (D - d) * 0.05); break; } }
      } else if (!bodyOnly && c.v >= 0.3 && ahead > 0 && ahead < c.len / 2 + r + 1.2 + c.v * 1.2 && lat < 0.55 + r + 0.3) pen = Math.max(pen, 0.01 + (c.len / 2 + r + 1.2 + c.v * 1.2 - ahead) * 0.05);
    }
    return pen;
  };
  /** Is (x,z) inside the side of a vehicle that is driving past? Nobody steps into that, however long they have waited (a parked one could block them for good). */
  const inFlank = (x, z) => cars.some((c) => { if (c.v < 0.2) return false; const P = c.g.position, rx = x - P.x, rz = z - P.z, fx = Math.sin(c.g.rotation.y), fz = Math.cos(c.g.rotation.y);
    return Math.abs(rx * fx + rz * fz) < c.len / 2 - 0.1 && Math.abs(rx * fz - rz * fx) < c.wid / 2 + 0.15; });
  /** May a body step from (x0,z0) to (x1,z1)? Never further into a vehicle's way. */
  const canStep = (x0, z0, x1, z1, r) => { const p1 = carIntrusion(x1, z1, r); return p1 === 0 || p1 <= carIntrusion(x0, z0, r) + 1e-6; };

  // ---------- traffic lights ----------
  // cycle per junction: X green 7s → yellow 1.5s → all-red .5s → Z green 7s → yellow 1.5s → all-red .5s (see sigOf)
  const phase = (n, t) => (t + (((n / 4) | 0) + (n % 4)) % 2 * HALF) % CYC;
  const sig = (n, axis, t) => (lit(n) ? sigOf(phase(n, t), axis) : ['g', 99]); // → [state 'g'|'y'|'r', seconds of green left]
  const lampCol = { r: C('#ff3344'), y: C('#ffc23a'), g: C('#36ff8a') };
  const sigMats = {}; // per junction & axis: three bulbs
  const housing = std('#262b3a'), poleS = std('#3c4256');
  const bulbG = new THREE.SphereGeometry(0.12, 10, 8);
  for (let n = 0; n < 16; n++) if (lit(n)) {
    const P = nPos(n);
    for (const axis of ['x', 'z']) {
      const mats = { r: new THREE.MeshBasicMaterial(), y: new THREE.MeshBasicMaterial(), g: new THREE.MeshBasicMaterial() };
      sigMats[n + axis] = mats;
      // pole on the corner, arm reaching over the approach lane, head facing both ways
      const sx = axis === 'x' ? 1 : -1, sz = axis === 'x' ? 1 : -1;
      const g = new THREE.Group(); g.position.set(P.x + sx * 3.75, 0, P.z + sz * 3.75); scene.add(g);
      g.add(cyl(0.07, 0.09, 3.4, poleS, 8, 0, 1.7, 0));
      const arm = axis === 'x' ? box(0.08, 0.08, 2.6, poleS, 0, 3.3, -sz * 1.3) : box(2.6, 0.08, 0.08, poleS, -sx * 1.3, 3.3, 0);
      g.add(arm);
      const hx = axis === 'x' ? 0 : -sx * 2.5, hz = axis === 'x' ? -sz * 2.5 : 0;
      const head = new THREE.Group(); head.position.set(hx, 2.75, hz); if (axis === 'z') head.rotation.y = Math.PI / 2; g.add(head);
      head.add(box(0.3, 0.95, 0.2, housing, 0, 0, 0));
      [['r', 0.3], ['y', 0], ['g', -0.3]].forEach(([k, y]) => { const b1 = new THREE.Mesh(bulbG, mats[k]); b1.position.set(0, y, 0); b1.scale.set(1, 1, 1.05); head.add(b1); });
      g.traverse((o) => { if (o.isMesh && o.material !== mats.r && o.material !== mats.y && o.material !== mats.g) o.castShadow = true; });
    }
  }
  ups.push((t) => {
    for (let n = 0; n < 16; n++) if (lit(n)) for (const axis of ['x', 'z']) {
      const st = sig(n, axis, t)[0], m = sigMats[n + axis];
      for (const k of ['r', 'y', 'g']) m[k].color.copy(lampCol[k]).multiplyScalar(k === st ? 2.4 : 0.12);
    }
  });
  // push-button signals at the mid-block zebras: a small post on each kerb, facing the traffic about to cross it
  const mids = MID_ZEBRAS.map((z) => ({ ...z, st: 'G', t: 0, demand: false, mats: { r: new THREE.MeshBasicMaterial(), y: new THREE.MeshBasicMaterial(), g: new THREE.MeshBasicMaterial() } }));
  const MSTOP = 3.4; // bumper stops this far from a mid-block zebra's centre line (stripes end at 2.6)
  for (const m of mids) for (const s of [-1, 1]) {
    // road along z (walk 'x'): posts at x = m.x ± 2.6, z = m.z ∓ 3.4 — i.e. on the right of each approaching lane
    const g = new THREE.Group(); scene.add(g);
    if (m.walk === 'x') g.position.set(m.x - s * 2.6, 0, m.z - s * MSTOP); else g.position.set(m.x + s * MSTOP, 0, m.z - s * 2.6);
    g.add(cyl(0.06, 0.08, 2.6, poleS, 8, 0, 1.3, 0));
    const head = new THREE.Group(); head.position.set(0, 2.35, 0); if (m.walk === 'z') head.rotation.y = Math.PI / 2; g.add(head);
    head.add(box(0.26, 0.82, 0.18, housing, 0, 0, 0));
    [['r', 0.26], ['y', 0], ['g', -0.26]].forEach(([k, y]) => { const b1 = new THREE.Mesh(bulbG, m.mats[k]); b1.position.set(0, y, 0); b1.scale.set(0.9, 0.9, 1.0); head.add(b1); });
    g.traverse((o) => { if (o.isMesh && !Object.values(m.mats).includes(o.material)) o.castShadow = true; });
  }
  ups.push((t, dt) => {
    for (const m of mids) {
      midStep(m, dt);
      const st = midCar(m);
      for (const k of ['r', 'y', 'g']) m.mats[k].color.copy(lampCol[k]).multiplyScalar(k === st ? 2.4 : 0.12);
    }
  });
  const midOnLane = {}; // car lane a→b (either way) → the mid-block zebra half-way along it
  for (let a = 0; a < 16; a++) for (const b of nbr(a)) { const A = nPos(a), B = nPos(b); const m = mids.find((q) => Math.abs((A.x + B.x) / 2 - q.x) < 0.1 && Math.abs((A.z + B.z) / 2 - q.z) < 0.1); if (m) midOnLane[a * 16 + b] = m; }
  let clockT = 0; ups.push((t) => (clockT = t)); // signal clock for agents' crossing checks
  /** The zebra a person stepping onto road band `b` at (x,z) is using → its pedestrian signal, or null if unsignalled. */
  const zebraAt = (b, x, z) => {
    const along = b.walk === 'x' ? z : x, i = NODES.indexOf(b.R);
    let j = 0; for (let k = 1; k < 4; k++) if (Math.abs(NODES[k] - along) < Math.abs(NODES[j] - along)) j = k;
    if (Math.abs(NODES[j] - along) <= 6) { // a junction zebra: walk with the traffic flowing parallel to us
      const n = b.walk === 'x' ? nIdx(i, j) : nIdx(j, i);
      if (!lit(n)) return null;
      const [st, left] = sig(n, b.walk, clockT);
      return { st, left, walkMax: GREEN };
    }
    const m = mids.find((q) => q.walk === b.walk && (b.walk === 'x' ? q.x === b.R && Math.abs(q.z - z) < 5 : q.z === b.R && Math.abs(q.x - x) < 5));
    if (!m) return null;
    const [st, left] = midPed(m);
    return { st, left, walkMax: MID_T.W, request: () => (m.demand = true) };
  };
  const crossCtx = {
    band: (x, z, walk) => bandOf(x, z, NODES, walk),
    zebra: zebraAt,
    clear: (x, z) => carIntrusion(x, z, PED_R) === 0,
    bodyOk: (x0, z0, x1, z1) => { const p1 = carIntrusion(x1, z1, PED_R, true); return p1 === 0 || p1 <= carIntrusion(x0, z0, PED_R, true) + 1e-6; },
  };
  /** Lab agents: may this creature take a step from (x0,z0) to (x1,z1)? Handles waiting at the kerb for the walk signal. */
  const crossStep = (a, x0, z0, x1, z1, speed, dt) => agentCrossStep(a, x0, z0, x1, z1, speed, dt, crossCtx);

  // ---------- pedestrians: walk the sidewalks, cross only on zebras with a green light ----------
  const OFF = 2.8; // sidewalk lane (road edge 2.1, trees 3.9)
  const corner = (n, cx, cz) => { const P = nPos(n); return new THREE.Vector3(P.x + cx * OFF, 0, P.z + cz * OFF); };
  const cOk = (n, cx, cz) => { const p = corner(n, cx, cz); return Math.abs(p.x) <= 36 && Math.abs(p.z) <= 36; };
  const cId = (n, cx, cz) => n * 4 + (cx > 0 ? 1 : 0) + (cz > 0 ? 2 : 0);
  const cDec = (id) => [(id / 4) | 0, id & 1 ? 1 : -1, id & 2 ? 1 : -1];
  const cPos = []; const cEdges = [];
  for (let n = 0; n < 16; n++) for (const cx of [-1, 1]) for (const cz of [-1, 1]) {
    const id = cId(n, cx, cz); cPos[id] = corner(n, cx, cz); cEdges[id] = [];
    if (!cOk(n, cx, cz)) continue;
    const i = (n / 4) | 0, j = n % 4;
    if (cOk(n, -cx, cz)) cEdges[id].push({ to: cId(n, -cx, cz), cross: 'x', n });   // zebra across the N–S road
    if (cOk(n, cx, -cz)) cEdges[id].push({ to: cId(n, cx, -cz), cross: 'z', n });   // zebra across the E–W road
    const ii = i + cx, jj = j + cz;
    if (ii >= 0 && ii < 4) cEdges[id].push({ to: cId(nIdx(ii, j), -cx, cz) });        // sidewalk along the block
    if (jj >= 0 && jj < 4) cEdges[id].push({ to: cId(nIdx(i, jj), cx, -cz) });
  }
  const starts = cPos.map((_, id) => id).filter((id) => cEdges[id].length);
  const transit = buildTransit(scene, state, reduced); ups.push(...transit.ups);
  const NW = 54, CITY = 20; // most people are out on the City Loop, at the deck, the funpark or the lake; the streets stay calm
  const bodyG = new THREE.CapsuleGeometry(0.17, 0.42, 3, 8); bodyG.translate(0, 0.45, 0);
  const headG = new THREE.SphereGeometry(0.15, 8, 6); headG.translate(0, 0.95, 0);
  const bodies = new THREE.InstancedMesh(bodyG, std('#ffffff'), NW);
  const heads = new THREE.InstancedMesh(headG, std('#ffe0c2'), NW);
  bodies.castShadow = true;
  const shirts = ['#ff6b6b', '#4d8dff', '#ffd23f', '#3fd17a', '#ff9fd0', '#7a6bff', '#ffffff', '#2e3a59', '#ff9a3c'];
  const walkers = [];
  const pickEdge = (w) => { const es = cEdges[w.b]; const fwd = es.filter((e) => e.to !== w.a); const c = fwd.length ? fwd : es; return c[(Math.random() * c.length) | 0]; };
  for (let i = 0; i < NW; i++) {
    const a = starts[(Math.random() * starts.length) | 0];
    const w = { a, b: a, e: null, t: 1, sp: rand(1.0, 1.5), j: rand(-0.25, 0.25), ph: rand(0, 6), pos: new THREE.Vector3(), yaw: 0, city: i < CITY };
    // drop them somewhere along a sidewalk edge
    const side = cEdges[a].filter((e) => !e.cross); if (side.length) { w.e = side[(Math.random() * side.length) | 0]; w.b = w.e.to; w.t = Math.random(); }
    walkers.push(w); obstacles.push({ pos: w.pos, r: 0.3 });
    bodies.setColorAt(i, C(shirts[i % shirts.length]));
  }
  transit.populate(walkers, cPos, CITY);
  bodies.frustumCulled = heads.frustumCulled = false; // they roam far beyond the first frame's bounds
  scene.add(bodies, heads);
  const pp = new THREE.Vector3(), e = new THREE.Euler();
  ups.push((t, dt) => {
    const k = reduced ? 0.35 : 1;
    walkers.forEach((w, i) => {
      if (w.t >= 1 && !w.trip) transit.depart(w, w.b);
      if (w.t >= 1 && w.trip && !(w.waiting && w.cross) && transit.think(w, dt * k) === 'still') { // looking at the view, waiting for a train or riding it
        e.set(0, w.yaw, 0); q.setFromEuler(e); m4.compose(w.pos, q, sc.set(1, 1, 1)); bodies.setMatrixAt(i, m4); heads.setMatrixAt(i, m4); return;
      }
      if (w.trip) { w.waiting = false; if (w.cross && w.t === 0) { const [st, left] = sig(w.cross.n, w.cross.axis, t); w.waiting = st !== 'g' || left < 3; } } // the outer road: only on green
      else if (w.t >= 1) { // at a corner: choose where next, wait for the walk signal before a zebra
        if (!w.next) w.next = pickEdge(w);
        const nx = w.next;
        if (nx.cross) { const [st, left] = sig(nx.n, nx.cross, t); if (st !== 'g' || left < 3) { w.waiting = true; } else w.waiting = false; } else w.waiting = false;
        if (!w.waiting) { w.a = w.b; w.b = nx.to; w.e = nx; w.next = null; w.t = 0; }
      }
      const A = w.trip ? w.A : cPos[w.a], B = w.trip ? w.B : cPos[w.b], j = w.trip ? 0 : w.j, L = Math.max(0.01, A.distanceTo(B));
      const dx = B.x - A.x, dz = B.z - A.z, l = Math.hypot(dx, dz) || 1;
      let held = false;
      if (!w.waiting) {
        const nt = Math.min(1, w.t + (w.sp * ((w.trip ? w.cross : w.e && w.e.cross) ? 1.35 : 1) * dt * k) / L);
        const x1 = A.x + dx * nt + (-dz / l) * j, z1 = A.z + dz * nt + (dx / l) * j;
        // valve: a walker blocked on the road for a few seconds keeps going — the car is already holding back for it
        if (w.hold > VALVE) w.force = true; else if (w.force && carIntrusion(x1, z1, 0.3) === 0) w.force = false;
        if ((w.force && (!inFlank(x1, z1) || inFlank(w.pos.x, w.pos.z))) || canStep(w.pos.x, w.pos.z, x1, z1, 0.3)) { w.t = nt; w.hold = 0; } else { held = true; w.hold = (w.hold || 0) + dt; }
      }
      pp.lerpVectors(A, B, w.t); pp.x += (-dz / l) * j; pp.z += (dx / l) * j;
      pp.y += w.waiting || held ? 0 : Math.abs(Math.sin(t * 8 * w.sp + w.ph)) * 0.05;
      w.pos.copy(pp); if (w.trip && w.t >= 1) w.pos.copy(B);
      if (l > 0.02 && !w.waiting) w.yaw = Math.atan2(dx, dz);
      e.set(0, w.yaw, 0); q.setFromEuler(e);
      m4.compose(pp, q, sc.set(1, 1, 1)); bodies.setMatrixAt(i, m4); heads.setMatrixAt(i, m4);
    });
    bodies.instanceMatrix.needsUpdate = true; heads.instanceMatrix.needsUpdate = true;
  });

  // ---------- traffic: cars, taxis, vans and buses routed over the street grid ----------
  const VEH = [
    { kind: 'car', n: 12 }, { kind: 'taxi', n: 4 }, { kind: 'van', n: 4 }, { kind: 'bus', n: 3 },
  ];
  const carCols = ['#ff6b6b', '#4d8dff', '#ffffff', '#3fd17a', '#c35bff', '#2e3a59', '#ff9a3c'];
  const glass = std('#bfe3ff'), tyre = std('#22252e'), headL = neon('#fff6d0', 2), tailL = neon('#ff3b4a', 2.2);
  const wheels = (g, xs, zs) => { for (const x of xs) for (const z of zs) { const w = cyl(0.2, 0.2, 0.16, tyre, 10, x, 0.2, z); w.rotation.z = Math.PI / 2; g.add(w); } };
  const lights = (g, w, y, front, back) => { g.add(box(w, 0.1, 0.05, headL, 0, y, front), box(w, 0.1, 0.05, tailL, 0, y, back)); };
  const MAKE = {
    car(g, i) { const m = std(carCols[i % carCols.length]);
      g.add(box(1.0, 0.42, 1.9, m, 0, 0.42, 0), box(0.86, 0.36, 1.0, glass, 0, 0.8, -0.1));
      wheels(g, [-0.5, 0.5], [-0.6, 0.6]); lights(g, 0.7, 0.45, 0.96, -0.96); return 1.9; },
    taxi(g) { const m = std('#ffd23f');
      g.add(box(1.0, 0.42, 1.95, m, 0, 0.42, 0), box(0.86, 0.36, 1.0, glass, 0, 0.8, -0.1), box(0.4, 0.14, 0.22, std('#ffffff', { emissive: new THREE.Color('#fff2a0'), emissiveIntensity: 0.6 }), 0, 1.05, -0.1));
      g.add(box(1.02, 0.08, 1.4, std('#222831'), 0, 0.5, 0));
      wheels(g, [-0.5, 0.5], [-0.6, 0.6]); lights(g, 0.7, 0.45, 0.98, -0.98); return 1.95; },
    van(g, i) { const m = std(['#ffffff', '#9fd8ff', '#ffb0a0'][i % 3]);
      g.add(box(1.1, 0.95, 2.4, m, 0, 0.72, 0), box(1.0, 0.36, 0.06, glass, 0, 0.95, 1.2));
      wheels(g, [-0.55, 0.55], [-0.8, 0.8]); lights(g, 0.8, 0.45, 1.21, -1.21); return 2.4; },
    bus(g, i) { const m = std(['#3fd17a', '#4d8dff', '#ff6b6b'][i % 3]);
      g.add(box(1.25, 1.25, 4.2, m, 0, 0.88, 0), box(1.27, 0.34, 3.6, glass, 0, 1.12, -0.15), box(1.1, 0.06, 3.8, std('#ffffff'), 0, 1.53, 0));
      wheels(g, [-0.62, 0.62], [-1.4, 1.4]); lights(g, 0.95, 0.5, 2.11, -2.11); return 4.2; },
  };
  // every vehicle starts on a lane of its own, clear of the junctions, so none spawn inside each other
  const freeLanes = []; for (let a = 0; a < 16; a++) for (const b of nbr(a)) freeLanes.push([a, b]);
  VEH.forEach(({ kind, n }) => { for (let i = 0; i < n; i++) {
    const g = new THREE.Group(); scene.add(g);
    const len = MAKE[kind](g, i);
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    const [a, b0] = freeLanes.splice((Math.random() * freeLanes.length) | 0, 1)[0], nn = nbr(b0).filter((x) => x !== a);
    cars.push({ g, a, b: b0, nb: nn[(Math.random() * nn.length) | 0], t: rand(0.27, 0.6), len, wid: kind === 'bus' ? 1.27 : kind === 'van' ? 1.1 : 1.02, vmax: kind === 'bus' ? rand(3.2, 4) : rand(4.5, 6.5), v: 0 });
  } });
  const ca = new THREE.Vector3(), cb = new THREE.Vector3();
  const STOP = 4.1; // front bumper stops this far from the junction centre (zebra ends at 3.6)
  const NPOS = [...Array(16).keys()].map((n) => nPos(n));
  /** Does a → b → nb turn left (across the oncoming lane)? Cars drive on the right. */
  const isLeft = (a, b, nb) => { const A = NPOS[a], B = NPOS[b], N = NPOS[nb]; return (N.x - B.x) * (B.z - A.z) - (N.z - B.z) * (B.x - A.x) > 0.5; };
  const LANE = 1.05, TURN = 3; // lane centre's offset from the road centre; turns are curves from TURN before to TURN after the junction centre
  /** Pose on the way a → b → nb, `s` metres past the centre of junction b (negative = before it). */
  const pathPose = (a, b, nb, s, out) => {
    const A = NPOS[a], B = NPOS[b], N = NPOS[nb], l1 = Math.hypot(B.x - A.x, B.z - A.z), l2 = Math.hypot(N.x - B.x, N.z - B.z);
    const ix = (B.x - A.x) / l1, iz = (B.z - A.z) / l1, ox = (N.x - B.x) / l2, oz = (N.z - B.z) / l2;
    if (s <= -TURN || s >= TURN || ix * ox + iz * oz > 0.5) { // straight: on the lane itself
      const dx = s < 0 ? ix : ox, dz = s < 0 ? iz : oz;
      out.x = B.x + dx * s - dz * LANE; out.z = B.z + dz * s + dx * LANE; out.yaw = Math.atan2(dx, dz); return out;
    }
    const u = (s + TURN) / (2 * TURN), w = 1 - u; // quadratic curve whose control point is where the two lanes meet
    const p0x = -ix * TURN - iz * LANE, p0z = -iz * TURN + ix * LANE, p2x = ox * TURN - oz * LANE, p2z = oz * TURN + ox * LANE, p1x = -(iz + oz) * LANE, p1z = (ix + ox) * LANE;
    out.x = B.x + w * w * p0x + 2 * w * u * p1x + u * u * p2x; out.z = B.z + w * w * p0z + 2 * w * u * p1z + u * u * p2z;
    out.yaw = Math.atan2(w * (p1x - p0x) + u * (p2x - p1x), w * (p1z - p0z) + u * (p2z - p1z)); return out;
  };
  /** Real metres driven per metre of `s` inside a turn (right turns cut the corner, left turns swing wide); 1 when going straight. */
  const turnScale = (a, b, nb) => {
    if (a == null) return 1;
    const key = a * 256 + b * 16 + nb; if (scales[key]) return scales[key];
    const p = {}, q = {}; let len = 0; pathPose(a, b, nb, -TURN, p);
    for (let i = 1; i <= 24; i++) { pathPose(a, b, nb, -TURN + (i * TURN) / 12, q); len += Math.hypot(q.x - p.x, q.z - p.z); p.x = q.x; p.z = q.z; }
    return (scales[key] = len / (2 * TURN));
  };
  const scales = {};
  /** Metres of road between s0 and s1 on the way a → b → nb (a right turn is shorter than its `s` says). */
  const roadLen = (a, b, nb, s0, s1) => s1 - s0 - Math.max(0, Math.min(s1, TURN) - Math.max(s0, -TURN)) * (1 - Math.min(1, turnScale(a, b, nb)));
  /** Do two vehicle bodies (poses + sizes) touch, keeping `pad` metres of air between them? */
  const bodiesHit = (p, pl, pw, q, ql, qw, pad) => {
    const dx = q.x - p.x, dz = q.z - p.z;
    for (const y of [p.yaw, p.yaw + Math.PI / 2, q.yaw, q.yaw + Math.PI / 2]) {
      const half = (yaw, l, w) => (Math.abs(Math.cos(yaw - y)) * l + Math.abs(Math.sin(yaw - y)) * w) / 2;
      if (Math.abs(dx * Math.sin(y) + dz * Math.cos(y)) > half(p.yaw, pl, pw) + half(q.yaw, ql, qw) + pad) return false;
    }
    return true;
  };
  const CLEAR = 3.9; // a vehicle has left the junction once its rear is this far past the centre
  const clashes = new Map();
  /** Can vehicles c (a → n → nb) and o (oa → n → onb) touch anywhere on their ways through junction n? (computed once per combination) */
  const clash = (n, a, nb, c, oa, onb, o) => {
    if (nb === onb) return true; // both merge into the same lane
    const key = [n, a, nb, c.len, oa, onb, o.len].join();
    if (!clashes.has(key)) {
      const way = (x, y, q) => { const r = []; for (let s = -STOP - q.len / 2; s <= CLEAR + q.len / 2; s += 0.3) r.push(pathPose(x, n, y, s, {})); return r; };
      const W1 = way(a, nb, c), W2 = way(oa, onb, o);
      clashes.set(key, W1.some((p) => W2.some((q) => bodiesHit(p, c.len, c.wid, q, o.len, o.wid, 0.2))));
    }
    return clashes.get(key);
  };
  /** Is junction c.b free for c? Every vehicle holds its way through from the moment it commits until its rear is out; crossing ways never overlap in time. */
  const junctionFree = (c) => cars.every((o) => {
    if (o === c) return true;
    if (o.b === c.b && o.go === c.b) return o.a === c.a || !clash(c.b, c.a, c.nb, c, o.a, o.nb, o);
    if (o.a === c.b && o.prev != null && o.t * 24 - o.len / 2 < CLEAR) return o.prev === c.a || !clash(c.b, c.a, c.nb, c, o.prev, o.b, o);
    return true;
  }); // (vehicles from our own approach are simply followed)
  const pose = { x: 0, z: 0, yaw: 0 };
  /** Where vehicle c will be `d` metres further on. */
  const poseAt = (c, d, pose) => { const s = c.t * 24 + d; return s < 12 && c.prev != null ? pathPose(c.prev, c.a, c.b, s, pose) : pathPose(c.a, c.b, c.nb, s - 24, pose); };
  const turningNow = (c) => { const s = c.t * 24; return s < TURN ? c.prev != null && turnScale(c.prev, c.a, c.b) !== 1 : s > 24 - TURN - 2 && turnScale(c.a, c.b, c.nb) !== 1; };
  const place = (c) => { poseAt(c, 0, pose); c.g.position.set(pose.x, 0, pose.z); c.g.rotation.y = pose.yaw; };
  cars.forEach(place);
  ups.push((t, dt) => {
    const k = reduced ? 0.3 : 1;
    const lanes = {};
    cars.forEach((c) => (lanes[c.a * 16 + c.b] ||= []).push(c));
    cars.forEach((c) => {
      ca.copy(nPos(c.a)); cb.copy(nPos(c.b)); const L = ca.distanceTo(cb);
      const dx = cb.x - ca.x, dz = cb.z - ca.z, l = Math.hypot(dx, dz), fx = dx / l, fz = dz / l;
      let v = c.vmax;
      // 1) keep a gap behind whoever is ahead on the same lane
      for (const o of lanes[c.a * 16 + c.b]) if (o !== c && o.t > c.t) { const gap = Math.min(roadLen(o.a, o.b, o.nb, (c.t - 1) * L, (o.t - 1) * L), roadLen(o.prev, o.a, o.b, c.t * L, o.t * L)) - (o.len + c.len) / 2; v = Math.min(v, Math.max(0, (gap - 1.2) * 1.5)); }
      for (const o of lanes[c.b * 16 + c.nb] || []) { const gap = roadLen(c.a, c.b, c.nb, (c.t - 1) * L, o.t * 24) - (o.len + c.len) / 2; v = Math.min(v, Math.max(0, (gap - 1.2) * 1.5)); } // queue into the next block too
      for (const o of cars) if (o.a === c.b && o.prev === c.a && o.b !== c.nb && o.t * 24 - o.len / 2 < CLEAR) { const gap = roadLen(c.a, c.b, o.b, (c.t - 1) * L, o.t * 24) - (o.len + c.len) / 2; v = Math.min(v, Math.max(0, (gap - 1.2) * 1.5)); } // the one ahead is turning off another way: wait until its tail is out
      // 2) traffic light at the junction ahead. A car is "committed" (c.go === c.b) once it may enter: on green with room
      //    on the far side, or on amber when it is too close/fast to stop — and only if nobody whose way crosses ours holds
      //    the junction (see junctionFree). Committed cars always clear the junction; everyone else stops at the line, so nobody ends up parked on a zebra or in the box.
      const front = (1 - c.t) * L - c.len / 2, axis = fx !== 0 ? 'x' : 'z';
      const st = lit(c.b) ? sig(c.b, axis, t)[0] : 'g';
      if (front < STOP + 6) {
        let exitGap = 99; for (const o of lanes[c.b * 16 + c.nb] || []) exitGap = Math.min(exitGap, o.t * 24 - o.len / 2);
        for (const o of cars) if (o !== c && o.b === c.b && o.go === c.b && o.nb === c.nb && (1 - o.t) * 24 < (1 - c.t) * L) exitGap -= o.len + 1.5; // space already promised to cars entering ahead of us
        // left turn across the oncoming lane: wait for a gap in oncoming traffic (permissive left)
        const B = NPOS[c.b], N2 = NPOS[c.nb], ox = B.x + (B.x - ca.x), oz = B.z + (B.z - ca.z);
        const left = isLeft(c.a, c.b, c.nb);
        let oncoming = false;
        if (left) { const on = NPOS.findIndex((P) => Math.abs(P.x - ox) < 0.1 && Math.abs(P.z - oz) < 0.1);
          if (on >= 0) for (const o of lanes[on * 16 + c.b] || []) { const of = (1 - o.t) * 24 - o.len / 2; if (of < 9 + o.v * 1.5 && (o.v > 0.4 || o.go === c.b)) oncoming = true; } }
        const exitOk = exitGap > 4.1 + c.len + 1.5, past = front < STOP - 0.3;
        if (c.go !== c.b) { if (((st === 'g' && exitOk && !oncoming) || (st === 'y' && exitOk && cantStop(c.v, front - STOP)) || past) && junctionFree(c)) c.go = c.b; }
        // still before the line and it stopped being wise to enter (light, oncoming car, no room on the far side) → stop, if that is still comfortable
        else if (!past && !cantStop(c.v, front - STOP) && (st !== 'g' || !exitOk || oncoming)) c.go = -1;
      }
      if (c.go !== c.b) v = front < STOP - 0.3 ? 0 : carSignalCap(v, 'r', front, STOP);
      const key = c.a * 16 + c.b, mz = midOnLane[key]; // push-button zebra half-way along this block
      if (mz) {
        const fm = L / 2 - c.t * L - c.len / 2, ms = midCar(mz);
        if (c.goM === key && ms !== 'g' && fm > MSTOP - 0.3 && c.v < 0.5) c.goM = -1;
        if (c.goM !== key && ((ms === 'g' && fm < MSTOP + 6) || (ms === 'y' && fm > MSTOP - 0.3 && cantStop(c.v, fm - MSTOP)) || fm < MSTOP - 0.3)) c.goM = key;
        if (c.goM !== key) v = carSignalCap(v, 'r', fm, MSTOP);
      }
      let yieldStop = false;
      // 3) never drive into a pedestrian or an agent — slide the body along the way it is really going to take, turns included
      const P = c.g.position;
      for (const ob of obstacles) {
        if (ob.on && !ob.on()) continue; // e.g. an agent waiting on the kerb is not in the road
        const o = ob.pos, rx = o.x - P.x, rz = o.z - P.z;
        if (rx * rx + rz * rz > 100) continue;
        for (let d = 0; d <= 5.2; d += 0.4) {
          poseAt(c, d, pose);
          const qx = o.x - pose.x, qz = o.z - pose.z, sn = Math.sin(pose.yaw), cs = Math.cos(pose.yaw), ahead = qx * sn + qz * cs;
          if (Math.abs(ahead) > c.len / 2 + ob.r + 0.1 || Math.abs(qx * cs - qz * sn) > c.wid / 2 + ob.r + 0.35) continue;
          if (d === 0 && ahead < c.len / 2 - 0.1) break; // right beside us, not in our way: it waits for us to pass
          v = Math.min(v, d < 1 ? 0 : (d - 0.6) * 1.6); yieldStop = true; break;
        }
      }
      if (yieldStop && v < c.v) c.v = v; else c.v += (v - c.v) * Math.min(1, dt * (v < c.v ? 6 : 2)); // brake hard for people
      const turning = c.t * L < TURN ? turnScale(c.prev, c.a, c.b) : (1 - c.t) * L < TURN ? turnScale(c.a, c.b, c.nb) : 1;
      c.t += (c.v * dt * k) / (L * turning);
      if (c.t >= 1) { const from = lanes[c.a * 16 + c.b]; from.splice(from.indexOf(c), 1); c.prev = c.a; c.a = c.b; c.b = c.nb; const ns = nbr(c.b).filter((n) => n !== c.a); c.nb = ns[(Math.random() * ns.length) | 0]; c.t = 0; c.go = -1; c.goM = -1; (lanes[c.a * 16 + c.b] ||= []).push(c); }
      place(c);
    });
  });

  // ---------- day / night ----------
  const fog = new THREE.Fog(0xffffff, 260, 900); scene.fog = fog;
  const tmp = new THREE.Color(), tmp2 = new THREE.Color();
  const mix3 = (key, s, out) => { out.copy(PAL.night[key]).lerp(PAL.day[key], s.day); return out.lerp(PAL.dusk[key], s.dusk * 0.5); };
  let acc = 1e9;
  const apply = () => {
    const s = timeOfDay(hourOverride); Object.assign(state, s);
    mix3('top', s, skyMat.uniforms.uTop.value); mix3('hor', s, skyMat.uniforms.uHor.value); skyMat.uniforms.uNight.value = s.night;
    mix3('fog', s, fog.color);
    mix3('hemiS', s, hemi.color); mix3('hemiG', s, hemi.groundColor); hemi.intensity = lerp(0.55, 1.25, s.day);
    // sun arcs from east (+x) to west (-x); at night a cool moon light from above
    const ang = ((s.h - 6) / 12) * Math.PI;
    const el = Math.max(0.25, Math.sin(ang));
    sun.position.set(Math.cos(ang) * 80, el * 90 + 10, 45);
    sun.color.copy(PAL.day.sun).lerp(PAL.dusk.sun, s.dusk).lerp(PAL.night.sun, s.night);
    sun.intensity = lerp(0.35, 2.4, s.day);
    skyMat.uniforms.uSun.value.copy(sun.position).normalize(); skyMat.uniforms.uSunC.value.copy(sun.color);
    fuji.update(s, fog.color, sun.position);
    cityMats.forEach((m) => (m.emissiveIntensity = s.night * 0.9));
    poolMat.opacity = s.night * 0.55;
    setDayNeon(lerp(0.55, 1, s.night));
    farMat.color.set('#9bb59a').lerp(tmp2.set('#3a4a5a'), s.night * 0.4);
  };
  ups.push((t, dt) => { acc += dt; if (acc > 5) { acc = 0; apply(); } });
  apply();

  ups.push(...buildParks(scene, trees, state, reduced).ups);
  ups.push(...buildFunpark(scene, state, reduced).ups);
  return { ups, state, sun, obstacles, cars, walkers, transit, canStep, crossStep };
}
