import * as THREE from 'three';
import { G } from './config.js';
import { std, sphere, cyl, box, particles, rand } from './util.js';
import { inFunpark } from './funpark.js';
import { onDeck } from './fuji.js';
import { onTransit } from './transit.js';

const C = (h) => new THREE.Color(h);

/**
 * Greenery that softens the grid:
 *  - a pocket garden on the corners of every lab block (small tree, bushes, flower beds)
 *  - a wooded greenbelt park ringing the campus with a pond, a winding path, benches and fireflies at night
 * `avoid` = existing street-tree positions to keep clear of.
 */
export function buildParks(scene, avoid, state, reduced) {
  const ups = [];
  const trees = [];   // {x, z, s, kind}
  const bushes = [];  // {x, z, s, col}
  const flowers = []; // {x, z, col}
  const clear = (x, z, d) => avoid.every((p) => Math.hypot(p.x - x, p.z - z) > d) && trees.every((p) => Math.hypot(p.x - x, p.z - z) > d * 0.8);
  const FLOWER = ['#ff8fb8', '#ffd23f', '#ffffff', '#c39bff', '#ff9a3c'];
  const BUSH = ['#3f9f55', '#4fb15e', '#5fbf62', '#378f4f'];

  // ---------- pocket gardens on the lab blocks ----------
  for (let gx = -1; gx <= 1; gx++) for (let gz = -1; gz <= 1; gz++) {
    if (!gx && !gz) continue; // plaza
    const cx = gx * G, cz = gz * G;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      // the corner facing the plaza carries the walking route / data conduit — leave it open
      if ((gx && sx === -Math.sign(gx)) && (gz && sz === -Math.sign(gz))) continue;
      const x = cx + sx * 6.9, z = cz + sz * 6.9;
      if (clear(x, z, 1.7)) trees.push({ x, z, s: rand(0.55, 0.7), kind: Math.random() < 0.35 ? 'blossom' : 'round' });
      // everything stays in the corner square 6.3–8.4 from the block centre, clear of the lab floor (even the 45°-turned ones)
      const inCorner = () => [cx + sx * rand(6.3, 8.4), cz + sz * rand(6.3, 8.4)];
      for (let k = 0; k < 3; k++) { const [bx, bz] = inCorner(); if (Math.hypot(bx - x, bz - z) > 0.7) bushes.push({ x: bx, z: bz, s: rand(0.3, 0.45), col: BUSH[k % BUSH.length] }); }
      const fc = FLOWER[(Math.random() * FLOWER.length) | 0];
      for (let k = 0; k < 14; k++) { const [fx, fz] = inCorner(); flowers.push({ x: fx, z: fz, col: Math.random() < 0.8 ? fc : '#ffffff' }); }
    }
  }

  // ---------- greenbelt park ----------
  const IN = 47, OUT = 80;
  const lawn = new THREE.Mesh(new THREE.RingGeometry(44.5, OUT + 4, 96, 1), std('#86c46e'));
  lawn.rotation.x = -Math.PI / 2; lawn.position.y = -0.02; lawn.receiveShadow = true; scene.add(lawn);
  // pond (organic blob) on the west side
  const POND = new THREE.Vector2(-68, 6);
  const pondShape = (sc) => {
    const sh = new THREE.Shape(), n = 48;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2, r = (7.5 + Math.sin(a * 2) * 1.6 + Math.cos(a * 3) * 0.9) * sc;
      const x = Math.cos(a) * r * 0.75, y = Math.sin(a) * r * 1.25;
      i ? sh.lineTo(x, y) : sh.moveTo(x, y);
    }
    return sh;
  };
  const shore = new THREE.Mesh(new THREE.ShapeGeometry(pondShape(1.12), 48), std('#d9c89a'));
  shore.rotation.x = -Math.PI / 2; shore.position.set(POND.x, 0.0, POND.y); scene.add(shore);
  const waterU = { uTime: { value: 0 }, uDay: { value: 1 } };
  const water = new THREE.Mesh(new THREE.ShapeGeometry(pondShape(1), 48), new THREE.ShaderMaterial({ uniforms: waterU,
    vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform float uTime, uDay; varying vec2 vP;
      void main(){ float w = sin(vP.x*1.7 + uTime*1.3)*sin(vP.y*1.3 - uTime*.9) + sin((vP.x + vP.y)*2.6 + uTime*2.)*.5;
        vec3 deep = mix(vec3(.05,.1,.25), vec3(.2,.55,.8), uDay), hi = mix(vec3(.35,.4,.8), vec3(.85,.97,1.), uDay);
        gl_FragColor = vec4(mix(deep, hi, smoothstep(.9, 1.4, w)*.7), 1.); }` }));
  water.rotation.x = -Math.PI / 2; water.position.set(POND.x, 0.03, POND.y); scene.add(water);
  const padM = std('#4fb15e');
  for (let i = 0; i < 9; i++) { const p = new THREE.Mesh(new THREE.CircleGeometry(rand(0.35, 0.6), 14, 0.3, Math.PI * 2 - 0.3), padM); p.rotation.x = -Math.PI / 2; p.rotation.z = rand(0, 6); p.position.set(POND.x + rand(-4, 4), 0.05, POND.y + rand(-7, 7)); scene.add(p); }
  // small arched wooden bridge across the pond's waist
  { const wood = std('#b07a4a'), bridge = new THREE.Group(); bridge.position.set(POND.x, 0, POND.y); scene.add(bridge);
    for (let i = -6; i <= 6; i++) { const x = i * 0.55, y = 0.55 * Math.cos((i / 6) * Math.PI / 2); bridge.add(box(0.5, 0.08, 1.6, wood, x, y + 0.1, 0)); }
    for (const s of [-1, 1]) for (let i = -6; i <= 6; i += 3) bridge.add(cyl(0.05, 0.05, 0.7, wood, 6, i * 0.55, 0.45 + 0.55 * Math.cos((i / 6) * Math.PI / 2), s * 0.75)); }
  const onPond = (x, z, m = 1.5) => { const dx = (x - POND.x) / 0.75, dz = (z - POND.y) / 1.25; return Math.hypot(dx, dz) < 10 + m; };

  // winding footpath loop
  // rounded-square loop (superellipse) so it stays outside the campus corners, with a gentle meander
  const pathR = (a) => 54 / Math.pow(Math.pow(Math.abs(Math.sin(a)), 4) + Math.pow(Math.abs(Math.cos(a)), 4), 0.25) + Math.sin(a * 6) * 1.4 + Math.cos(a * 10) * 0.6;
  { const n = 360, w = 1.1, pos = [], idx = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2, r = pathR(a);
      pos.push(Math.sin(a) * (r - w), 0.015, Math.cos(a) * (r - w), Math.sin(a) * (r + w), 0.015, Math.cos(a) * (r + w));
      if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
    const path = new THREE.Mesh(geo, std('#e8dcc0', { side: THREE.DoubleSide })); path.receiveShadow = true; scene.add(path); }
  const onPath = (x, z, m = 2.2) => { const a = Math.atan2(x, z); return Math.abs(Math.hypot(x, z) - pathR(a)) < m; };
  const onRoad = (x, z) => [-84, 84].some((p) => Math.abs(x - p) < 5 || Math.abs(z - p) < 5);
  // benches + lamps along the path
  const benchM = std('#b07a4a'), legM = std('#4a5068'), lampM = new THREE.MeshBasicMaterial({ color: C('#ffe2a8') });
  const parkLamps = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + 0.1, r = pathR(a) + 2.0, x = Math.sin(a) * r, z = Math.cos(a) * r;
    if (onPond(x, z, 0) || onDeck(x, z, 1) || onTransit(x, z, -0.2)) continue;
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = a + Math.PI; scene.add(g);
    if (i % 2) { g.add(box(1.8, 0.1, 0.55, benchM, 0, 0.5, 0), box(1.8, 0.45, 0.08, benchM, 0, 0.82, -0.25), box(0.08, 0.5, 0.5, legM, -0.8, 0.25, 0), box(0.08, 0.5, 0.5, legM, 0.8, 0.25, 0)); }
    else { g.add(cyl(0.06, 0.08, 3.0, legM, 6, 0, 1.5, 0)); const h = sphere(0.2, lampM, 0, 3.1, 0, 10); g.add(h); parkLamps.push(h); }
  }

  // woodland: scattered trees with clearings, denser toward the outside
  let tries = 0;
  while (trees.length < 440 && tries++ < 8000) {
    const a = rand(0, Math.PI * 2), r = IN + Math.pow(Math.random(), 0.7) * (OUT + 8 - IN);
    const x = Math.sin(a) * r, z = Math.cos(a) * r;
    if (Math.max(Math.abs(x), Math.abs(z)) < 46.5 || onPath(x, z) || onPond(x, z) || onRoad(x, z) || inFunpark(x, z) || onDeck(x, z, 2) || onTransit(x, z, 0.9)) continue;
    if (Math.sin(a * 7) + Math.cos(r * 0.35) > 1.1) continue; // meadow clearings
    if (!clear(x, z, 2.1)) continue;
    const near = Math.abs(a - Math.PI * 0.25) < 0.5 || Math.abs(a - Math.PI * 1.2) < 0.4; // two cherry groves
    const kind = near && Math.random() < 0.8 ? 'blossom' : r > 66 && Math.random() < 0.45 ? 'pine' : 'round';
    trees.push({ x, z, s: rand(0.8, 1.35) * (kind === 'pine' ? 1.15 : 1), kind });
    if (Math.random() < 0.4 && !inFunpark(x, z, 1.6) && !onDeck(x, z, 3) && !onTransit(x, z, 2.4)) bushes.push({ x: x + rand(-1.6, 1.6), z: z + rand(-1.6, 1.6), s: rand(0.5, 0.85), col: BUSH[(Math.random() * 4) | 0] });
  }
  // flower meadows beside the path
  for (let i = 0; i < 900; i++) {
    const a = rand(0, Math.PI * 2), r = pathR(a) + (Math.random() < 0.5 ? -1 : 1) * rand(1.5, 4.5), x = Math.sin(a) * r, z = Math.cos(a) * r;
    if (Math.max(Math.abs(x), Math.abs(z)) < 45.5 || onPond(x, z, 0.5) || onRoad(x, z) || inFunpark(x, z) || onDeck(x, z) || onTransit(x, z, -1.6) || Math.sin(a * 11) < 0.2) continue;
    flowers.push({ x, z, col: FLOWER[((a * 9) | 0) % FLOWER.length] });
  }

  // ---------- instanced meshes ----------
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const put = (mesh, i, x, y, z, sx, sy, sz, rot = rand(0, 6)) => { m4.compose(v.set(x, y, z), q.setFromEuler(e.set(0, rot, 0)), sc.set(sx, sy, sz)); mesh.setMatrixAt(i, m4); };
  const KIND = {
    round:   { crown: new THREE.IcosahedronGeometry(1, 1).translate(0, 2.3, 0), cols: ['#4fbf5a', '#3faa6a', '#6fcf55', '#2f9f5f', '#8ad66a'] },
    blossom: { crown: new THREE.IcosahedronGeometry(1.05, 1).translate(0, 2.3, 0), cols: ['#ffb3d1', '#ff9fc8', '#ffc9de', '#ffd6e8'] },
    pine:    { crown: new THREE.ConeGeometry(1.0, 2.8, 7).translate(0, 2.6, 0), cols: ['#2f8a5a', '#2a7a52', '#3b9a62'] },
  };
  const trunkG = new THREE.CylinderGeometry(0.14, 0.2, 1.5, 6).translate(0, 0.75, 0);
  const trunks = new THREE.InstancedMesh(trunkG, std('#8a5a3a'), trees.length);
  trees.forEach((t, i) => put(trunks, i, t.x, 0, t.z, t.s, t.s, t.s));
  trunks.castShadow = true; scene.add(trunks);
  for (const k of Object.keys(KIND)) {
    const list = trees.filter((t) => t.kind === k); if (!list.length) continue;
    const m = new THREE.InstancedMesh(KIND[k].crown, std('#ffffff'), list.length);
    list.forEach((t, i) => { put(m, i, t.x, 0, t.z, t.s, t.s * rand(0.9, 1.2), t.s); m.setColorAt(i, C(KIND[k].cols[i % KIND[k].cols.length])); });
    m.castShadow = true; scene.add(m);
  }
  const bushM = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), std('#ffffff'), bushes.length);
  bushes.forEach((b, i) => { put(bushM, i, b.x, b.s * 0.55, b.z, b.s * 1.2, b.s, b.s * 1.2); bushM.setColorAt(i, C(b.col)); });
  bushM.castShadow = true; scene.add(bushM);
  const flM = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 6, 4), new THREE.MeshToonMaterial({ color: 0xffffff }), flowers.length);
  flowers.forEach((f, i) => { put(flM, i, f.x, 0.12, f.z, 1, 0.8, 1); flM.setColorAt(i, C(f.col)); });
  scene.add(flM);

  // fireflies over the meadows & pond after dark
  const FN = reduced ? 60 : 160, ff = particles(FN, '#d8ff7a', 0.12); scene.add(ff.pts);
  const fly = Array.from({ length: FN }, (_, i) => { const a = rand(0, Math.PI * 2), r = i < 40 ? 0 : pathR(a) + rand(-6, 6);
    return i < 40 ? { x: POND.x + rand(-7, 7), z: POND.y + rand(-10, 10), ph: rand(0, 6) } : { x: Math.sin(a) * r, z: Math.cos(a) * r, ph: rand(0, 6) }; });
  const lampOn = C('#ffe2a8'), lampOff = C('#8a8a7a');
  ups.push((t, dt) => {
    waterU.uTime.value = t * (reduced ? 0.3 : 1); waterU.uDay.value = state.day;
    const n = state.night;
    lampM.color.copy(lampOff).lerp(lampOn.clone().multiplyScalar(2.2), n);
    if (n < 0.05) { ff.pts.visible = false; return; }
    ff.pts.visible = true;
    fly.forEach((f, i) => {
      const k = reduced ? 0.3 : 1;
      ff.pos.set([f.x + Math.sin(t * 0.4 * k + f.ph) * 1.5, 0.6 + Math.sin(t * 0.9 * k + f.ph * 2) * 0.4 + 0.4, f.z + Math.cos(t * 0.33 * k + f.ph) * 1.5], i * 3);
      ff.sz[i] = 1; ff.al[i] = n * Math.max(0, Math.sin(t * 2.2 * k + f.ph * 3)) ;
    });
    ff.commit();
  });
  return { ups };
}
