// Sketch-to-3D: every detected part is extruded from its own mask outline, and the drawing itself is the texture of
// the front faces, so the child's strokes become the facade. Walls get depth, the roof becomes a prism over them,
// the chimney sits behind the ridge, doors and windows stand out in relief, and clouds float above.
// The house assembles itself part by part; night mode lights the windows.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { contours } from "./raster.js?v=1";

const ORDER = { Wall: 0, Door: 1, Window: 2, Roof: 3, Chimney: 4, Clouds: 5 };

export function outline(mask, W, H, box) {                 // largest outer loop of the mask, in drawing pixels
  const x0 = Math.max(0, Math.floor(box[0]) - 1), y0 = Math.max(0, Math.floor(box[1]) - 1), x1 = Math.min(W, Math.ceil(box[2]) + 1), y1 = Math.min(H, Math.ceil(box[3]) + 1);
  const w = x1 - x0, h = y1 - y0, sub = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sub[y * w + x] = mask[(y + y0) * W + x + x0];
  let best = null, bestA = 0;
  for (const l of contours(sub, w, h, 1.2)) {
    let a = 0; for (let i = 0; i < l.length; i++) { const [px, py] = l[i], [qx, qy] = l[(i + 1) % l.length]; a += px * qy - qx * py; }
    if (Math.abs(a) > bestA) { bestA = Math.abs(a); best = l; }
  }
  return best ? best.map(([x, y]) => [x + x0, y + y0]) : null;
}

function meanColour(img, mask) {
  let r = 0, g = 0, b = 0, n = 0; const d = img.data;
  for (let i = 0; i < mask.length; i += 3) if (mask[i]) { r += d[4 * i]; g += d[4 * i + 1]; b += d[4 * i + 2]; n++; }
  return n ? new THREE.Color(r / n / 255, g / n / 255, b / n / 255) : new THREE.Color(0.9, 0.9, 0.9);
}

