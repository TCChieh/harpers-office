import * as THREE from 'three';
import { std, box, cyl, neon, textSign } from './util.js';

// A snow-capped Mt Fuji on the far horizon, behind the city (−z, the side the camera looks toward).
// It sits beyond the fog on purpose and does its own aerial perspective, so it reads as a distant
// silhouette at any hour: blue-grey with a white cap by day, alpenglow pink at dusk, a dark shape
// with a faint moonlit cap at night.
const H = 190;          // summit height
const R = 560;          // base radius: wide, concave flanks are what make it read as Fuji
export const FUJI_POS = new THREE.Vector3(-150, 0, -690);

/** Angle (radians) between a ground point and Fuji, as seen from the default camera spot. Used to clear the view. */
export function fujiViewAngle(x, z) {
  const a = Math.atan2(x, z - 128), f = Math.atan2(FUJI_POS.x, FUJI_POS.z - 128);
  return Math.abs(((a - f + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
}

const TINT = {
  day: new THREE.Color(0.93, 0.96, 1.0),
  dusk: new THREE.Color(1.0, 0.74, 0.72),
  night: new THREE.Color(0.2, 0.24, 0.42),
};

// Fuji's profile: a broad, truncated summit, ~37° upper slopes easing into long concave skirts.
// Height falls off as (1 - d)^2 from the summit edge, so the slope is steepest at the top but never vertical —
// a (1 - y)^p radius instead gives near-vertical walls up there, which reads as a bulging nub.
const R_TOP = 0.09 * R; // half-width of the flat summit
function profile() {
  const pts = [];
  const N = 64;
  for (let i = N; i >= 0; i--) {
    const d = Math.pow(i / N, 1.4);                      // 0 = summit edge, 1 = foot (denser samples up top)
    pts.push(new THREE.Vector2(R_TOP + d * (R - R_TOP), H * Math.pow(1 - d, 2)));
  }
  pts.push(new THREE.Vector2(R_TOP * 0.75, H * 0.985)); // crater lip, just below the rim
  pts.push(new THREE.Vector2(0.001, H * 0.975));        // crater floor
  return pts;
}

export function buildFuji(scene) {
  const geo = new THREE.LatheGeometry(profile(), 160);
  { // a slightly uneven summit rim (the real one has several low peaks), so the top isn't a machined disc
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i); if (y < H * 0.9) continue;
      const a = Math.atan2(p.getZ(i), p.getX(i)), w = (y - H * 0.9) / (H * 0.1);
      p.setY(i, y + w * (1.6 * Math.sin(a * 5 + 0.7) + 1.0 * Math.sin(a * 9 + 2.1)));
    }
  }
  geo.computeVertexNormals();

  // Snow line varies around the cone, with gullies that carry snow further down.
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  const rock = new THREE.Color('#5f6d8e'), rockDark = new THREE.Color('#4a5677'), snow = new THREE.Color('#f2f6ff');
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i) / H, z = pos.getZ(i);
    const a = Math.atan2(z, x);
    const gully = Math.pow(Math.max(0, Math.sin(a * 23 + Math.sin(a * 7) * 1.3)), 6);   // narrow streaks
    const line = 0.6 + 0.05 * Math.sin(a * 3 + 0.8) + 0.03 * Math.sin(a * 11) - 0.2 * gully;
    const s = THREE.MathUtils.smoothstep(y, line - 0.015, line + 0.015);
    c.copy(rockDark).lerp(rock, Math.min(1, y * 1.6)).lerp(snow, s);
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

  const mat = new THREE.ShaderMaterial({
    vertexColors: true, fog: false,
    uniforms: { uTint: { value: TINT.day.clone() }, uHaze: { value: new THREE.Color() }, uSun: { value: new THREE.Vector3(0, 1, 0) } },
    vertexShader: `varying vec3 vCol; varying vec3 vN; varying float vH;
      void main(){ vCol = color; vN = normalize(mat3(modelMatrix) * normal); vH = position.y / ${H.toFixed(1)};
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform vec3 uTint, uHaze, uSun; varying vec3 vCol; varying vec3 vN; varying float vH;
      void main(){
        float lit = .6 + .45 * max(dot(normalize(vN), normalize(uSun)), 0.);
        vec3 c = vCol * uTint * lit;
        float haze = 1. - smoothstep(0., .5, vH);          // the foot dissolves into the horizon haze
        c = mix(c, uHaze, .2 + .7 * haze);
        gl_FragColor = vec4(c, 1.); }`,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(FUJI_POS);
  mesh.rotation.y = 0.6;
  mesh.frustumCulled = false;
  scene.add(mesh);

  /** s = timeOfDay() state, haze = current fog colour, sunDir = sun position. */
  const update = (s, haze, sunDir) => {
    const t = mat.uniforms.uTint.value;
    t.copy(TINT.night).lerp(TINT.day, s.day).lerp(TINT.dusk, s.dusk * 0.8);
    mat.uniforms.uHaze.value.copy(haze);
    mat.uniforms.uSun.value.copy(sunDir).normalize();
  };
  return { mesh, update };
}

// ---------- Fuji viewing deck ----------
// A small raised pavilion in the greenbelt, on the line from the campus to Fuji, so people notice the mountain.
const DECK_A = Math.atan2(FUJI_POS.x, FUJI_POS.z);
export const DECK = { x: Math.sin(DECK_A) * 65, z: Math.cos(DECK_A) * 65 };
/** True if (x, z) is on the deck or its stair — parks.js keeps trees and flowers off it. */
export function onDeck(x, z, m = 0) {
  const dx = x - DECK.x, dz = z - DECK.z, c = Math.cos(DECK.yaw), s = Math.sin(DECK.yaw);
  const lx = dx * c - dz * s, lz = dx * s + dz * c; // into deck space (+z = toward Fuji)
  return Math.abs(lx) < 5 + m && lz > -10 - m && lz < 4.5 + m;
}
DECK.yaw = Math.atan2(FUJI_POS.x - DECK.x, FUJI_POS.z - DECK.z);

export function buildDeck(scene) {
  const g = new THREE.Group(); g.position.set(DECK.x, 0, DECK.z); g.rotation.y = DECK.yaw; scene.add(g);
  const wood = std('#b07a4a'), dark = std('#6e4a32'), roofM = std('#c0504d'), metal = std('#4a5068');
  const FL = 4; // floor height
  for (const x of [-3.2, 3.2]) for (const z of [-2.3, 2.3]) {
    g.add(box(0.35, FL, 0.35, dark, x, FL / 2, z));            // legs
    g.add(box(0.22, 2.7, 0.22, wood, x, FL + 1.45, z));         // roof posts
  }
  g.add(box(7.4, 0.3, 5.2, wood, 0, FL, 0));                    // floor
  for (const [x, z] of [[-3.2, 0], [3.2, 0]]) g.add(box(0.12, 0.12, 4.6, dark, x, FL - 1.4, z)); // braces
  // railing on three sides (the back is open to the stair)
  const rail = (w, d, x, z) => { g.add(box(w, 0.1, d, wood, x, FL + 1.05, z), box(w, 0.08, d, wood, x, FL + 0.55, z)); };
  rail(7.2, 0.1, 0, 2.55); rail(0.1, 5.1, -3.65, 0); rail(0.1, 5.1, 3.65, 0);
  const glow = neon('#ffe2a8', 1.4);
  g.add(box(7.2, 0.05, 0.05, glow, 0, FL + 1.13, 2.55));
  for (let i = -3; i <= 3; i++) g.add(box(0.08, 1.05, 0.08, dark, i * 1.1, FL + 0.55, 2.55));
  // hipped roof
  const roof = new THREE.Mesh(new THREE.ConeGeometry(5.4, 1.6, 4, 1), roofM);
  roof.rotation.y = Math.PI / 4; roof.scale.set(1.08, 1, 0.78); roof.position.y = FL + 3.55; g.add(roof);
  // stair down the back, toward the park path
  for (let i = 0; i < 10; i++) g.add(box(1.8, 0.16, 0.62, wood, 1.6, FL - 0.4 * (i + 1) + 0.2, -2.9 - i * 0.6));
  for (const x of [0.65, 2.55]) {
    const s = box(0.1, 0.1, 7.2, wood, x, FL / 2 + 0.4, -5.6); s.rotation.x = -Math.atan2(4, 6); g.add(s);
  }
  // coin binoculars aimed at the summit
  for (const x of [-1.6, 1.6]) {
    g.add(cyl(0.07, 0.1, 1.1, metal, 8, x, FL + 0.7, 1.9));
    const scope = new THREE.Group(); scope.position.set(x, FL + 1.35, 1.95); scope.rotation.x = -0.2; g.add(scope);
    scope.add(box(0.5, 0.32, 0.45, std('#33a8ff'), 0, 0, 0));
    for (const s of [-0.13, 0.13]) { const t = cyl(0.09, 0.11, 0.35, metal, 10, s, 0, 0.3); t.rotation.x = Math.PI / 2; scope.add(t); }
  }
  // sign over the roof, readable from the city
  const sign = textSign('富士山展望台 · Fuji View', '#ff9fc8', 6.6, 1.0, { light: true, scale: 0.5 });
  sign.mesh.position.set(0, FL + 5.3, 0); g.add(sign.mesh);
  g.traverse((o) => { if (o.isMesh && o.material !== sign.mesh.children[0].material) o.castShadow = true; });
  return g;
}
