import * as THREE from 'three';
import { std, neon, textSign, rand } from './util.js';
import { makeBag } from './funpark.js';
import { DECK } from './fuji.js';

/**
 * City Loop: an elevated monorail ringing the campus, between the outer road and the greenbelt path.
 * Four stations, two trains. Pedestrians use it for real: they leave the city through the gate next to a station, climb to
 * the platform, ride to another station, visit the Fuji viewing deck, the funpark or the lake, and come home again
 * (some hike along the greenbelt path instead). world.js moves the walkers; this file decides where they go.
 */

// ---------- line ----------
const A0 = 48, FLOOR = 4.9, PLAT = { in: 1.25, out: 4.05, half: 7.5, stair: 6.8, mid: 2.65 };
const CARS = 3, PITCH = 4.7, CAR_LEN = 4.4, DOOR_T = 6, CAP = 24;
const ringR = (a) => A0 / Math.pow(Math.pow(Math.sin(a), 4) + Math.pow(Math.cos(a), 4), 0.25);
const N = 1440, SX = new Float64Array(N + 1), SZ = new Float64Array(N + 1), SL = new Float64Array(N + 1);
for (let i = 0; i <= N; i++) {
  const a = (i / N) * Math.PI * 2, r = ringR(a); SX[i] = Math.sin(a) * r; SZ[i] = Math.cos(a) * r;
  SL[i] = i ? SL[i - 1] + Math.hypot(SX[i] - SX[i - 1], SZ[i] - SZ[i - 1]) : 0;
}
const LEN = SL[N];
/** Point and heading `s` metres along the loop. */
function railAt(s, out = {}) {
  s = ((s % LEN) + LEN) % LEN;
  let lo = 0, hi = N; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (SL[m] <= s) lo = m; else hi = m; }
  const f = (s - SL[lo]) / (SL[hi] - SL[lo]);
  out.x = SX[lo] + (SX[hi] - SX[lo]) * f; out.z = SZ[lo] + (SZ[hi] - SZ[lo]) * f; out.yaw = Math.atan2(SX[hi] - SX[lo], SZ[hi] - SZ[lo]);
  return out;
}

// ---------- stations (in running order) ----------
// gate = the junction (grid i, j) whose outer side opens towards the station; stairs come down at the running-direction end
const STATIONS = [
  { name: '城南站 · City South', color: '#ffd23f', x: -3, z: A0, gate: [2, 3], side: [0, 1] },
  { name: '遊樂園站 · Funpark', color: '#ff8fb8', x: A0, z: -3, gate: [3, 1], side: [1, 0] },
  { name: '展望台站 · Fuji View', color: '#9fb8ff', x: -2, z: -A0, gate: [1, 0], side: [0, -1] },
  { name: '湖畔站 · Lakeside', color: '#5fd6c0', x: -A0, z: -2, gate: [0, 2], side: [-1, 0] },
].map((S) => {
  let best = 0, bd = 1e9; for (let i = 0; i < N; i++) { const d = Math.hypot(SX[i] - S.x, SZ[i] - S.z); if (d < bd) { bd = d; best = i; } }
  const s = SL[best], P = railAt(s), tx = Math.sin(P.yaw), tz = Math.cos(P.yaw);
  /** station frame: `lat` metres outward from the beam, `al` metres along the running direction */
  const at = (lat, al, y = FLOOR) => new THREE.Vector3(P.x - tz * lat + tx * al, y, P.z + tx * lat + tz * al);
  return { ...S, s, P, at, foot: at(PLAT.mid, PLAT.half + PLAT.stair + 0.5, 0), top: at(PLAT.mid, PLAT.half - 0.4) };
});

