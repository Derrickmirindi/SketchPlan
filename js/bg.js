// Background motion: "ink in space". Hand-drawn houses float in depth; each one draws itself stroke by stroke,
// its lines boil like frame-by-frame animation, holds, fades and is redrawn elsewhere. Graphite dust drifts up.
// The pointer tilts the camera and scrolling dollies through the field. After an analysis, the user's own drawing
// (the outlines of the detected parts) is drawn into the field in red and joins the drift.
import * as THREE from "three";

const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
let renderer, scene, camera, clock, houses = [], dust, target = { x: 0, y: 0 }, cur = { x: 0, y: 0 }, running = true;
const INK = new THREE.Color("#111315"), RED = new THREE.Color("#c8102e");

const vert = /* glsl */`
  attribute float p; attribute float seed;
  uniform float uTime, uBoil;
  varying float vP;
  float h(float n) { return fract(sin(n) * 43758.5453); }
  void main() {
    vP = p;
    float f = floor(uTime * 8.0);                       // 8 drawings per second, like hand animation on twos
    vec3 j = vec3(h(seed + f) - 0.5, h(seed * 1.7 + f) - 0.5, 0.0) * uBoil;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position + j, 1.0);
  }`;
const frag = /* glsl */`
  uniform vec3 uColor; uniform float uDraw, uAlpha;
  varying float vP;
  void main() {
    if (vP > uDraw) discard;
    float tip = smoothstep(uDraw - 0.015, uDraw, vP);    // the freshest ink is darker, like a wet pen tip
    gl_FragColor = vec4(uColor, uAlpha * (0.75 + 0.6 * tip));
  }`;

// A wobbly polyline from control points: densified, jittered like a hand, returned as [x, y] points.
function hand(pts, rnd, amp = 0.012, closed = false) {
  const P = closed ? [...pts, pts[0]] : pts, out = [];
  for (let i = 0; i < P.length - 1; i++) {
    const [x1, y1] = P[i], [x2, y2] = P[i + 1], L = Math.hypot(x2 - x1, y2 - y1), n = Math.max(2, Math.ceil(L / 0.03));
    for (let k = 0; k < n; k++) { const t = k / n; out.push([x1 + (x2 - x1) * t + (rnd() - 0.5) * amp, y1 + (y2 - y1) * t + (rnd() - 0.5) * amp]); }
  }
  out.push(P[P.length - 1]);
  return out;
}
const ellipse = (cx, cy, rx, ry, n = 18) => Array.from({ length: n }, (_, i) => [cx + rx * Math.cos(2 * Math.PI * i / n), cy + ry * Math.sin(2 * Math.PI * i / n)]);
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// A child-like house: walls, a roof (gable or flat-topped), door with handle, windows with panes, chimney, sometimes a sun or cloud.
function sketchHouse(seed) {
  const r = mulberry(seed), strokes = [], w = 0.8 + r() * 0.5, h = 0.55 + r() * 0.35, x0 = -w / 2, y0 = -0.6;
  strokes.push(hand([[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]], r, 0.012, true));
  const rh = 0.35 + r() * 0.3, ov = 0.06 + r() * 0.08;
  if (r() < 0.75) strokes.push(hand([[x0 - ov, y0 + h], [0, y0 + h + rh], [x0 + w + ov, y0 + h]], r));
  else strokes.push(hand([[x0 - ov, y0 + h], [x0 + w * 0.2, y0 + h + rh], [x0 + w * 0.8, y0 + h + rh], [x0 + w + ov, y0 + h]], r));
  const dw = 0.16 + r() * 0.06, dh = h * (0.5 + r() * 0.15), dx = x0 + w * (0.2 + r() * 0.5);
  strokes.push(hand([[dx, y0], [dx, y0 + dh], [dx + dw, y0 + dh], [dx + dw, y0]], r));
  strokes.push(hand(ellipse(dx + dw * 0.78, y0 + dh * 0.5, 0.012, 0.012, 8), r, 0.004, true));
  const nw = 1 + Math.floor(r() * 3);
  for (let k = 0; k < nw; k++) {
    const ww = 0.14 + r() * 0.05, wx = x0 + 0.06 + k * (w - 0.12) / nw + r() * 0.04, wy = y0 + h * (0.55 + r() * 0.15);
    if (wx + ww > dx - 0.02 && wx < dx + dw + 0.02) continue;
    strokes.push(hand([[wx, wy], [wx + ww, wy], [wx + ww, wy + ww], [wx, wy + ww]], r, 0.008, true));
    strokes.push(hand([[wx + ww / 2, wy], [wx + ww / 2, wy + ww]], r, 0.006));
    strokes.push(hand([[wx, wy + ww / 2], [wx + ww, wy + ww / 2]], r, 0.006));
  }
  if (r() < 0.8) { const cx = x0 + w * (0.62 + r() * 0.15); strokes.push(hand([[cx, y0 + h + rh * 0.35], [cx, y0 + h + rh * 0.95], [cx + 0.1, y0 + h + rh * 0.95], [cx + 0.1, y0 + h + rh * 0.2]], r)); }
  if (r() < 0.5) { const sx = x0 + w + 0.35, sy = y0 + h + rh + 0.15; strokes.push(hand(ellipse(sx, sy, 0.1, 0.1), r, 0.01, true));
    for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; strokes.push(hand([[sx + 0.14 * Math.cos(a), sy + 0.14 * Math.sin(a)], [sx + 0.22 * Math.cos(a), sy + 0.22 * Math.sin(a)]], r, 0.006)); } }
  else if (r() < 0.6) { const cx = x0 - 0.2, cy = y0 + h + rh + 0.2; strokes.push(hand([...ellipse(cx, cy, 0.12, 0.06, 10).slice(5), ...ellipse(cx + 0.15, cy + 0.02, 0.12, 0.08, 10).slice(5)], r, 0.01)); }
  return strokes;
}

