import * as THREE from 'three';
import { COLORS, LAYERS, RING } from './config.js';
import { neon, std, cyl, box, sphere, particles, rand, textSign } from './util.js';

const RAIN = COLORS.map((c) => new THREE.Color(c));
const EMB_Y = 9.6;
// Colour ramp and value range per layer (same order as LAYERS). The buildings and the map legend share these; values are illustrative.
const RAMPS = [
  { range: '24 – 40 °C', stops: [[0, '#2b3cff'], [0.3, '#21c7ff'], [0.6, '#ffe14a'], [0.8, '#ff7a1a'], [1, '#ff2d2d']] },
  { range: 'PM2.5 5 – 75 µg/m³', stops: [[0, '#2ecc71'], [0.35, '#f4d03f'], [0.6, '#ff8c1a'], [0.8, '#ff3b3b'], [1, '#9b3bff']] },
  { range: '訊號 弱 – 強', stops: [[0, '#5d78e6'], [1, COLORS[2]]] },
  { range: 'NDVI −0.1 – 0.9', stops: [[0, '#6b4a2b'], [0.35, '#b9a24a'], [0.65, '#7ccf4a'], [1, '#1fa64a']] },
  { range: '0 – 1.2 m', stops: [[0, '#bfefff'], [0.4, '#3fb0ff'], [0.75, '#1b5fd6'], [1, '#0b2a8a']] },
  { range: '未掃描 – 掃描中', stops: [[0, '#5d78e6'], [1, COLORS[5]]] },
  { range: '0 – 6 人 / 100 m²', stops: [[0, '#2a0a4a'], [0.35, '#8a1aa8'], [0.65, '#ff3d8a'], [0.9, '#ffb020'], [1, '#fff3a0']] },
].map((r) => ({ ...r, cols: r.stops.map(([o, c]) => [o, new THREE.Color(c)]) }));
/** Colour of value f (0..1) on a layer's ramp. */
function rampColor(layer, f, out) {
  const cs = RAMPS[layer].cols; let i = 1;
  while (i < cs.length - 1 && f > cs[i][0]) i++;
  const [o0, c0] = cs[i - 1], [o1, c1] = cs[i];
  return out.copy(c0).lerp(c1, Math.min(1, Math.max(0, (f - o0) / (o1 - o0))));
}