// ---------- places to visit ----------
const V = (x, z, y = 0) => new THREE.Vector3(x, y, z);
const deckAt = (lx, lz, y) => { const c = Math.cos(DECK.yaw), s = Math.sin(DECK.yaw); return V(DECK.x + lx * c + lz * s, DECK.z - lx * s + lz * c, y); };
const look = (p, x, z) => Math.atan2(x - p.x, z - p.z);
const spot = (i, x, z, tx, tz) => { const p = V(x, z); return { i, p, yaw: look(p, tx, tz), busy: false }; };
const DECK_Y = 4.15;
const PLACES = [
  { st: 1, w: 0.45, sec: [10, 24], spine: [V(56.2, -10.2), V(61, -13.8), V(62.8, -16.8), V(67.5, -22.5), V(73, -28), V(73, -38), V(70, -41.5)], spots: [ // funpark
    spot(1, 62.2, -11.2, 63.5, -8.5), spot(1, 63.2, -11.6, 63.5, -8.5), spot(2, 64.1, -16.4, 65, -14), spot(2, 60.8, -18.2, 60.2, -25),
    spot(3, 68.6, -20.6, 70.5, -19), spot(3, 68.2, -19.2, 70.5, -19), spot(3, 65.9, -23.6, 60.2, -25), spot(3, 67.0, -25.2, 60.2, -25),
    spot(4, 72.0, -30.2, 67, -33), spot(5, 72.2, -34.8, 67, -33), spot(5, 71.8, -36.4, 67, -33),
    spot(6, 69.2, -40.6, 63, -44), spot(6, 69.6, -43.2, 63, -44), spot(6, 70.4, -45.0, 71, -47), spot(6, 71.4, -44.6, 71, -47)] },
  { st: 2, w: 0.35, sec: [14, 30], spine: [deckAt(1.6, -9.3, 0), deckAt(1.6, -2.5, DECK_Y), deckAt(1.2, -0.6, DECK_Y)], // Fuji viewing deck
    spots: [-2.9, -2.3, -1.6, -0.8, 0, 0.8, 1.6, 2.3, 2.9].map((lx) => ({ i: 2, p: deckAt(lx, Math.abs(Math.abs(lx) - 1.6) < 0.1 ? 1.45 : 2.1, DECK_Y), yaw: DECK.yaw, busy: false })) },
  { st: 3, w: 0.2, sec: [10, 22], spine: [V(-57, 7)], // lake shore
    spots: [-1.5, 0.6, 2.4, 4.4, 6.2, 8.1, 10.2].map((z) => spot(0, -60.2 + Math.abs(z - 5) * 0.1, z, -68, 6)) },
];
// mirrors parks.js: the greenbelt footpath
const pathR = (a) => 54 / Math.pow(Math.pow(Math.abs(Math.sin(a)), 4) + Math.pow(Math.abs(Math.cos(a)), 4), 0.25) + Math.sin(a * 6) * 1.4 + Math.cos(a * 10) * 0.6;

// trampled footpaths people take off the main path: station stairs ↔ gate and ↔ attraction
const gateOut = (S, s) => { const g = [-36, -12, 12, 36], x = g[S.gate[0]], z = g[S.gate[1]]; return S.side[0] ? V(x + S.side[0] * 2.8, z + s * 2.8) : V(x + s * 2.8, z + S.side[1] * 2.8); };
const TRAILS = [];
for (const S of STATIONS) for (const s of [-1, 1]) TRAILS.push([gateOut(S, s), S.foot]);
for (const p of PLACES) { const S = STATIONS[p.st]; TRAILS.push([S.foot, p.spine[0]]); }
const DRAWN = TRAILS.length; // the fan of paths along the lake shore is only kept clear, not drawn
for (const q of PLACES[2].spots) TRAILS.push([PLACES[2].spine[0], q.p]);

/** True if (x, z) is under the line, at a station or on one of its footpaths — parks.js keeps trees and bushes off it. */
export function onTransit(x, z, m = 0) {
  if (Math.abs(Math.hypot(x, z) - ringR(Math.atan2(x, z))) < 2.4 + m) return true;
  for (const S of STATIONS) {
    const dx = x - S.P.x, dz = z - S.P.z, tx = Math.sin(S.P.yaw), tz = Math.cos(S.P.yaw), al = dx * tx + dz * tz, lat = -dx * tz + dz * tx;
    if (lat > -2 - m && lat < PLAT.out + 0.8 + m && al > -PLAT.half - 1 - m && al < PLAT.half + PLAT.stair + 1 + m) return true;
  }
  return TRAILS.some(([a, b]) => { const dx = b.x - a.x, dz = b.z - a.z, u = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(x - a.x - dx * u, z - a.z - dz * u) < 0.8 + m; });
}

