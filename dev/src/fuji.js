import * as THREE from 'three';

// A snow-capped Mt Fuji on the far horizon, behind the city (−z, the side the camera looks toward).
// It sits beyond the fog on purpose and does its own aerial perspective, so it reads as a distant
// silhouette at any hour: blue-grey with a white cap by day, alpenglow pink at dusk, a dark shape
// with a faint moonlit cap at night.
const H = 200;          // summit height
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

// Fuji's profile: steep near the top, flaring out into long concave slopes, a shallow crater on top.
function profile() {
  const pts = [];
  const N = 56;
  for (let i = 0; i <= N; i++) {
    const y = i / N;                                     // 0 = base, 1 = crater rim
    const r = Math.pow(1 - y, 1.75) * 0.93 + 0.07;       // concave flanks
    pts.push(new THREE.Vector2(r * R, y * H));
  }
  pts.push(new THREE.Vector2(0.045 * R, H * 0.975));     // crater wall
  pts.push(new THREE.Vector2(0.001, H * 0.965));         // crater floor
  return pts;
}

export function buildFuji(scene) {
  const geo = new THREE.LatheGeometry(profile(), 160);
  geo.computeVertexNormals();

  // Snow line varies around the cone, with gullies that carry snow further down.
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  const rock = new THREE.Color('#5f6d8e'), rockDark = new THREE.Color('#4a5677'), snow = new THREE.Color('#f2f6ff');
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i) / H, z = pos.getZ(i);
    const a = Math.atan2(z, x);
    const gully = Math.pow(Math.max(0, Math.sin(a * 23 + Math.sin(a * 7) * 1.3)), 6);   // narrow streaks
    const line = 0.66 + 0.05 * Math.sin(a * 3 + 0.8) + 0.03 * Math.sin(a * 11) - 0.2 * gully;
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