export function buildHouse(el, img, parts) {
  const W = img.W, H = img.H;
  el.innerHTML = "";
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene(), DAY = new THREE.Color("#f3f1ec"), NIGHT = new THREE.Color("#0d1424");
  scene.background = DAY.clone();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 200);
  const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.autoRotate = true; controls.autoRotateSpeed = 0.8;
  const hemi = new THREE.HemisphereLight(0xffffff, 0xcfc8b8, 1.1); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.0); sun.position.set(4, 8, 6); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 }); scene.add(sun);

  const tex = new THREE.CanvasTexture(img.canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;

  // world frame: the house's ground line is y = 0, its centre x = 0; 1 unit = houseWidth / 4
  const use = parts.filter(p => p.name in ORDER && p.conf >= 0.3);
  const body = use.filter(p => ["Wall", "Door", "Roof", "Window", "Chimney"].includes(p.name));
  const base = body.length ? body : use;
  const gx0 = Math.min(...base.map(p => p.box[0])), gx1 = Math.max(...base.map(p => p.box[2]));
  const walls = use.filter(p => p.name === "Wall");
  const ground = (walls.length ? walls : base).reduce((a, p) => Math.max(a, p.box[3]), 0);
  const k = 4 / Math.max(gx1 - gx0, 1), cx = (gx0 + gx1) / 2;
  const wallW = walls.length ? (Math.max(...walls.map(p => p.box[2])) - Math.min(...walls.map(p => p.box[0]))) * k : 4;
  const D = Math.max(1.2, wallW * 0.6);
  const toW = ([x, y]) => new THREE.Vector2((x - cx) * k, (ground - y) * k);

  const group = new THREE.Group(); scene.add(group);
  const glow = [], items = [];
  const SPEC = {
    Wall: { depth: D, z: -D, dz: 0 },
    Roof: { depth: D * 1.12, z: -D * 1.06, dz: 0.004 },
    Chimney: { depth: D * 0.24, z: -D * 0.62, dz: 0 },
    Door: { depth: 0.05, z: 0, dz: 0.006 },
    Window: { depth: 0.04, z: 0, dz: 0.008 },
    Clouds: { depth: 0.35, z: -D * 0.5, dz: 0 },
  };
  for (const p of [...use].sort((a, b) => ORDER[a.name] - ORDER[b.name])) {
    const loop = outline(p.mask, W, H, p.box); if (!loop || loop.length < 3) continue;
    const shape = new THREE.Shape(loop.map(toW)), sp = SPEC[p.name];
    const geo = new THREE.ExtrudeGeometry(shape, { depth: sp.depth, bevelEnabled: p.name === "Clouds", bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 3, curveSegments: 4 });
    const pos = geo.attributes.position, uv = geo.attributes.uv;     // caps sample the drawing exactly where the part was drawn
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) / k + cx) / W, 1 - (ground - pos.getY(i) / k) / H);
    const side = meanColour(img, p.mask).multiplyScalar(0.82);
    const capMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0 });
    const sideMat = new THREE.MeshStandardMaterial({ color: side, roughness: 0.95 });
    if (p.name === "Window") { capMat.emissive = new THREE.Color("#ffb347"); capMat.emissiveMap = tex; capMat.emissiveIntensity = 0; glow.push(capMat); }
    const mesh = new THREE.Mesh(geo, [capMat, sideMat]);
    mesh.position.z = sp.z + sp.dz; mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.userData = { name: p.name, delay: 0.25 * items.length, base: mesh.position.clone() };
    if (p.name === "Clouds") { mesh.position.y += 0.6; mesh.castShadow = false; mesh.userData.base = mesh.position.clone(); }
    group.add(mesh); items.push(mesh);
  }
  const lamp = new THREE.PointLight(0xffb347, 0, 8, 1.5); lamp.position.set(0, 1, 0.8); scene.add(lamp);

  const gnd = new THREE.Mesh(new THREE.CircleGeometry(9, 64), new THREE.MeshStandardMaterial({ color: "#e9e4d8", roughness: 1 }));
  gnd.rotation.x = -Math.PI / 2; gnd.position.y = -0.001; gnd.receiveShadow = true; scene.add(gnd);
  const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(Array.from({ length: 900 }, () => (Math.random() - 0.5) * 80), 3)),
    new THREE.PointsMaterial({ color: 0xffffff, size: 0.12, transparent: true, opacity: 0 }));
  scene.add(stars);

  const bb = new THREE.Box3().setFromObject(group), size = bb.getSize(new THREE.Vector3()), mid = bb.getCenter(new THREE.Vector3());
  controls.target.copy(mid);
  const dist = Math.max(size.x, size.y) * 1.9 + 2;
  camera.position.set(mid.x + dist * 0.55, mid.y + dist * 0.35, mid.z + dist * 0.8);

  let t0 = performance.now(), night = 0, nightT = 0, alive = true;
  const ease = t => 1 - Math.pow(1 - Math.min(Math.max(t, 0), 1), 3);
  const resize = () => { const w = el.clientWidth || 600, h = el.clientHeight || 420; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
  const ro = new ResizeObserver(resize); ro.observe(el); resize();
  (function frame() {
    if (!alive) return; requestAnimationFrame(frame);
    const t = (performance.now() - t0) / 1000;
    for (const m of items) {                         // assembly: walls rise, the roof drops in, the rest pops
      const e = ease((t - m.userData.delay) / 0.9), b = m.userData.base;
      if (m.userData.name === "Wall") { m.scale.set(1, Math.max(e, 0.001), 1); m.position.copy(b); }
      else if (m.userData.name === "Roof") { m.scale.set(1, 1, 1); m.position.set(b.x, b.y + (1 - e) * 4, b.z); }
      else if (m.userData.name === "Clouds") { m.position.set(b.x + (1 - e) * -6, b.y + Math.sin(t * 0.8 + b.x) * 0.08, b.z); }
      else { const s = Math.max(e, 0.001); m.scale.set(s, s, s); m.position.copy(b); }
      m.visible = t >= m.userData.delay;
    }
    nightT += (night - nightT) * 0.05;
    scene.background.copy(DAY).lerp(NIGHT, nightT);
    hemi.intensity = 1.1 - 0.85 * nightT; sun.intensity = 2.0 * (1 - 0.9 * nightT);
    for (const g of glow) g.emissiveIntensity = 1.6 * nightT;
    lamp.intensity = 6 * nightT; stars.material.opacity = nightT;
    controls.update(); renderer.render(scene, camera);
  })();

  return {
    count: items.length,
    replay() { t0 = performance.now(); },
    toggleNight() { night = night ? 0 : 1; return !!night; },
    setAutoRotate(v) { controls.autoRotate = v; },
    snapshot() { return renderer.domElement.toDataURL("image/png"); },
    exportGLB() { return new Promise((res, rej) => new GLTFExporter().parse(group, r => res(new Blob([r], { type: "model/gltf-binary" })), rej, { binary: true })); },
    dispose() { alive = false; ro.disconnect(); renderer.dispose(); tex.dispose(); el.innerHTML = ""; },
  };
}