export function buildTransit(scene, state, reduced) {
  PLACES.forEach((q) => q.spots.forEach((o) => { o.busy = false; }));
  const ups = [], vc = std('#ffffff', { vertexColors: true });

  // ---------- beam, pillars, stations: one merged mesh ----------
  const bag = makeBag(), p = {};
  const beam = []; { // box-section rail swept around the loop
    const n = 360, sec = [[-0.42, 4.55], [0.42, 4.55], [0.42, 3.85], [-0.42, 3.85]], at = (i, [l, y]) => { railAt((i / n) * LEN, p); return [p.x - Math.cos(p.yaw) * l, y, p.z + Math.sin(p.yaw) * l]; };
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) { const a = at(i, sec[k]), b = at(i, sec[(k + 1) % 4]), c = at(i + 1, sec[(k + 1) % 4]), d = at(i + 1, sec[k]); beam.push(...a, ...b, ...c, ...a, ...c, ...d); }
  }
  const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(beam, 3)); bg.computeVertexNormals();
  const rail = new THREE.Mesh(bg, std('#e9ecf5', { side: THREE.DoubleSide })); rail.castShadow = rail.receiveShadow = true; scene.add(rail);
  const np = Math.round(LEN / 11);
  for (let i = 0; i < np; i++) {
    railAt((i / np) * LEN, p); bag.at(p.x, p.z, p.yaw);
    bag.add(new THREE.CylinderGeometry(0.28, 0.36, 3.6, 10), '#c6ccdc', 0, 1.8, 0).add(new THREE.BoxGeometry(1.5, 0.35, 0.7), '#c6ccdc', 0, 3.7, 0);
  }
  const strip = neon('#fff0c8', 1.6);
  for (const S of STATIONS) {
    // frame at the station: +z = running direction, so outward is local −x
    bag.at(S.P.x, S.P.z, S.P.yaw);
    const X = -(PLAT.in + PLAT.out) / 2, W = PLAT.out - PLAT.in, H = PLAT.half;
    bag.add(new THREE.BoxGeometry(W, 0.3, H * 2), '#dfe3ef', X, FLOOR - 0.15, 0);
    bag.add(new THREE.BoxGeometry(0.16, 0.02, H * 2), '#ffd23f', -PLAT.in - 0.3, FLOOR + 0.01, 0);       // safety line
    for (const z of [-5.6, 0, 5.6]) {
      bag.add(new THREE.BoxGeometry(0.4, FLOOR - 0.3, 0.4), '#b4bbcd', X, (FLOOR - 0.3) / 2, z);             // legs
      bag.add(new THREE.BoxGeometry(0.14, 2.7, 0.14), '#5a6380', -PLAT.out + 0.2, FLOOR + 1.35, z);          // canopy posts
    }
    bag.add(new THREE.BoxGeometry(W + 0.3, 0.16, 12.6), S.color, X, FLOOR + 2.75, -0.4, 0, 0, -0.06);      // canopy
    bag.add(new THREE.BoxGeometry(0.08, 0.1, H * 2), '#5a6380', -PLAT.out + 0.08, FLOOR + 0.95, 0).add(new THREE.BoxGeometry(0.06, 0.7, H * 2), '#cfe6f5', -PLAT.out + 0.08, FLOOR + 0.5, 0); // parapet
    bag.add(new THREE.BoxGeometry(W, 0.9, 0.08), '#cfe6f5', X, FLOOR + 0.45, -H + 0.05);
    for (const z of [-2.4, 2.4]) bag.add(new THREE.BoxGeometry(0.5, 0.1, 1.5), '#b07a4a', -PLAT.out + 0.5, FLOOR + 0.45, z).add(new THREE.BoxGeometry(0.4, 0.4, 0.1), '#5a6380', -PLAT.out + 0.5, FLOOR + 0.2, z); // benches
    const steps = 14; for (let i = 0; i < steps; i++) bag.add(new THREE.BoxGeometry(1.7, 0.16, PLAT.stair / steps + 0.06), '#dfe3ef', -PLAT.mid, FLOOR * (1 - (i + 1) / (steps + 0.5)), H + (i + 0.5) * (PLAT.stair / steps));
    for (const s of [-0.9, 0.9]) { bag.rod(-PLAT.mid + s, FLOOR + 0.9, H, -PLAT.mid + s, 0.9, H + PLAT.stair, 0.05, '#5a6380'); bag.rod(-PLAT.mid + s, 0, H + PLAT.stair, -PLAT.mid + s, 0.9, H + PLAT.stair, 0.05, '#5a6380'); bag.rod(-PLAT.mid + s, FLOOR - 0.1, H, -PLAT.mid + s, 0, H + PLAT.stair, 0.08, '#b4bbcd'); }
    const light = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 12), strip), lp = S.at(-X, -0.4, FLOOR + 2.6); light.position.copy(lp); light.rotation.y = S.P.yaw; scene.add(light);
    const sign = textSign(S.name, S.color, 6.4, 0.95, { light: true, scale: 0.5, bright: 0.8 }), sp = S.at(-X, -0.4, FLOOR + 3.5); sign.mesh.position.copy(sp); sign.mesh.rotation.y = S.P.yaw + Math.PI / 2; scene.add(sign.mesh);
  }
  const fixed = bag.mesh(vc); fixed.castShadow = fixed.receiveShadow = true; scene.add(fixed);
  // trodden trails linking gates, stairs and attractions
  { const pos = [], w = 0.55; for (const [a, b] of TRAILS.slice(0, DRAWN)) { const l = Math.hypot(b.x - a.x, b.z - a.z) || 1, nx = (-(b.z - a.z) / l) * w, nz = ((b.x - a.x) / l) * w;
      pos.push(a.x + nx, 0, a.z + nz, b.x + nx, 0, b.z + nz, b.x - nx, 0, b.z - nz, a.x + nx, 0, a.z + nz, b.x - nx, 0, b.z - nz, a.x - nx, 0, a.z - nz); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const m = new THREE.Mesh(g, std('#e8dcc0', { side: THREE.DoubleSide })); m.position.y = 0.02; m.receiveShadow = true; scene.add(m); }

  // ---------- trains ----------
  const glass = new THREE.MeshBasicMaterial({ color: '#bfe6ff', transparent: true, opacity: 0.16, depthWrite: false });
  const headM = neon('#fff6d0', 2), tailM = neon('#ff3b4a', 2.2);
  const carGeo = (col, nose) => { const b = makeBag(); b.at();
    b.add(new THREE.BoxGeometry(2.0, 0.95, CAR_LEN), '#ffffff', 0, -0.1 + 0.2, 0).add(new THREE.BoxGeometry(2.04, 0.22, CAR_LEN), col, 0, 0.3, 0);
    b.add(new THREE.BoxGeometry(1.5, 0.5, CAR_LEN - 0.6), '#4a5068', 0, -0.55, 0);
    b.add(new THREE.BoxGeometry(2.0, 0.2, CAR_LEN), '#ffffff', 0, 1.6, 0).add(new THREE.BoxGeometry(1.3, 0.14, CAR_LEN - 1), col, 0, 1.76, 0);
    for (const x of [-0.95, 0.95]) for (const z of [-CAR_LEN / 2 + 0.06, -0.7, 0.7, CAR_LEN / 2 - 0.06]) b.add(new THREE.BoxGeometry(0.09, 1.0, 0.12), '#ffffff', x, 1.05, z);
    if (nose) b.add(new THREE.BoxGeometry(1.7, 0.75, 0.5), col, 0, 0.12, nose * (CAR_LEN / 2 + 0.2));
    return b.geometry(); };
  const boxM = (w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); return o; };
  const trains = ['#ff6b8a', '#4d8dff'].map((col, k) => {
    const cars = Array.from({ length: CARS }, (_, i) => { const g = new THREE.Group(); scene.add(g);
      const body = new THREE.Mesh(carGeo(col, i === 0 ? 1 : i === CARS - 1 ? -1 : 0), vc); body.castShadow = true; g.add(body, boxM(1.88, 0.95, CAR_LEN - 0.1, glass, 0, 1.05, 0));
      if (i === 0) g.add(boxM(1.2, 0.12, 0.05, headM, 0, 0.2, CAR_LEN / 2 + 0.46)); if (i === CARS - 1) g.add(boxM(1.2, 0.12, 0.05, tailM, 0, 0.2, -CAR_LEN / 2 - 0.46));
      return g; });
    const at = k * 2; return { cars, s: STATIONS[at].s, v: 0, st: at, open: true, dwell: 0, load: 0, boarding: 0 };
  });
  const placeTrain = (T) => T.cars.forEach((g, i) => { railAt(T.s + (1 - i) * PITCH, p); g.position.set(p.x, FLOOR, p.z); g.rotation.y = p.yaw; });
  trains.forEach(placeTrain);
  const VMAX = 11, ACC = 2.2;
  ups.push((t, dt0) => {
    const dt = dt0 * (reduced ? 0.35 : 1);
    for (const T of trains) {
      if (T.open) { // doors open: leave when everybody is in and the next station is not taken by the other train
        T.dwell += dt; const nx = (T.st + 1) % STATIONS.length;
        if (T.dwell > DOOR_T && T.boarding === 0 && trains.every((o) => o === T || o.st !== nx)) { T.open = false; T.st = nx; }
      } else {
        const left = (((STATIONS[T.st].s - T.s) % LEN) + LEN) % LEN;
        T.v = Math.min(VMAX, T.v + ACC * dt, Math.sqrt(2 * ACC * left) + 0.05);
        if (left <= T.v * dt + 0.01) { T.s = STATIONS[T.st].s; T.v = 0; T.open = true; T.dwell = 0; } else T.s += T.v * dt;
      }
      placeTrain(T);
    }
    glass.color.set('#bfe6ff').lerp(_warm, state.night); glass.opacity = 0.16 + 0.2 * state.night;
  });

  // ---------- passengers ----------
  // A travelling walker carries w.trip: a list of steps, done one after another:
  //   { go: Vector3, cross?: { n, axis } }  walk there (crossing the outer road only on green)
  //   { idle: seconds, yaw }  ·  { train: station }  wait, board, ride, get off  ·  { run: fn }  ·  { home: corner id }
  const stats = { rides: 0, visits: [0, 0, 0] };
  const near = (q, d = 0.35) => new THREE.Vector3(q.x + rand(-d, d), q.y, q.z + rand(-d, d));
  const go = (q, d) => ({ go: d === 0 ? q.clone() : near(q, d) });
  const up = (S) => [go(S.foot), go(S.at(PLAT.mid, PLAT.half, FLOOR), 0.2), go(S.top, 0.2)];
  const down = (S) => up(S).reverse();
  const gateId = (S, s) => { const [i, j] = S.gate, [cx, cz] = S.side[0] ? [-S.side[0], s] : [s, -S.side[1]]; return (i * 4 + j) * 4 + (cx > 0 ? 1 : 0) + (cz > 0 ? 2 : 0); };
  const gates = {}; // city corner id → { st, s }
  STATIONS.forEach((S, st) => { for (const s of [-1, 1]) gates[gateId(S, s)] = { st, s }; });
  const axisOf = (S) => ({ n: S.gate[0] * 4 + S.gate[1], axis: S.side[0] ? 'x' : 'z' });
  let cornerPos = null, cityLoad = 0, cityTarget = 0;

  const pickPlace = () => { const free = PLACES.filter((q) => q.spots.some((o) => !o.busy)); let r = Math.random() * free.reduce((n, q) => n + q.w, 0); return free.find((q) => (r -= q.w) <= 0) || free[0] || null; };
  const takeSpot = (q) => { const f = q.spots.filter((o) => !o.busy), o = f[(Math.random() * f.length) | 0]; if (o) o.busy = true; return o; };
  const stay = (q, o, first) => [{ idle: rand(...q.sec) * (first ? Math.random() : 1), yaw: o.yaw }];
  /** Look around a place (one or two spots), then decide what next. `o` is already reserved. */
  const visit = (w, q, o) => {
    stats.visits[PLACES.indexOf(q)]++;
    const way = []; for (let i = 0; i <= o.i; i++) way.push(go(q.spine[i], 0.3));
    return [...way, go(o.p, 0), ...stay(q, o), { run: () => leave(w, q, o) }];
  };
  const leave = (w, q, o) => {
    o.busy = false;
    const o2 = Math.random() < 0.45 ? takeSpot(q) : null;
    if (o2) { const way = [], d = Math.sign(o2.i - o.i); for (let i = o.i; ; i += d) { way.push(go(q.spine[i], 0.3)); if (i === o2.i) break; } return [...way, go(o2.p, 0), ...stay(q, o2), { run: () => leave(w, q, o2) }]; }
    const way = []; for (let i = o.i; i >= 0; i--) way.push(go(q.spine[i], 0.3));
    return [...way, { run: () => onward(w, q.st, null) }];
  };
  /** Standing outside the city near station `st`: go home, or on to another place by train or on foot. */
  const onward = (w, st) => {
    if (!w.city && (cityLoad < cityTarget || (cityLoad < cityTarget + 5 && Math.random() < 0.5))) {
      w.city = true; cityLoad++;
      const to = (Math.random() * STATIONS.length) | 0, S = STATIONS[to], s = Math.random() < 0.5 ? -1 : 1, id = gateId(S, s);
      return [...(to === st ? [go(S.foot)] : ride(st, to)), go(gateOut(S, s), 0.15), { go: cornerPos[id].clone(), cross: axisOf(S) }, { home: id }];
    }
    const q = pickPlace();
    if (!q) return hike(w, st, (st + 1) % STATIONS.length);
    if (q.st !== st && Math.random() < 0.25) return hike(w, st, q.st);
    const o = takeSpot(q); return [...(q.st === st ? [] : ride(st, q.st)), ...visit(w, q, o)];
  };
  const ride = (from, to) => [...up(STATIONS[from]), { train: from, to }, ...down(STATIONS[to])];
  const hike = (w, from, to) => { // along the greenbelt path, the short way round
    const ang = (S) => Math.atan2(S.foot.x, S.foot.z), a0 = ang(STATIONS[from]); let d = (ang(STATIONS[to]) - a0) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
    const n = Math.max(2, Math.ceil(Math.abs(d) / 0.07)), side = rand(-0.8, 0.8), way = [];
    for (let i = 0; i <= n; i++) { const a = a0 + (d * i) / n, r = pathR(a) + side; way.push({ go: V(Math.sin(a) * r, Math.cos(a) * r) }); }
    return [...way, { run: () => { const q = PLACES.find((k) => k.st === to), o = q && takeSpot(q); return o ? visit(w, q, o) : onward(w, to); } }];
  };

  const begin = (w, trip) => { w.trip = trip; w.A = w.pos.clone(); w.B = w.pos.clone(); w.t = 1; w.cross = null; w.stage = null; w.waiting = false; };
  /** A city walker standing at corner `id`: when the streets are fuller than planned, head out through a gate here. */
  const depart = (w, id) => {
    const g = gates[id]; if (!g || cityLoad <= cityTarget) return false;
    const q = pickPlace(); if (!q) return false;
    const S = STATIONS[g.st], o = takeSpot(q); w.city = false; cityLoad--;
    begin(w, [{ go: gateOut(S, g.s), cross: axisOf(S) }, ...(q.st === g.st ? [go(S.foot)] : ride(g.st, q.st)), ...visit(w, q, o)]);
    return true;
  };
  /** Set up the population: walkers with w.city stay in the streets, the others start at the attractions or on the path. */
  const populate = (walkers, cPos, target) => {
    cornerPos = cPos; cityTarget = target; cityLoad = walkers.filter((w) => w.city).length;
    for (const w of walkers) if (!w.city) {
      const q = Math.random() < 0.75 ? pickPlace() : null, o = q && takeSpot(q);
      if (o) { w.pos.copy(o.p); w.yaw = o.yaw; begin(w, [...stay(q, o, true), { run: () => leave(w, q, o) }]); }
      else { const a = rand(0, Math.PI * 2), r = pathR(a); const st = (Math.random() * 4) | 0; const way = hike(w, st, (st + 1) % 4), i = (Math.random() * (way.length - 2)) | 0; w.pos.copy(way[i].go || V(Math.sin(a) * r, Math.cos(a) * r)); begin(w, way.slice(i + 1)); }
    }
  };
  const seatPos = (w, out) => { const g = w.train.cars[w.door], sn = Math.sin(g.rotation.y), cs = Math.cos(g.rotation.y); return out.set(g.position.x + w.sx * cs + w.sz * sn, FLOOR + 0.02, g.position.z - w.sx * sn + w.sz * cs); };
  /**
   * Called every frame for a travelling walker that is not between two points (w.t >= 1), or is riding.
   * Returns 'walk' (move w.A → w.B), 'still' (w.pos / w.yaw are final for this frame) or 'city' (back on corner w.b).
   */
  const think = (w, dt) => {
    for (let guard = 0; guard < 8; guard++) {
      const c = w.trip[0];
      if (!c) { w.trip.push({ run: () => onward(w, 0) }); continue; }
      if (c.go) { w.trip.shift(); w.A.copy(w.pos); w.B.copy(c.go); w.cross = c.cross || null; w.t = 0; return 'walk'; }
      if (c.idle != null) { w.yaw += Math.atan2(Math.sin(c.yaw - w.yaw), Math.cos(c.yaw - w.yaw)) * Math.min(1, dt * 6); if ((c.idle -= dt) > 0) return 'still'; w.trip.shift(); continue; }
      if (c.run) { w.trip.shift(); w.trip = [...c.run(), ...w.trip]; continue; }
      if (c.home != null) { w.trip = null; w.a = w.b = c.home; w.e = null; w.next = null; w.t = 1; w.cross = null; return 'city'; }
      // --- train ---
      const S = STATIONS[c.train];
      if (!w.stage) { // pick a door and queue beside it
        w.door = (Math.random() * CARS) | 0; w.stage = 'queue'; w.A.copy(w.pos); w.B.copy(S.at(rand(1.95, 3.3), (1 - w.door) * PITCH + rand(-1.5, 1.5))); w.cross = null; w.t = 0; return 'walk';
      }
      if (w.stage === 'queue') {
        const T = trains.find((q) => q.open && q.st === c.train && q.dwell > 1 && q.dwell < DOOR_T - 1 && q.load < CAP);
        if (!T) { const y = S.P.yaw + Math.PI / 2; w.yaw += Math.atan2(Math.sin(y - w.yaw), Math.cos(y - w.yaw)) * Math.min(1, dt * 6); return 'still'; }
        T.load++; T.boarding++; w.train = T; w.stage = 'board'; w.sx = rand(-0.6, 0.6); w.sz = rand(-1.7, 1.7); w.trip.unshift({ go: S.at(0.9, (1 - w.door) * PITCH) }); continue;
      }
      if (w.stage === 'board') { w.stage = 'seat'; w.trip.unshift({ go: seatPos(w, new THREE.Vector3()) }); continue; }
      if (w.stage === 'seat') { w.train.boarding--; w.stage = 'ride'; stats.rides++; }
      if (w.stage === 'ride') {
        seatPos(w, w.pos); w.yaw = w.train.cars[w.door].rotation.y + (w.sx > 0 ? 1 : -1) * Math.PI / 2;
        if (!(w.train.open && w.train.st === c.to)) return 'still';
        const D = STATIONS[c.to], al = (1 - w.door) * PITCH; w.train.load--; w.train = null; w.stage = null; w.trip.shift();
        w.trip.unshift({ go: D.at(0.9, al) }, { go: D.at(rand(2.2, 3.2), al + rand(-0.3, 0.6)) });
      }
    }
    return 'still';
  };
  return { ups, trains, stats, depart, populate, think, city: () => cityLoad };
}
const _warm = new THREE.Color('#ffd58a');
