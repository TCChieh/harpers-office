import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { std, neon, textSign, rand } from './util.js';

/**
 * Funpark in the east greenbelt (x ≈ 48–79, z ≈ -60…-3): a Ferris wheel, a carousel, an entrance arch,
 * a ticket booth and two food stalls all year round. December 1 – January 6 (or ?season=winter) it turns into a
 * winter fair: a big Christmas tree, string lights, gifts, snowmen, a snowy plaza, snow-dusted lawns and snowfall.
 * ?season=none switches the seasonal layer off.
 *
 * Draw calls: ~10 all year (frame, wheel rotor, wheel bulbs, gondolas, carousel rotor, horses, marquee bulbs,
 * plaza, sign ×2) + ~6 seasonal (decor, ornaments, star, fairy lights, snowfall, lawn frost).
 */

/** Seasonal switch: Dec 1 – Jan 6, overridden by ?season=winter / ?season=none. */
export function winterOn(date = new Date(), search = '') {
  let p = null;
  try { p = new URLSearchParams(search).get('season'); } catch (e) { /* ignore */ }
  if (p) { p = p.toLowerCase(); if (p === 'winter' || p === 'xmas' || p === 'christmas') return true; if (p === 'none' || p === 'off') return false; }
  const m = date.getMonth(), d = date.getDate();
  return m === 11 || (m === 0 && d <= 6);
}

// mirrors parks.js: the greenbelt footpath radius at angle a (0 → +z)
const pathR = (a) => 54 / Math.pow(Math.pow(Math.abs(Math.sin(a)), 4) + Math.pow(Math.abs(Math.cos(a)), 4), 0.25) + Math.sin(a * 6) * 1.4 + Math.cos(a * 10) * 0.6;

/** Park footprint, used by parks.js to keep trees, bushes and flowers out. */
export function inFunpark(x, z, m = 0) {
  if (x < 45 - m || x > 81 + m || z > -1 + m || z < -62 - m) return false;
  return Math.hypot(x, z) > pathR(Math.atan2(x, z)) + 1.0 - m;
}

// ---------- layout ----------
const WHEEL = { x: 60.2, z: -25.0, yaw: -0.9, hub: 13, R: 10, N: 14 };
const CAROUSEL = { x: 63, z: -44 };
const TREE = { x: 67, z: -33 };
const ARCH = { x: 58.6, z: -12, yaw: -0.93 };
const BOOTH = { x: 63.5, z: -8.5, yaw: -0.6 };
const STALLS = [{ x: 71, z: -47, yaw: -0.4 }, { x: 70.5, z: -19, yaw: -1.2 }];
const SNOWMEN = [{ x: 61, z: -36.5, yaw: -0.5 }, { x: 65, z: -14, yaw: -0.4 }];
const POLES = [[64, -5.5], [71.5, -10], [76, -19], [77, -31], [76.5, -43], [72, -53], [63, -57.5], [54.5, -56]];

// ---------- geometry helpers ----------
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

function paint(geo, color) {
  const c = new THREE.Color(color), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}

/** Collects vertex-coloured parts in a local frame and merges them into one mesh (one draw call). */
export function makeBag() {
  let list = [];
  let F = new THREE.Matrix4();
  const bag = {
    at(x = 0, z = 0, yaw = 0, y = 0) { F = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(1, 1, 1)); return bag; },
    add(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
      geo.applyMatrix4(_m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz)));
      geo.applyMatrix4(F);
      list.push(paint(geo, color));
      return bag;
    },
    /** cylinder from a to b (local points) */
    rod(ax, ay, az, bx, by, bz, r, color, seg = 6) {
      const d = new THREE.Vector3(bx - ax, by - ay, bz - az), len = d.length();
      const g = new THREE.CylinderGeometry(r, r, len, seg, 1);
      g.applyMatrix4(_m.compose(_v.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q.setFromUnitVectors(UP, d.normalize()), _s.set(1, 1, 1)));
      g.applyMatrix4(F);
      list.push(paint(g, color));
      return bag;
    },
    geometry() {
      if (list.some((g) => !g.index)) list = list.map((g) => (g.index ? g.toNonIndexed() : g));
      const g = mergeGeometries(list, false);
      list.forEach((x) => x.dispose()); list = [];
      return g;
    },
    mesh(mat) { return new THREE.Mesh(bag.geometry(), mat); },
  };
  return bag;
}

/** local → world point for a frame at (x, z) turned by yaw (same convention as Object3D.rotation.y) */
const frame = (x, z, yaw) => {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return (lx, ly, lz) => ({ x: x + lx * c + lz * s, y: ly, z: z - lx * s + lz * c });
};

function bulbs(list, geo, mat) {
  const m = new THREE.InstancedMesh(geo, mat, list.length);
  list.forEach((b, i) => { m.setMatrixAt(i, _m.compose(_v.set(b.x, b.y, b.z), _q.identity(), _s.setScalar(b.s || 1))); });
  m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(list.length * 3), 3);
  return m;
}

