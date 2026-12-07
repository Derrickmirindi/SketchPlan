// YOLO11s-seg ONNX instance segmentation of house drawings in the browser (onnxruntime-web).
// output0 [1, 42, 8400] = 4 box values (cx, cy, w, h in 640 px) + 6 class scores + 32 mask coefficients.
// output1 [1, 32, 160, 160] = mask prototypes. NMS runs here.
export const SIZE = 640, PROTO = 160;
export const CLASSES = ["Chimney", "Clouds", "Door", "Roof", "Wall", "Window"];
const NC = CLASSES.length, NM = 32, IOU = 0.7, MAX_DET = 100;
let session = null, busy = null;
export let provider = "wasm";

export async function loadModel(url, cacheName, onProgress) {
  ort.env.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/";
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  const model = await fetchCached(url, cacheName, onProgress);
  const tries = navigator.gpu ? ["webgpu", "wasm"] : ["wasm"];
  for (const ep of tries) {
    try {
      session = await ort.InferenceSession.create(model, { executionProviders: [ep], graphOptimizationLevel: "all" });
      provider = ep; return session;
    } catch (e) { console.warn(ep, "failed:", e); }
  }
  throw new Error("No execution provider could load the model");
}

async function fetchCached(url, cacheName, cb) {
  let cache = null;
  try { cache = await caches.open(cacheName); const hit = await cache.match(url); if (hit) { cb?.(1); return new Uint8Array(await hit.arrayBuffer()); } } catch { cache = null; }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Cannot load the model (${res.status})`);
  const total = +res.headers.get("content-length") || 40.6e6, reader = res.body.getReader(), chunks = [];
  let g = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); g += value.length; cb?.(Math.min(g / total, 0.99)); }
  const out = new Uint8Array(g); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  if (cache) cache.put(url, new Response(out.slice())).catch(() => {});
  return out;
}

// Ultralytics-style letterbox to 640 x 640 (grey 114 padding).
export function letterbox(source, w, h) {
  const r = Math.min(SIZE / w, SIZE / h);
  const nw = Math.round(w * r), nh = Math.round(h * r);
  const left = Math.round((SIZE - nw) / 2 - 0.1), top = Math.round((SIZE - nh) / 2 - 0.1);
  const cv = document.createElement("canvas"); cv.width = cv.height = SIZE;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "rgb(114,114,114)"; ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, w, h, left, top, nw, nh);
  return { canvas: cv, r, left, top, nw, nh, w, h };
}

// Instances in SOURCE pixels, best first: { cls, name, conf, box: [x1,y1,x2,y2], prob: Float32Array(160*160) }.
// Calls are serialised so live sketching cannot overlap two runs on the same session.
export async function segment(lb, conf = 0.25) {
  while (busy) await busy;
  let done; busy = new Promise(r => (done = r));
  try { return await run(lb, conf); } finally { busy = null; done(); }
}

async function run(lb, conf) {
  const px = lb.canvas.getContext("2d").getImageData(0, 0, SIZE, SIZE).data;
  const N = SIZE * SIZE, input = new Float32Array(3 * N);
  for (let i = 0; i < N; i++) { input[i] = px[4 * i] / 255; input[N + i] = px[4 * i + 1] / 255; input[2 * N + i] = px[4 * i + 2] / 255; }
  const t0 = performance.now();
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]) });
  const ms = performance.now() - t0;
  const t = out[session.outputNames[0]], p = t.data, A = t.dims[2];
  const proto = out[session.outputNames[1]].data;
  const cand = [];
  for (let a = 0; a < A; a++) {
    let best = 0, cls = -1;
    for (let c = 0; c < NC; c++) { const s = p[(4 + c) * A + a]; if (s > best) { best = s; cls = c; } }
    if (best < conf) continue;
    const cx = p[a], cy = p[A + a], w = p[2 * A + a], h = p[3 * A + a];
    const coef = new Float32Array(NM);
    for (let m = 0; m < NM; m++) coef[m] = p[(4 + NC + m) * A + a];
    cand.push({ cls, conf: best, box640: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], coef });
  }
  cand.sort((x, y) => y.conf - x.conf);
  const keep = [];
  for (const d of cand) {
    if (keep.length >= MAX_DET) break;
    if (keep.every(k => k.cls !== d.cls || iou(k.box640, d.box640) <= IOU)) keep.push(d);
  }
  const P = PROTO * PROTO, s = PROTO / SIZE;
  for (const d of keep) {
    const [x1, y1, x2, y2] = d.box640, prob = new Float32Array(P);
    for (let y = Math.max(0, Math.floor(y1 * s)); y < Math.min(PROTO, Math.ceil(y2 * s)); y++)
      for (let x = Math.max(0, Math.floor(x1 * s)); x < Math.min(PROTO, Math.ceil(x2 * s)); x++) {
        const i = y * PROTO + x; let v = 0;
        for (let m = 0; m < NM; m++) v += d.coef[m] * proto[m * P + i];
        prob[i] = 1 / (1 + Math.exp(-v));
      }
    d.prob = prob; d.name = CLASSES[d.cls];
    d.box = [clamp((x1 - lb.left) / lb.r, 0, lb.w), clamp((y1 - lb.top) / lb.r, 0, lb.h),
             clamp((x2 - lb.left) / lb.r, 0, lb.w), clamp((y2 - lb.top) / lb.r, 0, lb.h)];
    delete d.coef;
  }
  const dets = keep.filter(d => d.box[2] - d.box[0] > 2 && d.box[3] - d.box[1] > 2);
  dets.ms = ms;
  return dets;
}

// Full-size W x H mask (source pixels) of instance d: bilinear on the 160 grid, cut to the box.
export function fullMask(d, lb) {
  const W = lb.w, H = lb.h, q = d.prob, m = new Uint8Array(W * H);
  const [bx1, by1, bx2, by2] = d.box;
  const X1 = Math.max(0, Math.floor(bx1)), X2 = Math.min(W, Math.ceil(bx2)), Y1 = Math.max(0, Math.floor(by1)), Y2 = Math.min(H, Math.ceil(by2));
  let n = 0;
  for (let Y = Y1; Y < Y2; Y++) {
    const v = (((Y + 0.5) * lb.r + lb.top) * PROTO) / SIZE - 0.5;
    const y0 = clamp(Math.floor(v), 0, PROTO - 1), y1 = Math.min(y0 + 1, PROTO - 1), fy = clamp(v - y0, 0, 1);
    for (let X = X1; X < X2; X++) {
      const u = (((X + 0.5) * lb.r + lb.left) * PROTO) / SIZE - 0.5;
      const x0 = clamp(Math.floor(u), 0, PROTO - 1), x1 = Math.min(x0 + 1, PROTO - 1), fx = clamp(u - x0, 0, 1);
      const val = (q[y0 * PROTO + x0] * (1 - fx) + q[y0 * PROTO + x1] * fx) * (1 - fy) + (q[y1 * PROTO + x0] * (1 - fx) + q[y1 * PROTO + x1] * fx) * fy;
      if (val > 0.5) { m[Y * W + X] = 1; n++; }
    }
  }
  d.area = n;
  return m;
}

const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
function iou(a, b) {
  const iw = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const ih = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = iw * ih, u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
  return u > 0 ? inter / u : 0;
}