function makeLines(strokes, color, alpha, boil) {
  let total = 0; for (const s of strokes) for (let i = 1; i < s.length; i++) total += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
  const pos = [], p = [], seed = []; let acc = 0, sd = Math.random() * 100;
  for (const s of strokes) {
    sd += 13.1;
    for (let i = 1; i < s.length; i++) {
      const L = Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
      pos.push(s[i - 1][0], s[i - 1][1], 0, s[i][0], s[i][1], 0); p.push(acc / total, (acc + L) / total); acc += L;
      seed.push(sd + i * 0.37, sd + (i + 1) * 0.37);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("p", new THREE.Float32BufferAttribute(p, 1));
  g.setAttribute("seed", new THREE.Float32BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uBoil: { value: boil }, uColor: { value: color.clone() }, uDraw: { value: reduce ? 1 : 0 }, uAlpha: { value: alpha } } });
  return new THREE.LineSegments(g, mat);
}

function place(o, near) {
  const z = near ? -2.5 : -4 - Math.random() * 14;
  o.position.set((Math.random() - 0.5) * 16, (Math.random() - 0.5) * 8, z);
  o.rotation.set((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 0.25);
  const s = 0.9 + Math.random() * 1.4; o.scale.set(s, s, s);
}

export function initBackground(el) {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  el.appendChild(renderer.domElement);
  scene = new THREE.Scene(); scene.fog = new THREE.Fog(0xffffff, 6, 22);
  camera = new THREE.PerspectiveCamera(55, 1, 0.1, 60); camera.position.set(0, 0, 4);
  clock = new THREE.Clock();
  for (let i = 0; i < 18; i++) {
    const red = i % 6 === 0, o = makeLines(sketchHouse(1000 + i * 7919), red ? RED : INK, red ? 0.55 : 0.42, 0.006);
    o.userData = { period: 11 + Math.random() * 7, phase: Math.random() * 20, spin: (Math.random() - 0.5) * 0.08, drift: 0.05 + Math.random() * 0.08 };
    place(o); houses.push(o); scene.add(o);
  }
  const N = 700, dp = new Float32Array(3 * N);
  for (let i = 0; i < N; i++) { dp[3 * i] = (Math.random() - 0.5) * 22; dp[3 * i + 1] = (Math.random() - 0.5) * 12; dp[3 * i + 2] = -Math.random() * 18; }
  const dg = new THREE.BufferGeometry(); dg.setAttribute("position", new THREE.BufferAttribute(dp, 3));
  dust = new THREE.Points(dg, new THREE.PointsMaterial({ color: 0x5b6066, size: 0.02, transparent: true, opacity: 0.45, depthWrite: false }));
  scene.add(dust);
  const resize = () => { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
  addEventListener("resize", resize); resize();
  addEventListener("pointermove", e => { target.x = (e.clientX / innerWidth - 0.5); target.y = (e.clientY / innerHeight - 0.5); }, { passive: true });
  document.addEventListener("visibilitychange", () => { running = !document.hidden; if (running) loop(); });
  loop();
}

function loop() {
  if (!running) return;
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
  if (!reduce) {
    cur.x += (target.x - cur.x) * 0.04; cur.y += (target.y - cur.y) * 0.04;
    const sc = Math.min(scrollY / Math.max(document.body.scrollHeight - innerHeight, 1), 1);
    camera.position.set(cur.x * 1.2, -cur.y * 0.8 - sc * 1.5, 4 - sc * 5);
    camera.lookAt(cur.x * 0.4, -sc * 1.5, -6 - sc * 5);
  }
  for (const o of houses) {
    const u = o.material.uniforms, d = o.userData; u.uTime.value = t;
    if (reduce) continue;
    if (d.own) {                                     // the user's drawing: draws once, then drifts back like the others
      const k = (t - d.t0) / 3.5; u.uDraw.value = Math.min(1, k);
      if (k > 3) { o.position.z -= 0.6 * dt; u.uAlpha.value = Math.max(0, u.uAlpha.value - 0.05 * dt); }
      continue;
    }
    const c = ((t + d.phase) % d.period) / d.period;   // draw 0-35 %, hold, fade 85-100 %
    u.uDraw.value = Math.min(1, c / 0.35);
    u.uAlpha.value = (c < 0.85 ? 1 : 1 - (c - 0.85) / 0.15) * (o.material.uniforms.uColor.value.equals(RED) ? 0.55 : 0.42);
    if (c < d.lastC) place(o);
    d.lastC = c;
    o.rotation.y += d.spin * dt; o.position.y += Math.sin(t * 0.3 + d.phase) * 0.0015; o.position.z += d.drift * dt;
    if (o.position.z > 2) place(o);
  }
  if (!reduce) { const a = dust.geometry.attributes.position; for (let i = 0; i < a.count; i++) { let y = a.getY(i) + 0.08 * dt; if (y > 6) y = -6; a.setY(i, y); } a.needsUpdate = true; }
  renderer.render(scene, camera);
}

// loops: arrays of [x, y] in drawing pixels; W, H: drawing size. The drawing enters near the camera in red.
export function addSketch(loops, W, H) {
  if (!scene || !loops.length) return;
  const k = 2.2 / Math.max(W, H), strokes = loops.map(l => l.map(([x, y]) => [(x - W / 2) * k, (H / 2 - y) * k])).map(l => [...l, l[0]]);
  const o = makeLines(strokes, RED, 0.8, 0.004);
  o.userData = { own: true, t0: clock.elapsedTime };
  o.position.set(2.6, 0.2, -2.2); o.rotation.y = -0.35;
  scene.add(o); houses.push(o);
  const own = houses.filter(h => h.userData.own);
  if (own.length > 4) { const old = own[0]; scene.remove(old); old.geometry.dispose(); old.material.dispose(); houses.splice(houses.indexOf(old), 1); }
}