export function buildFunpark(scene, state, reduced) {
  const ups = [];
  let search = '';
  try { search = location.search; } catch (e) { /* no location */ }
  const winter = winterOn(new Date(), search);
  const vc = std('#ffffff', { vertexColors: true });
  const bulbG = new THREE.SphereGeometry(0.14, 6, 4);
  const bulbM = neon('#ffffff', 3.2);
  const sp = reduced ? 0.3 : 1; // animation speed

  // ---------- plaza ground (snow in winter, sand otherwise) ----------
  {
    const pts = [];
    for (let i = 0; i <= 24; i++) { const a = 1.64 + (2.36 - 1.64) * (i / 24), r = pathR(a) + 2.6; pts.push(new THREE.Vector2(Math.sin(a) * r, -Math.cos(a) * r)); }
    const sh = new THREE.Shape(pts);
    sh.splineThru([[54, -60], [66, -61.5], [75, -57], [78.5, -46], [78.6, -28], [78.5, -12], [73, -4], [64, -2.5]].map(([x, z]) => new THREE.Vector2(x, -z)));
    sh.closePath();
    const plaza = new THREE.Mesh(new THREE.ShapeGeometry(sh, 24), std(winter ? '#f2f6ff' : '#eadcc0'));
    plaza.rotation.x = -Math.PI / 2; plaza.position.y = 0.03; plaza.receiveShadow = true; scene.add(plaza);
  }

  // ---------- all-year static frame (wheel A-frame, carousel canopy, arch, booth, stalls) ----------
  const fixed = makeBag();
  const marquee = []; // static bulbs {x,y,z,s,kind}
  const W = WHEEL;
  { // Ferris wheel support + boarding deck (local: x = along the wheel, z = along the axle)
    fixed.at(W.x, W.z, W.yaw);
    fixed.add(new THREE.BoxGeometry(8.4, 0.4, 5.0), '#e6def5', 0, 0.2, 0);
    fixed.add(new THREE.BoxGeometry(8.0, 0.08, 4.6), '#ff8fb8', 0, 0.43, 0);
    for (const sz of [-1, 1]) {
      for (const sx of [-1, 1]) fixed.rod(0, W.hub, sz * 1.45, sx * 3.5, 0.4, sz * 2.2, 0.2, '#7f8cff', 8);
      fixed.rod(-2.3, 4.6, sz * 1.95, 2.3, 4.6, sz * 1.95, 0.12, '#7f8cff');
      fixed.rod(-1.2, 9.2, sz * 1.7, 1.2, 9.2, sz * 1.7, 0.1, '#7f8cff');
    }
    fixed.add(new THREE.CylinderGeometry(0.28, 0.28, 3.4, 12), '#c9cfe8', 0, W.hub, 0, Math.PI / 2);
    // little boarding stairs on the +x end
    for (let i = 0; i < 3; i++) fixed.add(new THREE.BoxGeometry(0.6, 0.14, 1.6), '#e6def5', 4.5 + i * 0.5, 0.33 - i * 0.12, -1.2);
  }
  { // carousel: drum base, centre column, striped canopy, valance
    const c = CAROUSEL; fixed.at(c.x, c.z, 0);
    fixed.add(new THREE.CylinderGeometry(4.8, 5.0, 0.35, 40), '#d7cdf0', 0, 0.175, 0);
    fixed.add(new THREE.CylinderGeometry(0.6, 0.6, 5.0, 16), '#ffd23f', 0, 2.85, 0);
    for (let i = 0; i < 12; i++) fixed.add(new THREE.ConeGeometry(5.4, 2.0, 3, 1, false, (i / 12) * Math.PI * 2, Math.PI * 2 / 12), i % 2 ? '#ffffff' : '#ff8fb8', 0, 6.2, 0);
    fixed.add(new THREE.CylinderGeometry(5.42, 5.42, 0.55, 40, 1, true), '#ffd23f', 0, 4.95, 0);
    fixed.add(new THREE.SphereGeometry(0.35, 12, 8), '#ffd23f', 0, 7.35, 0);
    fixed.rod(0, 7.4, 0, 0, 8.3, 0, 0.04, '#4a5068');
    fixed.add(new THREE.BoxGeometry(0.6, 0.35, 0.03), '#ff4d5e', 0.3, 8.1, 0);
    for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2; marquee.push({ x: c.x + Math.sin(a) * 5.52, y: 4.92, z: c.z + Math.cos(a) * 5.52, s: 1, kind: 0 }); }
  }
  { // entrance arch: candy-striped pillars and a hoop, sign hung inside
    const A = ARCH; fixed.at(A.x, A.z, A.yaw); const P = frame(A.x, A.z, A.yaw);
    for (const sx of [-1, 1]) {
      for (let k = 0; k < 9; k++) fixed.add(new THREE.CylinderGeometry(0.3, 0.3, 0.6, 12), k % 2 ? '#ffffff' : '#ff4d5e', sx * 3, 0.3 + k * 0.6, 0);
      fixed.add(new THREE.SphereGeometry(0.4, 12, 8), '#ffd23f', sx * 3, 5.6, 0);
    }
    fixed.add(new THREE.TorusGeometry(3, 0.22, 8, 32, Math.PI), '#6a63ff', 0, 5.4, 0);
    for (let i = 0; i <= 14; i++) { const a = (i / 14) * Math.PI; marquee.push({ ...P(Math.cos(a) * 3, 5.4 + Math.sin(a) * 3, 0.24), s: 0.9, kind: 1 }); }
    const sign = textSign(winter ? 'WINTER FUNPARK' : 'FUNPARK', '#ff8fb8', 4.6, 1.0, { scale: 0.55 });
    sign.mesh.position.set(A.x, 6.35, A.z); sign.mesh.rotation.y = A.yaw; scene.add(sign.mesh);
  }
  { // ticket booth
    const B = BOOTH; fixed.at(B.x, B.z, B.yaw); const P = frame(B.x, B.z, B.yaw);
    fixed.add(new THREE.BoxGeometry(2.2, 2.4, 2.0), '#ff9fc8', 0, 1.2, 0);
    fixed.add(new THREE.BoxGeometry(1.4, 0.8, 0.1), '#40486a', 0, 1.55, 1.0);
    fixed.add(new THREE.BoxGeometry(1.6, 0.1, 0.4), '#ffffff', 0, 1.05, 1.15);
    fixed.add(new THREE.ConeGeometry(1.9, 1.2, 4), '#6a63ff', 0, 3.0, 0, 0, Math.PI / 4);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + Math.PI / 8; marquee.push({ ...P(Math.sin(a) * 1.6, 2.45, Math.cos(a) * 1.6), s: 0.8, kind: 1 }); }
  }
  for (const S of STALLS) { // food stalls with striped awnings
    fixed.at(S.x, S.z, S.yaw);
    fixed.add(new THREE.BoxGeometry(2.8, 1.1, 1.4), '#fff2c9', 0, 0.55, 0);
    fixed.add(new THREE.BoxGeometry(3.0, 0.12, 1.6), '#b07a4a', 0, 1.16, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) fixed.rod(sx * 1.35, 0, sz * 0.65, sx * 1.35, 2.5, sz * 0.65, 0.06, '#4a5068');
    for (let k = 0; k < 6; k++) fixed.add(new THREE.BoxGeometry(0.5, 0.12, 2.1), k % 2 ? '#ffffff' : (S === STALLS[0] ? '#ff4d5e' : '#33a8ff'), -1.25 + k * 0.5, 2.6, 0.15, 0.18);
    fixed.add(new THREE.BoxGeometry(2.2, 0.5, 0.08), '#ffd23f', 0, 3.0, -0.7);
    for (let k = 0; k < 3; k++) fixed.add(new THREE.SphereGeometry(0.16, 10, 8), ['#ff9a3c', '#c35bff', '#3fd17a'][k], -0.7 + k * 0.7, 1.34, 0.2);
  }
  const fixedMesh = fixed.mesh(vc); fixedMesh.castShadow = fixedMesh.receiveShadow = true; scene.add(fixedMesh);
  const marqueeMesh = bulbs(marquee, bulbG, bulbM); scene.add(marqueeMesh);
  const MQ = [new THREE.Color('#ffd68a'), new THREE.Color('#ff8fb8')];

  // ---------- Ferris wheel ----------
  const wheel = new THREE.Group(); wheel.position.set(W.x, W.hub, W.z); wheel.rotation.y = W.yaw; scene.add(wheel);
  const rotor = new THREE.Group(); wheel.add(rotor);
  const wb = [];        // wheel bulbs {x,y,z} in rotor frame
  const wbInfo = [];    // [kind (0 rim / 1 spoke), index along, spoke/side]
  {
    const b = makeBag(), R = W.R, RIM_Z = 1.0;
    for (const sz of [-1, 1]) {
      b.add(new THREE.TorusGeometry(R, 0.16, 6, 96), '#ff7eb6', 0, 0, sz * RIM_Z);
      b.add(new THREE.TorusGeometry(R * 0.62, 0.1, 6, 64), '#ffd23f', 0, 0, sz * RIM_Z * 0.95);
      for (let i = 0; i < W.N; i++) {
        const a = (i / W.N) * Math.PI * 2, a2 = a + Math.PI / W.N;
        b.rod(Math.cos(a) * 0.8, Math.sin(a) * 0.8, sz * 0.9, Math.cos(a) * R, Math.sin(a) * R, sz * RIM_Z, 0.06, '#ffffff', 4);
        b.rod(Math.cos(a) * R * 0.62, Math.sin(a) * R * 0.62, sz * RIM_Z * 0.95, Math.cos(a2) * R, Math.sin(a2) * R, sz * RIM_Z, 0.045, '#ffffff', 4);
      }
    }
    for (let i = 0; i < W.N; i++) { const a = (i / W.N) * Math.PI * 2; b.rod(Math.cos(a) * R, Math.sin(a) * R, -RIM_Z - 0.1, Math.cos(a) * R, Math.sin(a) * R, RIM_Z + 0.1, 0.07, '#c9cfe8', 6); }
    b.add(new THREE.CylinderGeometry(0.85, 0.85, 2.2, 16), '#6a63ff', 0, 0, 0, Math.PI / 2);
    b.add(new THREE.CylinderGeometry(1.1, 1.1, 0.25, 16), '#ffd23f', 0, 0, 1.1, Math.PI / 2);
    b.add(new THREE.CylinderGeometry(1.1, 1.1, 0.25, 16), '#ffd23f', 0, 0, -1.1, Math.PI / 2);
    const m = b.mesh(vc); rotor.add(m);
    const RB = 56;
    for (const sz of [-1, 1]) for (let j = 0; j < RB; j++) { const a = (j / RB) * Math.PI * 2; wb.push({ x: Math.cos(a) * (R + 0.2), y: Math.sin(a) * (R + 0.2), z: sz * RIM_Z, s: 1.05 }); wbInfo.push(0, j / RB, sz); }
    for (const sz of [-1, 1]) for (let i = 0; i < W.N; i++) for (let k = 1; k <= 4; k++) {
      const a = (i / W.N) * Math.PI * 2, r = 0.8 + (R - 0.8) * (k / 5), zz = sz * (0.9 + 0.1 * (k / 5)) + sz * 0.12;
      wb.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, z: zz, s: 0.85 }); wbInfo.push(1, k / 5, i / W.N);
    }
  }
  const wheelBulbs = bulbs(wb, bulbG, bulbM); wheelBulbs.frustumCulled = false; rotor.add(wheelBulbs);
  const gondolas = (() => {
    const b = makeBag();
    b.rod(0, 0, 0, 0, -0.62, 0, 0.05, '#8890b0');
    b.add(new THREE.CylinderGeometry(0.3, 0.8, 0.32, 10), '#ffffff', 0, -0.72, 0);
    b.add(new THREE.CylinderGeometry(0.7, 0.7, 1.05, 10), '#ffffff', 0, -1.4, 0);
    b.add(new THREE.CylinderGeometry(0.72, 0.72, 0.38, 10), '#3a4266', 0, -1.3, 0);
    b.add(new THREE.CylinderGeometry(0.75, 0.5, 0.26, 10), '#e4e2f2', 0, -2.05, 0);
    const m = new THREE.InstancedMesh(b.geometry(), vc, W.N);
    const cols = ['#ff8fb8', '#ffd23f', '#7fd4ff', '#9be38a', '#c39bff', '#ff9a3c', '#ff6b8a'];
    for (let i = 0; i < W.N; i++) m.setColorAt(i, _c.set(cols[i % cols.length]));
    m.frustumCulled = false; wheel.add(m);
    return m;
  })();

  // ---------- carousel rotor + horses ----------
  const car = new THREE.Group(); car.position.set(CAROUSEL.x, 0, CAROUSEL.z); scene.add(car);
  const horseSpots = []; // {r, a, ph, s}
  {
    const b = makeBag();
    b.add(new THREE.CylinderGeometry(4.4, 4.4, 0.3, 40), '#fff2c9', 0, 0.5, 0);
    b.add(new THREE.CylinderGeometry(4.45, 4.45, 0.12, 40, 1, true), '#ff8fb8', 0, 0.42, 0);
    b.add(new THREE.CylinderGeometry(1.25, 1.25, 3.8, 20), '#c39bff', 0, 2.55, 0);
    b.add(new THREE.CylinderGeometry(1.3, 1.3, 0.25, 20), '#ffd23f', 0, 4.45, 0);
    for (let i = 0; i < 12; i++) {
      const outer = i < 8, a = outer ? (i / 8) * Math.PI * 2 : ((i - 8) / 4) * Math.PI * 2 + Math.PI / 4, r = outer ? 3.3 : 2.1;
      b.rod(Math.sin(a) * r, 0.65, Math.cos(a) * r, Math.sin(a) * r, 4.95, Math.cos(a) * r, 0.05, '#ffd23f', 6);
      horseSpots.push({ r, a, ph: i * 1.7, s: outer ? 1 : 0.85 });
    }
    car.add(b.mesh(vc));
  }
  const horses = (() => {
    const b = makeBag();
    b.add(new THREE.CapsuleGeometry(0.27, 0.7, 4, 10), '#ffffff', 0, 0, 0, 0, 0, Math.PI / 2);
    b.add(new THREE.BoxGeometry(0.22, 0.6, 0.24), '#ffffff', 0.47, 0.3, 0, 0, 0, -0.5);
    b.add(new THREE.BoxGeometry(0.52, 0.24, 0.22), '#ffffff', 0.66, 0.58, 0, 0, 0, -0.3);
    b.add(new THREE.BoxGeometry(0.1, 0.55, 0.08), '#b8a6ff', 0.37, 0.42, 0, 0, 0, -0.5);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(new THREE.BoxGeometry(0.09, 0.55, 0.09), '#ffffff', sx * 0.33, -0.4, sz * 0.12, 0, 0, sx * 0.45);
    b.add(new THREE.BoxGeometry(0.42, 0.1, 0.42), '#ff4d5e', 0, 0.28, 0);
    b.add(new THREE.BoxGeometry(0.08, 0.42, 0.08), '#b8a6ff', -0.6, 0.05, 0, 0, 0, 0.6);
    const m = new THREE.InstancedMesh(b.geometry(), vc, horseSpots.length);
    const cols = ['#ffffff', '#ffc9de', '#d9d0ff', '#c8f2d8', '#fff1c4', '#bfe6ff'];
    horseSpots.forEach((h, i) => m.setColorAt(i, _c.set(cols[i % cols.length])));
    m.frustumCulled = false; car.add(m);
    return m;
  })();

  // ---------- winter layer ----------
  let seasonal = null;
  if (winter) seasonal = buildWinter(scene, vc, bulbG, bulbM, reduced);

  // ---------- animation ----------
  const N = W.N, R = W.R;
  const wcol = wheelBulbs.instanceColor.array, mcol = marqueeMesh.instanceColor.array;
  const wobble = new THREE.Matrix4();
  let theta = 0, carA = 0;
  ups.push((t, dt) => {
    const n = state.night, ts = t * sp;
    // wheel: slow turn, gondolas stay upright with a gentle sway
    theta -= dt * (reduced ? 0.02 : 0.055);
    rotor.rotation.z = theta;
    for (let i = 0; i < N; i++) {
      const a = theta + (i / N) * Math.PI * 2;
      wobble.makeRotationZ(Math.sin(ts * 0.9 + i * 1.3) * 0.04);
      wobble.setPosition(Math.cos(a) * R, Math.sin(a) * R, 0);
      gondolas.setMatrixAt(i, wobble);
    }
    gondolas.instanceMatrix.needsUpdate = true;
    // carousel
    carA += dt * (reduced ? 0.12 : 0.4);
    car.rotation.y = carA;
    for (let i = 0; i < horseSpots.length; i++) {
      const h = horseSpots[i], y = 1.65 + Math.sin(ts * 2.2 + h.ph) * (reduced ? 0.08 : 0.22);
      _q.setFromAxisAngle(UP, h.a); // head points along the direction of travel
      _m.compose(_v.set(Math.sin(h.a) * h.r, y, Math.cos(h.a) * h.r), _q, _s.setScalar(h.s));
      horses.setMatrixAt(i, _m);
    }
    horses.instanceMatrix.needsUpdate = true;
    // wheel lights: pastel by day, chasing rainbow + pulsing spokes at night
    for (let i = 0, k = 0; i < wb.length; i++, k += 3) {
      const kind = wbInfo[i * 3], u = wbInfo[i * 3 + 1], side = wbInfo[i * 3 + 2];
      let hue, lit;
      if (kind === 0) { hue = u - ts * 0.05; const w = 0.5 + 0.5 * Math.sin(u * Math.PI * 16 - ts * 5); lit = 0.25 + 0.75 * w * w * w; }
      else { hue = side + ts * 0.03; const w = 0.5 + 0.5 * Math.sin(u * 9 - ts * 4); lit = 0.2 + 0.8 * w * w; }
      hue -= Math.floor(hue);
      _c.setHSL(hue, 0.95 - 0.3 * (1 - n), 0.55 + 0.12 * (1 - n));
      const b = 0.45 + n * (lit * 0.9 - 0.1);
      wcol[k] = _c.r * b; wcol[k + 1] = _c.g * b; wcol[k + 2] = _c.b * b;
    }
    wheelBulbs.instanceColor.needsUpdate = true;
    // marquee bulbs: alternate blink after dark
    const step = Math.floor(ts * 2.5);
    for (let i = 0, k = 0; i < marquee.length; i++, k += 3) {
      const c = MQ[marquee[i].kind], on = (i + step) % 2 ? 1 : 0.35, b = 0.5 + n * (on - 0.25);
      mcol[k] = c.r * b; mcol[k + 1] = c.g * b; mcol[k + 2] = c.b * b;
    }
    marqueeMesh.instanceColor.needsUpdate = true;
    if (seasonal) seasonal(t, dt, state);
  });
  return { ups, winter };
}

