// Binary-raster primitives on Uint8Array W x H grids (1 = set).

// Exact Euclidean distance from every cell to the nearest set cell of `f` (Felzenszwalb & Huttenlocher).
export function distTo(f, W, H) {
  const INF = 1e20, d = new Float64Array(W * H), n = Math.max(W, H);
  const v = new Int32Array(n), z = new Float64Array(n + 1), g = new Float64Array(n), out = new Float64Array(n);
  for (let i = 0; i < W * H; i++) d[i] = f[i] ? 0 : INF;
  const pass = (len, get, set) => {
    for (let q = 0; q < len; q++) g[q] = get(q);
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s;
      for (;;) { const p = v[k]; s = ((g[q] + q * q) - (g[p] + p * p)) / (2 * q - 2 * p); if (s <= z[k]) { k--; if (k < 0) { k = 0; break; } } else break; }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const p = v[k]; out[q] = (q - p) * (q - p) + g[p]; }
    for (let q = 0; q < len; q++) set(q, out[q]);
  };
  for (let x = 0; x < W; x++) pass(H, y => d[y * W + x], (y, val) => { d[y * W + x] = val; });
  for (let y = 0; y < H; y++) pass(W, x => d[y * W + x], (x, val) => { d[y * W + x] = val; });
  const r = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) r[i] = Math.sqrt(d[i]);
  return r;
}
export const not = m => m.map(v => v ? 0 : 1);
export const or = (a, b) => a.map((v, i) => v | b[i]);
export const and = (a, b) => a.map((v, i) => v & b[i]);
export const andNot = (a, b) => a.map((v, i) => v & (b[i] ^ 1));
export const count = m => { let n = 0; for (let i = 0; i < m.length; i++) n += m[i]; return n; };
export function dilate(m, W, H, r) { if (r <= 0) return m.slice(); const d = distTo(m, W, H); return d.map(v => v <= r ? 1 : 0); }
export function erode(m, W, H, r) { if (r <= 0) return m.slice(); const d = distTo(not(m), W, H); return d.map(v => v > r ? 1 : 0); }

// Zhang-Suen thinning -> one-pixel skeleton (centre line).
export function thin(src, W, H) {
  const m = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) m[y * W + x] = src[y * W + x];
  const del = [];
  for (let changed = true, it = 0; changed && it < 200; it++) {
    changed = false;
    for (let step = 0; step < 2; step++) {
      del.length = 0;
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x; if (!m[i]) continue;
        const p2 = m[i - W], p3 = m[i - W + 1], p4 = m[i + 1], p5 = m[i + W + 1], p6 = m[i + W], p7 = m[i + W - 1], p8 = m[i - 1], p9 = m[i - W - 1];
        const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9; if (B < 2 || B > 6) continue;
        const A = (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) + (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2);
        if (A !== 1) continue;
        if (step === 0 ? (p2 * p4 * p6 || p4 * p6 * p8) : (p2 * p4 * p8 || p2 * p6 * p8)) continue;
        del.push(i);
      }
      for (const i of del) m[i] = 0;
      if (del.length) changed = true;
    }
  }
  return m;
}
// Length of a skeleton in cells (orthogonal step 1, diagonal step sqrt 2; every link counted once).
export function skelLength(sk, W, H) {
  let L = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!sk[y * W + x]) continue;
    if (x + 1 < W && sk[y * W + x + 1]) L += 1;
    if (y + 1 < H && sk[(y + 1) * W + x]) L += 1;
    const diag = (dx) => x + dx >= 0 && x + dx < W && y + 1 < H && sk[(y + 1) * W + x + dx];
    if (diag(1) && !sk[y * W + x + 1] && !sk[(y + 1) * W + x]) L += Math.SQRT2;
    if (diag(-1) && !sk[y * W + x - 1] && !sk[(y + 1) * W + x]) L += Math.SQRT2;
  }
  return Math.max(L, count(sk) ? 1 : 0);
}