/** Centre plaza: a 3D "digital twin" of the city on a map table, cycling GIS layers in rainbow order. */
export function buildTwin(scene, reduced) {
  const g = new THREE.Group(); scene.add(g);
  const TOP = 1.15, R = 5.4;

  // pedestal: dark tiered plinth with glowing bezels
  const dark = std('#1a2142'), darker = std('#10152c');
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(R + 1.0, R + 1.25, 0.28, 72), darker); plinth.position.y = 0.14; g.add(plinth);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.35, R + 0.75, TOP - 0.28, 72), dark); body.position.y = 0.28 + (TOP - 0.28) / 2; g.add(body);
  const rimMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R + 0.33, 0.06, 8, 128), rimMat); rim.rotation.x = Math.PI / 2; rim.position.y = TOP; g.add(rim);
  const bandMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
  const band = new THREE.Mesh(new THREE.TorusGeometry(R + 0.98, 0.035, 6, 128), bandMat); band.rotation.x = Math.PI / 2; band.position.y = 0.29; g.add(band);
  // vertical light slits around the body
  const slitG = new THREE.BoxGeometry(0.07, 0.42, 0.04), SL = 36;
  const slits = new THREE.InstancedMesh(slitG, bandMat, SL);
  { const m = new THREE.Matrix4(), qq = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < SL; i++) { const a = (i / SL) * Math.PI * 2, rr = R + 0.58;
      m.compose(new THREE.Vector3(Math.sin(a) * rr, 0.72, Math.cos(a) * rr), qq.setFromAxisAngle(up, a), new THREE.Vector3(1, 1, 1)); slits.setMatrixAt(i, m); } }
  g.add(slits);
  // holographic map surface: grid + radar sweep, tinted by the active layer
  const mapU = { uTime: { value: 0 }, uColor: { value: new THREE.Color() }, uEnv: { value: 0 } };
  const mapTop = new THREE.Mesh(new THREE.CircleGeometry(R + 0.3, 96), new THREE.ShaderMaterial({ uniforms: mapU,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform float uTime; uniform vec3 uColor; uniform float uEnv; varying vec2 vUv;
      float gridLine(vec2 q){ vec2 d = abs(fract(q - .5) - .5) / max(fwidth(q), vec2(1e-3)); return 1. - min(min(d.x, d.y), 1.); }
      void main(){ vec2 p = vUv*2. - 1.; float r = length(p);
        vec3 base = mix(vec3(.05,.08,.18), vec3(.02,.03,.08), r);
        float fine = gridLine(p*16.)*.35, major = gridLine(p*4.);
        float ang = atan(p.y, p.x + 1e-5)/6.28318 + .5;
        float sw = fract(ang - uTime*.12); float sweep = pow(clamp(sw, 0., 1.), 14.) + smoothstep(.997, 1., sw)*2.;
        float rings = 0.; for (int i = 1; i < 4; i++) rings += 1. - smoothstep(0., max(fwidth(r)*1.5, 1e-3), abs(r - float(i)*.25));
        float edge = smoothstep(.86, .985, r) * (1. - smoothstep(.985, 1., r));
        vec3 tint = mix(vec3(.35,.55,1.), uColor, .35 + .65*uEnv);
        vec3 col = base + tint*((fine + major*.6)*.22*(1.-r*.5) + rings*.18 + sweep*.35 + edge*.9);
        gl_FragColor = vec4(clamp(col, 0., 4.), 1.); }` }));
  mapTop.rotation.x = -Math.PI / 2; mapTop.position.y = TOP + 0.01; g.add(mapTop);

  // ---- urban fabric the skyline must leave room for: parks, a river and an elevated MRT loop
  const PARKS = [{ x: -2.45, z: 0.35, r: 0.95 }, { x: 2.3, z: -2.25, r: 0.75 }, { x: -1.2, z: -3.3, r: 0.6 }];
  const riverZ = (x) => 2.95 + Math.sin(x * 0.9 + 0.5) * 0.55;
  const RIVER = [];
  for (let x = -R; x <= R; x += 0.08) { const z = riverZ(x); if (Math.hypot(x, z) < R - 0.25) RIVER.push(new THREE.Vector3(x, 0, z)); }
  const mrt = new THREE.CatmullRomCurve3(Array.from({ length: 12 }, (_, k) => { const a = (k / 12) * Math.PI * 2, r = 3.55 + Math.sin(a * 3) * 0.3; return new THREE.Vector3(Math.sin(a) * r, 0, Math.cos(a) * r); }), true);
  const MRT_PTS = mrt.getSpacedPoints(240);
  const near = (pts, x, z, d) => pts.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < d * d);
  const inPark = (x, z, m = 0) => PARKS.find((p) => Math.hypot(x - p.x, z - p.z) < p.r + m);

  // ---- holographic skyline: a Xinyi-style district rising toward Taipei 101 in the middle
  const N = 15, cell = (R * 1.36) / N;
  const cells = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x = (i - (N - 1) / 2) * cell, z = (j - (N - 1) / 2) * cell, r = Math.hypot(x, z);
    if (r > R - 0.4 || r < 1.0) continue;
    if (i % 4 === 3 || j % 4 === 3) continue; // mini streets
    if (inPark(x, z, 0.1) || near(RIVER, x, z, 0.5) || near(MRT_PTS, x, z, 0.3)) continue;
    const core = Math.max(0, 1 - r / 2.8);       // the CBD hugs the tower
    const h = 0.12 + Math.pow(Math.random(), 2.2) * 1.1 * (1 - (r / R) * 0.65) + core * core * rand(0.6, 1.5);
    cells.push({ x, z, r, h, w: rand(0.62, 0.86) });
  }
  const bg = new THREE.BoxGeometry(cell, 1, cell); bg.translate(0, 0.5, 0);
  const holoU = { uTime: { value: 0 }, uScan: { value: -9 }, uColor: { value: new THREE.Color('#7fa0ff') } };
  const minis = new THREE.InstancedMesh(bg, holoMaterial(holoU, true), cells.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
  cells.forEach((c, i) => { m4.compose(v.set(c.x, TOP + 0.02, c.z), q, s.set(c.w, c.h, c.w)); minis.setMatrixAt(i, m4); minis.setColorAt(i, new THREE.Color('#6f8cff')); });
  g.add(minis);

  // ---- Taipei 101: tapered base, eight flared 8-floor segments, crown and spire
  const t101 = new THREE.Group(); t101.position.y = TOP + 0.02; g.add(t101);
  const towerU = { uTime: holoU.uTime, uScan: holoU.uScan, uColor: { value: new THREE.Color('#9fd8ff') } };
  const towerMat = holoMaterial(towerU, false);
  const edgeMat = new THREE.LineBasicMaterial({ color: new THREE.Color('#9fe8ff').multiplyScalar(2), transparent: true, opacity: 0.9, fog: false });
  const bandM = new THREE.MeshBasicMaterial({ color: new THREE.Color('#5ff3ff').multiplyScalar(2.2), fog: false });
  const tier = (rb, rt, h, y) => {
    const geo = new THREE.CylinderGeometry(rt, rb, h, 4, 1); geo.rotateY(Math.PI / 4); geo.translate(0, y + h / 2, 0);
    t101.add(new THREE.Mesh(geo, towerMat));
    t101.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
    return geo;
  };
  tier(0.95, 0.9, 0.22, 0);                              // podium (mall)
  tier(0.62, 0.47, 1.25, 0.22);                          // tapering base
  let y = 1.47; const SEG = 0.34;
  const ruyi = [];
  for (let k = 0; k < 8; k++) {                          // the eight "bamboo" sections
    tier(0.42, 0.56, SEG, y);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.018, 0.84), bandM); b.position.y = y + SEG; t101.add(b);
    y += SEG;
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {  // ruyi medallions on the base
    const d = new THREE.Mesh(new THREE.CircleGeometry(0.09, 16), bandM);
    d.position.set(sx * 0.27, 1.3, sz * 0.27 + (sz > 0 ? 0.06 : -0.06)); d.lookAt(sx * 2, 1.3, sz * 4); ruyi.push(d); t101.add(d);
  }
  tier(0.36, 0.3, 0.2, y); y += 0.2;                     // crown
  tier(0.26, 0.2, 0.16, y); y += 0.16;
  tier(0.14, 0.1, 0.14, y); y += 0.14;
  const spire = cyl(0.025, 0.05, 1.05, new THREE.MeshBasicMaterial({ color: new THREE.Color('#dff6ff').multiplyScalar(1.6), fog: false }), 8, 0, y + 0.52, 0); t101.add(spire);
  const beacon = sphere(0.07, new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff3344').multiplyScalar(3), fog: false }), 0, y + 1.07, 0, 10); t101.add(beacon);
  const T101H = y + 1.07;
  // glow halo hugging the tower
  const halo = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.1, T101H, 32, 1, true), new THREE.ShaderMaterial({ uniforms: { uColor: towerU.uColor, uTime: holoU.uTime },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform vec3 uColor; uniform float uTime; varying vec2 vUv;
      void main(){ float f = pow(1. - vUv.y, 2.) * (.55 + .45*sin(vUv.y*40. - uTime*3.)); gl_FragColor = vec4(uColor * f * .12, 1.); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  halo.position.y = T101H / 2; t101.add(halo);
  // floating label that always faces the viewer
  const lbl = textSign('TAIPEI 101 · 508 m', '#5ff3ff', 2.4, 0.42, { scale: 0.46 });
  lbl.mesh.children[1].visible = false; lbl.mesh.position.set(0, T101H + 0.55, 0); t101.add(lbl.mesh);
  lbl.mesh.children[0].onBeforeRender = (r, sc, cam) => { lbl.mesh.quaternion.copy(cam.quaternion); lbl.mesh.updateMatrixWorld(true); };

  // ---- LiDAR slice sweeping up through the model
  const slice = new THREE.Mesh(new THREE.RingGeometry(0.2, R - 0.2, 96, 1), new THREE.ShaderMaterial({ uniforms: { uColor: holoU.uColor, uA: { value: 0 } },
    vertexShader: `varying vec2 vUv; varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform vec3 uColor; uniform float uA; varying vec3 vP;
      void main(){ float r = length(vP.xy); float g = .25 + .75*step(.9, fract(r*3.)) ; float e = 1. - smoothstep(${(R - 0.6).toFixed(2)}, ${(R - 0.2).toFixed(2)}, r);
        gl_FragColor = vec4(uColor * g * e * uA, 1.); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  slice.rotation.x = -Math.PI / 2; g.add(slice);

  // ---- data streams rising off the tallest roofs
  const tall = cells.slice().sort((a, b) => b.h - a.h).slice(0, 18);
  const SP = 18 * 8, streams = particles(SP, '#9fe8ff', 0.07); g.add(streams.pts);

  // ---- network arcs: tower ↔ rooftops, with packets running along them
  const arcs = tall.slice(0, 12).map((c, i) => {
    const a = new THREE.Vector3(0, TOP + 3.6, 0), b = new THREE.Vector3(c.x, TOP + c.h + 0.05, c.z);
    const mid = a.clone().lerp(b, 0.5); mid.y = Math.max(a.y, b.y) + 0.9;
    const geo = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, mid, b), 40, 0.014, 4, false);
    const u = { uTime: holoU.uTime, uColor: holoU.uColor, uPh: { value: Math.random() }, uA: { value: 0.3 } };
    const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: u,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform float uTime, uPh, uA; uniform vec3 uColor; varying vec2 vUv;
        void main(){ float p = fract(uTime*.35 + uPh); float d = vUv.x - p; float pk = exp(-d*d*900.);
          gl_FragColor = vec4((uColor*.5 + vec3(.4)) * (uA*.35 + pk*1.8*uA + pk*.6), 1.); }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    g.add(m); return u;
  });

  // ---- parks: glowing lawn discs with a contour grid
  const parkU = { uTime: holoU.uTime, uA: { value: 0.5 } };
  const parkMat = new THREE.ShaderMaterial({ uniforms: parkU,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform float uTime, uA; varying vec2 vUv;
      void main(){ vec2 p = vUv*2. - 1.; float r = length(p); float edge = smoothstep(.82, .97, r) * (1. - smoothstep(.97, 1., r));
        float grid = step(.92, fract(p.x*6.)) + step(.92, fract(p.y*6.)); float pulse = .5 + .5*sin(r*14. - uTime*2.);
        gl_FragColor = vec4(vec3(.2, 1., .45) * uA * (.22 + grid*.12 + edge*1.4 + pulse*.08), 1.); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  PARKS.forEach((p) => { const d = new THREE.Mesh(new THREE.CircleGeometry(p.r, 48), parkMat); d.rotation.x = -Math.PI / 2; d.position.set(p.x, TOP + 0.015, p.z); g.add(d); });

  // ---- trees: parks, river banks and mini-street avenues
  const treeAt = [];
  PARKS.forEach((p) => { for (let k = 0; k < p.r * 34; k++) { const a = rand(0, 6.283), rr = Math.sqrt(Math.random()) * (p.r - 0.12); treeAt.push([p.x + Math.cos(a) * rr, p.z + Math.sin(a) * rr, rand(0.8, 1.25)]); } });
  RIVER.forEach((p, i) => { if (i % 3) return; for (const s2 of [-1, 1]) if (Math.random() < 0.75) { const x = p.x + rand(-0.05, 0.05), z = p.z + s2 * rand(0.32, 0.42); if (Math.hypot(x, z) < R - 0.3 && !near(MRT_PTS, x, z, 0.15)) treeAt.push([x, z, rand(0.7, 1)]); } });
  for (let i = 0; i < N; i++) if (i % 4 === 3) { const c0 = (i - (N - 1) / 2) * cell;
    for (let u = -R; u <= R; u += 0.42) for (const [x, z] of [[c0 + 0.13, u], [u, c0 + 0.13]]) {
      const r = Math.hypot(x, z); if (r > R - 0.4 || r < 1.1 || inPark(x, z, 0.1) || near(RIVER, x, z, 0.45) || Math.random() < 0.3) continue;
      treeAt.push([x, z, rand(0.6, 0.85)]); } }
  const crownG = new THREE.IcosahedronGeometry(0.085, 0); crownG.translate(0, 0.16, 0);
  const trunkGeo = new THREE.CylinderGeometry(0.012, 0.016, 0.1, 4); trunkGeo.translate(0, 0.05, 0);
  const treeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#4dff8a'), fog: false });
  const trunkMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#6fdca0').multiplyScalar(0.6), fog: false });
  const crowns = new THREE.InstancedMesh(crownG, treeMat, treeAt.length), trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeAt.length);
  treeAt.forEach(([x, z, k], i) => { m4.compose(v.set(x, TOP + 0.02, z), q.setFromEuler(new THREE.Euler(0, rand(0, 6), 0)), s.set(k, k * rand(0.9, 1.3), k)); crowns.setMatrixAt(i, m4); trunks.setMatrixAt(i, m4); });
  g.add(crowns, trunks);

  // ---- river with flowing current
  const riverU = { uTime: holoU.uTime, uA: { value: 0.6 }, uSp: { value: 0 } };
  let riverMesh;
  { const pos = [], uv = [], idx = [], W0 = 0.2;
    RIVER.forEach((p, i) => { const a = RIVER[Math.max(0, i - 1)], b = RIVER[Math.min(RIVER.length - 1, i + 1)];
      const tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz) || 1, nx = -tz / l, nz = tx / l;
      pos.push(p.x + nx * W0, 0, p.z + nz * W0, p.x - nx * W0, 0, p.z - nz * W0); uv.push(i / 12, 0, i / 12, 1);
      if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); } });
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
    riverMesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: riverU,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform float uTime, uA, uSp; varying vec2 vUv;
        void main(){ float bank = 1. - smoothstep(.0, .18, min(vUv.y, 1. - vUv.y));
          float flow = step(.75, fract(vUv.x*1.5 - uSp + sin(vUv.y*6.283)*.15)) * (1. - abs(vUv.y - .5)*1.6);
          gl_FragColor = vec4(vec3(.2, .65, 1.) * uA * (.35 + bank*1.2 + flow*.9), 1.); }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    riverMesh.position.y = TOP + 0.02; g.add(riverMesh); }

  // ---- elevated MRT loop: viaduct on piers, a train running round it
  const MRT_Y = TOP + 0.42;
  const trackPts = mrt.getSpacedPoints(200).map((p) => p.clone().setY(MRT_Y));
  const trackMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd27a').multiplyScalar(1.4), fog: false });
  g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(trackPts, true), 240, 0.028, 5, true), trackMat));
  const piers = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.018, 0.024, 0.4, 5).translate(0, 0.2, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color('#8fa8d8'), fog: false }), 36);
  for (let k = 0; k < 36; k++) { const p = mrt.getPointAt(k / 36); m4.compose(v.set(p.x, TOP + 0.02, p.z), q.identity(), s.set(1, 1, 1)); piers.setMatrixAt(k, m4); }
  g.add(piers);
  const trainMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff').multiplyScalar(2.2), fog: false });
  const train = [0, 1, 2, 3].map(() => { const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.07, 0.2), trainMat); g.add(c2); return c2; });
  const stations = [0.08, 0.42, 0.75].map((u) => { const p = mrt.getPointAt(u); const st = box(0.34, 0.04, 0.34, std('#e8eefc', { emissive: new THREE.Color('#9fb8ff'), emissiveIntensity: 0.4 }), p.x, MRT_Y - 0.05, p.z); g.add(st); return u; });

  // ---- IoT sensor pins on rooftops: pulsing rings
  const sensorCells = cells.filter((c) => c.h < 0.6 && c.r > 1.6).sort(() => Math.random() - 0.5).slice(0, 9);
  const pingMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const pins = sensorCells.map((c, i) => {
    const y0 = TOP + c.h + 0.02, pin = new THREE.Group(); pin.position.set(c.x, y0, c.z); g.add(pin);
    pin.add(cyl(0.008, 0.008, 0.28, new THREE.MeshBasicMaterial({ color: 0xdfe8ff }), 4, 0, 0.14, 0));
    const head = sphere(0.04, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), 0, 0.3, 0, 8); pin.add(head);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.06, 0.08, 24), pingMat.clone()); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; pin.add(ring);
    return { head, ring, ph: i * 0.37 };
  });

  // layer extras
  const water = new THREE.Mesh(new THREE.CircleGeometry(R - 0.1, 64), new THREE.MeshBasicMaterial({ color: new THREE.Color('#33a8ff').multiplyScalar(1.2), transparent: true, opacity: 0, depthWrite: false }));
  water.rotation.x = -Math.PI / 2; g.add(water);
  const scan = new THREE.Mesh(new THREE.PlaneGeometry(R * 2, 0.12), new THREE.MeshBasicMaterial({ color: new THREE.Color('#6a63ff').multiplyScalar(3), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
  scan.rotation.x = -Math.PI / 2; scan.position.y = TOP + 1.2; g.add(scan);
  const dots = particles(140, '#ffffff', 0.09); g.add(dots.pts);
  const dotT = Array.from({ length: 140 }, () => ({ lane: ((Math.random() * 3) | 0) - 1, axis: Math.random() < 0.5, t: Math.random(), sp: rand(0.05, 0.12) * (Math.random() < 0.5 ? -1 : 1) }));
  const netPts = tall.slice(0, 10).map((c) => new THREE.Vector3(c.x, TOP + c.h + 0.1, c.z));
  const netG = new THREE.BufferGeometry().setFromPoints(netPts.flatMap((p, i) => [p, netPts[(i + 3) % netPts.length]]));
  const net = new THREE.LineSegments(netG, new THREE.LineBasicMaterial({ color: new THREE.Color('#ffd23f').multiplyScalar(2.5), transparent: true, opacity: 0 })); g.add(net);
  const plume = particles(90, '#ff9a3c', 0.5); g.add(plume.pts);

  // HUD rings: one hugging the map, one on the plaza floor, one floating under the emblem
  const hud = hudTex();
  const hudRing = (size, y, op) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: hud, color: 0xffffff, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = y; g.add(m); return m; };
  const hudA = hudRing((R + 1.1) * 2, TOP + 0.45, 0.9);
  const ring = hudRing((R + 2.6) * 2, 0.04, 0.55); const ringMat = ring.material;
  const hudB = hudRing(3.4, TOP + 2.6, 0.75);
  const ringCore = new THREE.Mesh(new THREE.TorusGeometry(R + 2.25, 0.03, 6, 128), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false })); ringCore.rotation.x = Math.PI / 2; ringCore.position.y = 0.05; g.add(ringCore);
  // compass rose marks around the ring (N E S W)
  for (let k = 0; k < 4; k++) { const tri = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.9, 3), std(k === 0 ? '#ff4d5e' : '#ffffff')); tri.rotation.x = -Math.PI / 2; tri.rotation.z = -k * Math.PI / 2; const a = k * Math.PI / 2; tri.position.set(Math.sin(a) * (R + 2.7), 0.06, -Math.cos(a) * (R + 2.7)); tri.scale.y = 0.15; g.add(tri); }

  const emblem = new THREE.Group(); emblem.position.y = EMB_Y; g.add(emblem);
  const ER = 1.7;
  // Harper's mark in 3D: two satellites on crossed, tilted orbits, each rolling slowly as it flies.
  const gyro = new THREE.Group(); // was a spinning hoop; kept so the update loop stays unchanged
  const pin = new THREE.Group(); emblem.add(pin);
  const bodyM = std('#ffffff', { emissive: new THREE.Color('#dfe6ff'), emissiveIntensity: 0.5 }), panelM = neon('#5d8cff', 2.2), boomM = neon('#dfe6ff', 2);
  const orbit = (radius, tiltX, tiltZ, scale) => {
    const tilt = new THREE.Group(); tilt.rotation.set(tiltX, 0, tiltZ); pin.add(tilt);
    const spin = new THREE.Group(); tilt.add(spin);
    const sat = new THREE.Group(); sat.position.x = radius; sat.scale.setScalar(scale); spin.add(sat);
    // it flies along z; boom and solar panels reach out radially (x), so rolling about z turns them like a pinwheel
    const boom = cyl(0.018, 0.018, 1.5, boomM, 6); boom.rotation.z = Math.PI / 2;
    sat.add(box(0.34, 0.34, 0.42, bodyM), boom, box(0.6, 0.02, 0.3, panelM, 0.6, 0, 0), box(0.6, 0.02, 0.3, panelM, -0.6, 0, 0));
    return { spin, sat };
  };
  const satA = orbit(ER + 0.2, 0.35, 0.25, 1), satB = orbit(ER - 0.15, -0.45, -0.3, 0.85);
  satB.spin.rotation.y = Math.PI; // start on opposite sides
  const beamU = { uTime: { value: 0 }, uColor: { value: new THREE.Color() } };
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 0.2, 2.4, 48, 1, true), new THREE.ShaderMaterial({ uniforms: beamU,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform float uTime; uniform vec3 uColor; varying vec2 vUv;
      void main(){ float s = .5 + .5*sin(vUv.y*60. - uTime*4.); float v = pow(clamp(1. - vUv.y, 0., 1.), 1.6);
        float stripe = .5 + .5*sin(vUv.x*6.2832*24.);
        gl_FragColor = vec4(uColor * v * (.05 + .07*s) * (.6 + .4*stripe), 1.); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  beam.position.y = EMB_Y - 2.1; g.add(beam);
  const light = new THREE.PointLight(0xffffff, 30, 26, 1.6); light.position.y = 4; g.add(light);

  const cur = new THREE.Color(), col = new THREE.Color(), rc = new THREE.Color(), base0 = new THREE.Color('#5d78e6'), white = new THREE.Color(1, 1, 1);
  const PER = reduced ? 8 : 5;
  const state = { idx: 0, env: 0, color: cur };
  let lastIdx = -1;
  return {
    group: g, emblem, state, TOP,
    /** CSS gradient and value range for the map legend. */
    legend(i) { return { css: `linear-gradient(90deg, ${RAMPS[i].stops.map(([o, c]) => `${c} ${o * 100}%`).join(', ')})`, range: RAMPS[i].range }; },
    update(t, dt) {
      const k = t / PER, idx = Math.floor(k) % 7, f = k - Math.floor(k);
      const env = Math.pow(Math.sin(Math.PI * Math.min(f / 0.94, 1)), 2);
      const c = RAIN[idx]; cur.copy(c);
      ringMat.color.copy(c).lerp(white, 0.3).multiplyScalar(0.25 + env * 0.45);
      ringCore.material.color.copy(c).multiplyScalar(0.35 + env * 1.1);
      rimMat.color.copy(c).multiplyScalar(0.9 + env * 1.8);
      bandMat.color.copy(c).multiplyScalar(0.5 + env * 1.2);
      hudA.material.color.copy(c).lerp(white, 0.25).multiplyScalar(0.5 + env * 0.9);
      hudB.material.color.copy(c).lerp(white, 0.4).multiplyScalar(0.4 + env * 0.6);
      hudA.rotation.z = t * (reduced ? 0.02 : 0.08); hudB.rotation.z = -t * (reduced ? 0.04 : 0.22); ring.rotation.z = -t * 0.03;
      mapU.uTime.value = t * (reduced ? 0.3 : 1); mapU.uColor.value.copy(c); mapU.uEnv.value = env;
      beamU.uTime.value = t; beamU.uColor.value.copy(c).lerp(white, 0.35).multiplyScalar(1.4);
      gyro.rotation.x = t * (reduced ? 0.15 : 0.6);
      light.color.copy(c); light.intensity = 8 + env * 26;
      state.idx = idx; state.env = env;
      if (idx !== lastIdx) { lastIdx = idx; if (state.onLayer) state.onLayer(idx); }
      // colour the mini city by the active layer
      const hot = new THREE.Vector2(Math.sin(t * 0.3) * 2, Math.cos(t * 0.23) * 2);
      cells.forEach((cc, i) => {
        let w = 0;
        switch (idx) {
          case 0: w = Math.max(0, 1 - Math.hypot(cc.x - hot.x, cc.z - hot.y) / 4.5) * 0.7 + cc.h * 0.25; break; // heat island
          case 1: w = Math.max(0, 1 - Math.hypot(cc.x - (t * 0.6 % 12 - 6), cc.z - 1) / 3); break; // smog plume drifting
          case 2: w = cc.h > 0.4 ? 1 : 0.15; break;
          case 3: w = (Math.sin(cc.x * 1.3) * Math.cos(cc.z * 1.1) + 1) * 0.5 < 0.45 ? 1 : 0.1; break;
          case 4: { const d = cc.z - (1.5 - Math.sin(t) * 0.6); w = d > 0 ? Math.min(1, 0.2 + d * 0.35) : 0; break; } // deeper away from the flood edge
          case 5: w = Math.abs(cc.x - (((t * 1.6) % 12) - 6)) < 0.8 ? 1 : 0.25; break;
          default: w = Math.max(0, 1 - (Math.abs(cc.x) < Math.abs(cc.z) ? Math.abs(cc.x) : Math.abs(cc.z)) / 2.2); // crowding near streets
        }
        // dry buildings keep the neutral hologram blue; everything else takes its value's colour from the legend ramp
        col.copy(base0); if (idx !== 4 || w > 0) col.lerp(rampColor(idx, w, rc), 0.35 + env * 0.65);
        if (w > 0.6) col.multiplyScalar(1 + env * 0.5);
        minis.setColorAt(i, col);
      });
      minis.instanceColor.needsUpdate = true;
      // tower, scan slice, data streams, arcs
      holoU.uTime.value = t; holoU.uColor.value.copy(c).lerp(white, 0.45);
      towerU.uColor.value.copy(c).lerp(white, 0.6).multiplyScalar(1.1);
      edgeMat.color.copy(c).lerp(white, 0.55).multiplyScalar(1.6 + env * 1.2);
      bandM.color.copy(c).lerp(white, 0.3).multiplyScalar(1.8 + env * 1.4);
      const sk = (t / (reduced ? 10 : 6)) % 1, sh = TOP + sk * (T101H + 0.8);
      holoU.uScan.value = sh; slice.position.y = sh; slice.material.uniforms.uA.value = Math.sin(Math.PI * sk) * (reduced ? 0.2 : 0.45);
      beacon.visible = (t % 1.6) < 0.25;
      for (let i = 0; i < SP; i++) {
        const c0 = tall[(i / 8) | 0], l = ((t * (reduced ? 0.08 : 0.25) + (i % 8) / 8 + ((i / 8) | 0) * 0.37) % 1);
        streams.pos.set([c0.x + Math.sin(i * 3.7) * 0.05, TOP + c0.h + l * 1.4, c0.z + Math.cos(i * 5.1) * 0.05], i * 3);
        streams.sz[i] = 0.9 - l * 0.5; streams.al[i] = (1 - l) * (idx === 2 ? 0.9 : 0.4);
      }
      streams.mat.uniforms.uColor.value.copy(c).lerp(white, 0.5).multiplyScalar(1.5); streams.commit();
      arcs.forEach((u) => (u.uA.value = idx === 2 ? 0.5 + env : 0.35));
      // parks & trees light up on the Green layer, river swells on Flood, sensors ping on Network
      const greenK = idx === 3 ? env : 0, floodK = idx === 4 ? env : 0;
      parkU.uA.value = 0.45 + greenK * 1.2;
      treeMat.color.setRGB(0.3, 1, 0.54).multiplyScalar(0.75 + greenK * 1.6);
      riverU.uA.value = 0.55 + floodK * 1.1; riverU.uSp.value += dt * (0.5 + floodK * 2.5) * (reduced ? 0.3 : 1);
      riverMesh.position.y = TOP + 0.02 + floodK * 0.04;
      const tr = (t * (reduced ? 0.008 : 0.025)) % 1;
      train.forEach((c2, k) => { const u = (tr - k * 0.013 + 1) % 1, p = mrt.getPointAt(u), tg = mrt.getTangentAt(u);
        c2.position.set(p.x, MRT_Y + 0.06, p.z); c2.rotation.y = Math.atan2(tg.x, tg.z); });
      pins.forEach((p) => { const ph = ((t * 0.6 + p.ph) % 1); p.ring.scale.setScalar(1 + ph * 3.5);
        p.ring.material.opacity = (1 - ph) * (idx === 2 ? 0.6 + env * 0.4 : 0.45);
        p.ring.material.color.copy(c).lerp(white, 0.4); p.head.material.color.copy(c).lerp(white, 0.5).multiplyScalar(1.5 + Math.sin(t * 4 + p.ph * 9) * 0.5); });
      water.material.opacity = idx === 4 ? env * 0.45 : 0; water.position.y = TOP + 0.05 + env * 0.35;
      scan.material.opacity = idx === 5 ? env : 0; scan.position.x = ((t * 1.6) % 12) - 6; scan.rotation.z = Math.PI / 2;
      net.material.opacity = idx === 2 ? env : 0;
      // crowd dots run along the mini streets
      dotT.forEach((d, i) => {
        d.t += d.sp * dt * (reduced ? 0.3 : 1); if (d.t > 1) d.t -= 1; if (d.t < 0) d.t += 1;
        const along = (d.t * 2 - 1) * (R - 0.5), lane = (d.lane * 4 * cell);
        const x = d.axis ? along : lane, z = d.axis ? lane : along;
        const inside = Math.hypot(x, z) < R - 0.3;
        dots.pos.set([x, TOP + 0.1, z], i * 3); dots.sz[i] = 0.9; dots.al[i] = inside ? (idx === 6 ? 0.4 + env : 0.25) : 0;
      });
      dots.mat.uniforms.uColor.value.copy(idx === 6 ? c : white).multiplyScalar(1.6); dots.commit();
      for (let i = 0; i < 90; i++) {
        const l = ((t * 0.12 + i / 90) % 1);
        plume.pos.set([((t * 0.6) % 12) - 6 + Math.sin(i * 7.3) * 1.2 * l, TOP + 0.4 + l * 2.2, 1 + Math.cos(i * 3.1) * 1.4 * l], i * 3);
        plume.sz[i] = 1.2 + l * 2; plume.al[i] = idx === 1 ? env * (1 - l) * 0.5 : 0;
      }
      plume.commit();
      emblem.rotation.y = t * (reduced ? 0.1 : 0.4);
      { const k = reduced ? 0.2 : 1; // two orbits, opposite directions, each satellite rolling as it goes
        satA.spin.rotation.y = t * 0.75 * k; satB.spin.rotation.y = Math.PI - t * 0.55 * k;
        satA.sat.rotation.z = t * 0.9 * k; satB.sat.rotation.z = -t * 1.2 * k; }
      emblem.position.y = EMB_Y + Math.sin(t * 1.1) * (reduced ? 0.05 : 0.22);
    },
  };
}
export { RING };

let _hud;
/** Tick-marked HUD ring (white, tinted by material colour). */
function hudTex() {
  if (_hud) return _hud;
  const S = 1024, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d'), m = S / 2; x.translate(m, m); x.strokeStyle = '#fff'; x.fillStyle = '#fff';
  const arc = (r, w, a0, a1, al) => { x.globalAlpha = al; x.lineWidth = w; x.beginPath(); x.arc(0, 0, r, a0, a1); x.stroke(); };
  arc(m * 0.97, 3, 0, Math.PI * 2, 0.9);
  for (let i = 0; i < 4; i++) arc(m * 0.92, 7, i * Math.PI / 2 + 0.12, (i + 1) * Math.PI / 2 - 0.12, 0.7);
  for (let i = 0; i < 180; i++) { const a = (i / 180) * Math.PI * 2, L = i % 15 === 0 ? 0.07 : 0.025; x.globalAlpha = i % 15 === 0 ? 0.9 : 0.45;
    x.lineWidth = i % 15 === 0 ? 3 : 1.5; x.beginPath(); x.moveTo(Math.cos(a) * m * 0.88, Math.sin(a) * m * 0.88); x.lineTo(Math.cos(a) * m * (0.88 - L), Math.sin(a) * m * (0.88 - L)); x.stroke(); }
  for (let i = 0; i < 24; i++) arc(m * 0.76, 2, (i / 24) * Math.PI * 2, (i / 24 + 1 / 48) * Math.PI * 2, 0.5);
  _hud = new THREE.CanvasTexture(c); _hud.anisotropy = 4; return _hud;
}

/** Hologram building shader: lit window grid, fresnel rim, glowing edges and a LiDAR scan band. */
function holoMaterial(u, instanced) {
  return new THREE.ShaderMaterial({
    uniforms: u, defines: instanced ? { INST: 1 } : { TOWER: 1 },
    vertexShader: `uniform vec3 uColor; varying vec3 vCol, vN, vV; varying vec2 vUv; varying float vY; varying vec3 vL;
      void main(){ vUv = uv; vL = position;
        #ifdef INST
          vec4 wp = modelMatrix*instanceMatrix*vec4(position,1.); vCol = instanceColor; vN = normalize(mat3(modelMatrix*instanceMatrix)*normal);
        #else
          vec4 wp = modelMatrix*vec4(position,1.); vCol = uColor; vN = normalize(mat3(modelMatrix)*normal);
        #endif
        vY = wp.y; vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix*viewMatrix*wp; }`,
    fragmentShader: `uniform float uTime, uScan; uniform vec3 uColor; varying vec3 vCol, vN, vV; varying vec2 vUv; varying float vY; varying vec3 vL;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453); }
      void main(){
        vec3 n = normalize(vN); float top = step(.5, n.y);
        #ifdef TOWER
          float ux = fract(vUv.x*4.); float colC = vUv.x*4.*7.;
        #else
          float ux = vUv.x; float colC = (abs(n.x) > .5 ? vL.z : vL.x)*7. + .5;
        #endif
        float e = min(min(ux, 1.-ux), min(vUv.y, 1.-vUv.y));
        float edge = (1. - smoothstep(0., .06, e)) * (1. - top*.5);
        float fl = vY*26.;
        float win = step(.42, fract(fl)) * step(.3, fract(colC)) * (1. - top);
        float id = hash(floor(vec2(colC, fl)) + floor(vCol.xy*40.));
        float lit = step(.38, fract(id*7.3 + floor(uTime*.25 + id*9.)*.31));
        float fres = pow(1. - abs(dot(n, normalize(vV))), 2.2);
        float scan = exp(-pow((vY - uScan)*9., 2.));
        vec3 body = vec3(.015,.03,.08) + vCol*.08;
        vec3 col = body + vCol*(win*lit*.75 + fres*.8 + edge*1.1 + top*.45) + mix(vCol, vec3(1.), .5)*scan*1.4;
        gl_FragColor = vec4(col, 1.); }`,
  });
}