// =====================================================================================
function buildWinter(scene, vc, bulbG, bulbM, reduced) {
  const deco = makeBag();
  const T = TREE;
  // ---------- Christmas tree ----------
  const tiers = [{ yb: 1.0, h: 4.2, r: 4.0 }, { yb: 3.4, h: 3.8, r: 3.3 }, { yb: 5.6, h: 3.4, r: 2.5 }, { yb: 7.6, h: 3.0, r: 1.7 }];
  deco.at(T.x, T.z, 0);
  deco.add(new THREE.CylinderGeometry(2.6, 2.6, 0.12, 32), '#ff4d5e', 0, 0.09, 0);
  deco.add(new THREE.CylinderGeometry(0.45, 0.55, 1.4, 10), '#8a5a3a', 0, 0.7, 0);
  tiers.forEach((t, i) => {
    deco.add(new THREE.ConeGeometry(t.r, t.h, 14), i % 2 ? '#2f8a5a' : '#257a4e', 0, t.yb + t.h / 2, 0);
    deco.add(new THREE.ConeGeometry(t.r * 0.42, t.h * 0.42, 14), '#f4f8ff', 0, t.yb + t.h * 0.79 + 0.02, 0, 0, 0.2, 0, 1.04);
  });
  const env = (y) => tiers.reduce((m, t) => (y >= t.yb && y <= t.yb + t.h ? Math.max(m, t.r * (1 - (y - t.yb) / t.h)) : m), 0);
  // ornaments
  const orn = [];
  const ORN = ['#ff4d5e', '#ffd23f', '#33a8ff', '#e8ecff', '#ff8fb8', '#c35bff'];
  tiers.forEach((t, k) => {
    const next = tiers[k + 1], fMax = next ? Math.min(0.75, (next.yb - t.yb) / t.h - 0.05) : 0.72;
    const cnt = [18, 14, 10, 6][k];
    for (let i = 0; i < cnt; i++) {
      const f = rand(0.06, fMax), a = (i / cnt) * Math.PI * 2 + rand(-0.2, 0.2) + k, y = t.yb + f * t.h, r = t.r * (1 - f) + 0.08;
      orn.push({ x: T.x + Math.sin(a) * r, y: y - 0.12, z: T.z + Math.cos(a) * r, c: ORN[(i + k) % ORN.length], s: rand(0.8, 1.2) });
    }
  });
  const ornM = new THREE.InstancedMesh(new THREE.SphereGeometry(0.22, 10, 8), std('#ffffff'), orn.length);
  orn.forEach((o, i) => { ornM.setMatrixAt(i, _m.compose(_v.set(o.x, o.y, o.z), _q.identity(), _s.setScalar(o.s))); ornM.setColorAt(i, _c.set(o.c)); });
  scene.add(ornM);
  // star
  const star = (() => {
    const sh = new THREE.Shape();
    for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI * 2, r = i % 2 ? 0.38 : 0.9, x = Math.sin(a) * r, y = Math.cos(a) * r; i ? sh.lineTo(x, y) : sh.moveTo(x, y); }
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.2, bevelEnabled: false }); g.translate(0, 0, -0.1);
    const m = new THREE.Mesh(g, neon('#ffe27a', 3.4)); m.position.set(T.x, 11.25, T.z); scene.add(m);
    return m;
  })();

  // ---------- gifts ----------
  const GIFT = [['#ff4d5e', '#ffd23f'], ['#33a8ff', '#ffffff'], ['#3fd17a', '#ff4d5e'], ['#c35bff', '#ffd23f'], ['#ffd23f', '#ff4d5e'], ['#ff8fb8', '#ffffff']];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.3, r = rand(3.0, 4.4), w = rand(0.6, 1.0), h = rand(0.5, 0.9), [bc, rc] = GIFT[i % GIFT.length];
    deco.at(T.x + Math.sin(a) * r, T.z + Math.cos(a) * r, rand(0, 3));
    deco.add(new THREE.BoxGeometry(w, h, w), bc, 0, h / 2, 0);
    deco.add(new THREE.BoxGeometry(w + 0.03, h + 0.03, 0.14), rc, 0, h / 2, 0);
    deco.add(new THREE.BoxGeometry(0.14, h + 0.03, w + 0.03), rc, 0, h / 2, 0);
    deco.add(new THREE.TorusGeometry(0.13, 0.05, 6, 12), rc, -0.1, h + 0.1, 0, 0, 0.6, 0);
    deco.add(new THREE.TorusGeometry(0.13, 0.05, 6, 12), rc, 0.1, h + 0.1, 0, 0, -0.6, 0);
  }

  // ---------- snowmen ----------
  for (const S of SNOWMEN) {
    deco.at(S.x, S.z, S.yaw);
    deco.add(new THREE.SphereGeometry(0.95, 16, 12), '#f7faff', 0, 0.8, 0);
    deco.add(new THREE.SphereGeometry(0.68, 16, 12), '#f7faff', 0, 2.0, 0);
    deco.add(new THREE.SphereGeometry(0.47, 16, 12), '#f7faff', 0, 2.9, 0);
    deco.add(new THREE.CylinderGeometry(0.55, 0.55, 0.06, 16), '#2a2d40', 0, 3.27, 0);
    deco.add(new THREE.CylinderGeometry(0.34, 0.36, 0.55, 16), '#2a2d40', 0, 3.55, 0);
    deco.add(new THREE.CylinderGeometry(0.365, 0.365, 0.1, 16), '#ff4d5e', 0, 3.38, 0);
    deco.add(new THREE.ConeGeometry(0.09, 0.45, 8), '#ff9a3c', 0, 2.9, 0.62, Math.PI / 2);
    for (const sx of [-1, 1]) deco.add(new THREE.SphereGeometry(0.06, 6, 4), '#1b1d2a', sx * 0.17, 3.05, 0.41);
    for (let k = 0; k < 3; k++) deco.add(new THREE.SphereGeometry(0.06, 6, 4), '#1b1d2a', 0, 1.75 + k * 0.25, 0.66 - Math.abs(k - 1) * 0.04);
    deco.add(new THREE.TorusGeometry(0.5, 0.11, 8, 20), '#ff4d5e', 0, 2.5, 0, Math.PI / 2);
    deco.add(new THREE.BoxGeometry(0.2, 0.6, 0.06), '#ff4d5e', 0.25, 2.2, 0.45, 0.2, 0, 0.15);
    for (const sx of [-1, 1]) deco.rod(sx * 0.6, 2.1, 0, sx * 1.35, 2.6 + sx * 0.1, 0.1, 0.04, '#7a4e2e', 4);
  }

  // ---------- snow on the roofs & snow banks ----------
  deco.at(CAROUSEL.x, CAROUSEL.z, 0).add(new THREE.ConeGeometry(5.4 * 0.5, 2.0 * 0.5, 24), '#f4f8ff', 0, 7.2 - 0.5 + 0.04, 0, 0, 0, 0, 1.05);
  deco.at(BOOTH.x, BOOTH.z, BOOTH.yaw).add(new THREE.ConeGeometry(1.9 * 0.55, 1.2 * 0.55, 4), '#f4f8ff', 0, 3.6 - 0.33 + 0.04, 0, 0, Math.PI / 4, 0, 1.06);
  for (const S of STALLS) deco.at(S.x, S.z, S.yaw).add(new THREE.BoxGeometry(3.0, 0.14, 1.9), '#f4f8ff', 0, 2.72, 0.12, 0.18);
  deco.at(WHEEL.x, WHEEL.z, WHEEL.yaw).add(new THREE.BoxGeometry(2.6, 0.1, 0.5), '#f4f8ff', 0, 0.45, 2.2);
  for (const [x, z, s] of [[58.2, -4.8, 1.1], [76, -26, 1.6], [74.5, -50, 1.4], [57.5, -50, 1.3], [69, -6.5, 1.0], [52, -47, 1.1], [77, -38, 1.0]])
    deco.at(x, z, rand(0, 3)).add(new THREE.SphereGeometry(1, 14, 8), '#f4f8ff', 0, 0, 0, 0, 0, 0, s * 1.4, s * 0.45, s);

  // ---------- string lights on poles around the fair ----------
  const fairy = []; // {x,y,z,s,c,ph,tw}
  const FAIRY = ['#ff4d5e', '#3fd17a', '#ffd23f', '#33a8ff', '#ffb070'];
  deco.at(0, 0, 0);
  for (const [x, z] of POLES) {
    deco.rod(x, 0, z, x, 4.2, z, 0.08, '#4a5068', 6);
    deco.add(new THREE.SphereGeometry(0.14, 8, 6), '#ffd23f', x, 4.25, z);
  }
  const P = new THREE.Vector3(), Q = new THREE.Vector3();
  for (let s = 0; s < POLES.length - 1; s++) {
    const [ax, az] = POLES[s], [bx, bz] = POLES[s + 1], sag = 0.9, seg = 10, nb = 12;
    const at = (u, out) => out.set(ax + (bx - ax) * u, 4.1 - 4 * sag * u * (1 - u), az + (bz - az) * u);
    for (let i = 0; i < seg; i++) { at(i / seg, P); at((i + 1) / seg, Q); deco.rod(P.x, P.y, P.z, Q.x, Q.y, Q.z, 0.025, '#2a2d40', 3); }
    for (let i = 1; i < nb; i++) { at(i / nb, P); fairy.push({ x: P.x, y: P.y - 0.16, z: P.z, s: 1, c: new THREE.Color(FAIRY[(i + s) % FAIRY.length]), ph: rand(0, 6), tw: rand(0.6, 1.4) }); }
  }
  // tree lights: a spiral garland
  const TL = ['#ffe9b0', '#ff4d5e', '#ffd23f', '#7fd4ff', '#ff8fb8'];
  for (let i = 0; i < 96; i++) {
    const y = 1.3 + (i / 96) * 8.9, a = i * 0.62, r = env(y) + 0.1;
    if (r < 0.2) continue;
    fairy.push({ x: T.x + Math.sin(a) * r, y, z: T.z + Math.cos(a) * r, s: 0.75, c: new THREE.Color(TL[i % TL.length]), ph: rand(0, 6), tw: rand(1.2, 2.6) });
  }
  const deMesh = deco.mesh(vc); deMesh.castShadow = deMesh.receiveShadow = true; scene.add(deMesh);
  const fairyM = bulbs(fairy, bulbG, bulbM); scene.add(fairyM);
  const fcol = fairyM.instanceColor.array;

  // ---------- frosted lawn: soft snow patches over the greenbelt ----------
  const frostU = { uDay: { value: 1 } };
  const frost = new THREE.Mesh(new THREE.RingGeometry(44.4, 85, 120, 1), new THREE.ShaderMaterial({
    uniforms: frostU, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    vertexShader: `varying vec2 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.); vW = w.xz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform float uDay; varying vec2 vW;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(h21(i), h21(i+vec2(1.,0.)), f.x), mix(h21(i+vec2(0.,1.)), h21(i+vec2(1.,1.)), f.x), f.y); }
      void main(){
        vec2 p = vW;
        if (max(abs(p.x), abs(p.y)) < 44.3) discard;
        vec2 pd = vec2((p.x + 68.) / .75, (p.y - 6.) / 1.25);
        if (length(pd) < 11.8) discard;
        float n = vn(p*.09)*.65 + vn(p*.37)*.35;
        float a = (.2 + smoothstep(.42, .72, n)*.55) * (1. - smoothstep(80., 85., length(p)));
        vec3 c = mix(vec3(.30,.36,.62), vec3(.95,.97,1.), uDay);
        gl_FragColor = vec4(c, a);
      }`,
  }));
  frost.rotation.x = -Math.PI / 2; frost.position.y = 0.008; frost.renderOrder = -1; scene.add(frost);

  // ---------- snowfall (GPU-animated points over the city) ----------
  const SN = reduced ? 1200 : 3200, SPAN = 115, H = 64;
  const sg = new THREE.BufferGeometry(), sp = new Float32Array(SN * 3), sph = new Float32Array(SN);
  for (let i = 0; i < SN; i++) { sp[i * 3] = rand(-SPAN, SPAN); sp[i * 3 + 1] = rand(0, H); sp[i * 3 + 2] = rand(-SPAN, SPAN); sph[i] = rand(0, 100); }
  sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  sg.setAttribute('aPh', new THREE.BufferAttribute(sph, 1));
  let pr = 1; try { pr = Math.min(window.devicePixelRatio || 1, 1.75); } catch (e) { /* ignore */ }
  const snowU = { uTime: { value: 0 }, uFall: { value: reduced ? 0.8 : 2.2 }, uSize: { value: 380 * pr }, uH: { value: H }, uSpan: { value: SPAN },
    uColor: { value: new THREE.Color(1, 1, 1) }, uOpacity: { value: 0.85 } };
  const snow = new THREE.Points(sg, new THREE.ShaderMaterial({
    uniforms: snowU, transparent: true, depthWrite: false,
    vertexShader: `attribute float aPh; uniform float uTime, uFall, uSize, uH, uSpan; varying float vA;
      void main(){
        float sp = .75 + .5*fract(aPh*7.31);
        float y = mod(position.y - uTime*uFall*sp, uH);
        float x = position.x + sin(uTime*.7*sp + aPh)*1.1 + uTime*.3;
        x = mod(x + uSpan, 2.*uSpan) - uSpan;
        float z = position.z + cos(uTime*.55*sp + aPh*1.7)*1.1;
        vec4 mv = modelViewMatrix*vec4(x, y, z, 1.);
        vA = smoothstep(0., 2., y)*(1. - smoothstep(uH - 8., uH, y));
        gl_PointSize = clamp(uSize*(.6 + .6*fract(aPh*3.7))/max(-mv.z, 1.), 1.2, 9.);
        gl_Position = projectionMatrix*mv;
      }`,
    fragmentShader: `uniform vec3 uColor; uniform float uOpacity; varying float vA;
      void main(){ float r = length(gl_PointCoord - .5); if (r > .5) discard;
        gl_FragColor = vec4(uColor, (1. - smoothstep(.1, .5, r))*vA*uOpacity); }`,
  }));
  snow.frustumCulled = false; scene.add(snow);

  const nightSnow = new THREE.Color(0.72, 0.78, 0.98), daySnow = new THREE.Color(1, 1, 1);
  const k = reduced ? 0.3 : 1;
  return (t, dt, state) => {
    const n = state.night;
    snowU.uTime.value = t;
    snowU.uColor.value.copy(daySnow).lerp(nightSnow, n);
    frostU.uDay.value = state.day;
    star.rotation.y = t * 0.5 * k;
    for (let i = 0, j = 0; i < fairy.length; i++, j += 3) {
      const f = fairy[i], w = 0.5 + 0.5 * Math.sin(t * f.tw * k + f.ph), b = 0.45 + n * (0.25 + 0.75 * w * w - 0.2);
      fcol[j] = f.c.r * b; fcol[j + 1] = f.c.g * b; fcol[j + 2] = f.c.b * b;
    }
    fairyM.instanceColor.needsUpdate = true;
  };
}