// Connected components (4-connected). Returns { lab: Int32Array (0 = none), n, size[], bbox[] }.
export function label(m, W, H) {
  const lab = new Int32Array(W * H), size = [0], bbox = [null], stack = new Int32Array(W * H);
  let n = 0;
  for (let s = 0; s < W * H; s++) {
    if (!m[s] || lab[s]) continue;
    n++; let sp = 0, c = 0, x1 = W, y1 = H, x2 = 0, y2 = 0; stack[sp++] = s; lab[s] = n;
    while (sp) {
      const i = stack[--sp], x = i % W, y = (i - x) / W; c++;
      if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
      if (x > 0 && m[i - 1] && !lab[i - 1]) { lab[i - 1] = n; stack[sp++] = i - 1; }
      if (x < W - 1 && m[i + 1] && !lab[i + 1]) { lab[i + 1] = n; stack[sp++] = i + 1; }
      if (y > 0 && m[i - W] && !lab[i - W]) { lab[i - W] = n; stack[sp++] = i - W; }
      if (y < H - 1 && m[i + W] && !lab[i + W]) { lab[i + W] = n; stack[sp++] = i + W; }
    }
    size.push(c); bbox.push([x1, y1, x2 + 1, y2 + 1]);
  }
  return { lab, n, size, bbox };
}
// Cells reachable from the image border through cells where free = 1.
export function fromBorder(free, W, H) {
  const out = new Uint8Array(W * H), stack = [];
  const push = i => { if (free[i] && !out[i]) { out[i] = 1; stack.push(i); } };
  for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (stack.length) {
    const i = stack.pop(), x = i % W;
    if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (i >= W) push(i - W); if (i < W * (H - 1)) push(i + W);
  }
  return out;
}

export function otsu(gray) {
  const h = new Float64Array(256); for (const g of gray) h[g]++;
  const N = gray.length; let sum = 0; for (let i = 0; i < 256; i++) sum += i * h[i];
  let sB = 0, wB = 0, best = 0, t = 127;
  for (let i = 0; i < 256; i++) {
    wB += h[i]; if (!wB) continue; const wF = N - wB; if (!wF) break;
    sB += i * h[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; t = i; }
  }
  return t;
}
export function percentile(arr, q) {
  if (!arr.length) return NaN;
  const a = Float64Array.from(arr).sort(), p = (a.length - 1) * q / 100, lo = Math.floor(p), hi = Math.ceil(p);
  return a[lo] + (a[hi] - a[lo]) * (p - lo);
}
export const median = a => percentile(a, 50);

// Marching-squares boundary loops of a binary grid (outer boundaries and holes), simplified with Douglas-Peucker.
export function contours(m, W, H, eps = 1) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < W && y < H) ? m[y * W + x] : 0;
  const next = new Map(), key = (x, y) => x * 100003 + y;
  // directed edges with the set cell on the left: loops are consistent
  for (let y = -1; y < H; y++) for (let x = -1; x < W; x++) {
    const a = at(x, y), b = at(x + 1, y);
    if (y >= 0 && a !== b) { const px = x + 1; if (a) next.set(key(px, y + 1), [px, y]); else next.set(key(px, y), [px, y + 1]); }
    const c = at(x, y + 1);
    if (x >= 0 && a !== c) { const py = y + 1; if (a) next.set(key(x, py), [x + 1, py]); else next.set(key(x + 1, py), [x, py]); }
  }
  const loops = [];
  for (const [k0, first] of next) {
    if (!next.has(k0)) continue;
    const pts = []; let k = k0, p = first;
    pts.push([Math.floor(k0 / 100003), k0 % 100003]);
    while (next.has(k)) { p = next.get(k); next.delete(k); pts.push(p); k = key(p[0], p[1]); }
    pts.pop();                                   // last point repeats the first
    if (pts.length > 3) loops.push(rdpClosed(pts, eps));
  }
  return loops;
}
function rdpClosed(pts, eps) {                     // split the ring at the point farthest from the start
  let far = 1, dm = 0;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > dm) { dm = d; far = i; } }
  const a = rdp(pts.slice(0, far + 1), eps), b = rdp([...pts.slice(far), pts[0]], eps);
  return [...a, ...b.slice(1, -1)];
}
function rdp(pts, eps) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let dm = 0, im = -1;
    const [x1, y1] = pts[a], [x2, y2] = pts[b], L = Math.hypot(x2 - x1, y2 - y1) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((x2 - x1) * (y1 - pts[i][1]) - (x1 - pts[i][0]) * (y2 - y1)) / L; if (d > dm) { dm = d; im = i; } }
    if (dm > eps) { keep[im] = 1; st.push([a, im], [im, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Principal axis of a set of points: { cx, cy, ux, uy, len, wid }
export function pca(xs, ys) {
  const n = xs.length; let cx = 0, cy = 0;
  for (let i = 0; i < n; i++) { cx += xs[i]; cy += ys[i]; } cx /= n; cy /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - cx, dy = ys[i] - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th);
  let a1 = Infinity, a2 = -Infinity, b1 = Infinity, b2 = -Infinity;
  for (let i = 0; i < n; i++) { const dx = xs[i] - cx, dy = ys[i] - cy, a = dx * ux + dy * uy, b = -dx * uy + dy * ux; if (a < a1) a1 = a; if (a > a2) a2 = a; if (b < b1) b1 = b; if (b > b2) b2 = b; }
  return { cx, cy, ux, uy, len: a2 - a1 + 1, wid: b2 - b1 + 1 };
}
