// B0-B2 detail grading of house parts, a port of section 9 of the training notebook
// (houseparts_yolo_seg_diagnostics_grading.ipynb). Grade = B min(n, 2), n = number of detail types found.
//   ROI with 10 % padding -> canonical resize (short side 160 px, long side <= 800) -> adaptive grey and saturation
//   ink raster -> outline rim excluded -> one detector per detail type, thresholds in R.
import { distTo } from "./raster.js?v=1";

export const GRADED = ["Door", "Window", "Wall", "Roof", "Chimney"];
export const DETAILS = {
  Door: ["handle", "inset panels"], Window: ["outer frame", "pane divisions"],
  Wall: ["brick courses", "base course"], Roof: ["tile pattern", "gutter"], Chimney: ["cap", "masonry pattern"],
};
export const B0_TEXT = { Door: "plain door shape", Window: "plain opening", Wall: "plain wall face", Roof: "plain roof shape", Chimney: "plain stack outline" };
export const EXCLUDE = { Door: ["Window"], Window: [], Wall: ["Door", "Window", "Chimney", "Roof"], Roof: ["Chimney", "Window"], Chimney: ["Roof", "Clouds"] };
export const CONF_GRADE = 0.35, MIN_SIDE = 12;
const CANON = 160, MAX_LONG = 800, PAD = 0.10, RIM = 0.08;
const INK_BLOCK = 31, INK_C = 10, SAT_C = 18, MIN_INK = 6;
export const R = {
  handle_box: [0.0015, 0.035], handle_aspect: 6.0, handle_ring: 0.03,
  panel_area: [0.04, 0.60], cell_rect: 0.55, cell_span: 0.85,
  frame_offset: [0.07, 0.22], frame_cov: 0.60, frame_gap: 0.35,
  pane_zone: [0.20, 0.80], pane_cov: 0.60, pane_cells: 2, pane_area: [0.03, 0.45],
  course_cov: 0.50, course_min: 3, spacing_cv: 0.60,
  base_zone: 0.30, base_cov: 0.70, base_h: [0.04, 0.30], base_contrast: 0.08, base_colour: 20.0,
  tile_cov: 0.50, tile_min: 3, tile_cells: 4, tile_area: [0.004, 0.20],
  gutter_zone: 0.25, gutter_cov: 0.70, gutter_gap: 0.15,
  cap_zone: 0.30, cap_cov: 0.80, cap_gap: 0.10, cap_overhang: 1.25,
  masonry_cov: 0.50, masonry_min: 2, masonry_cells: 3, masonry_area: [0.01, 0.25],
};

// ------------------------------------------------------------------ binary raster helpers (Uint8Array, W x H)
const rr = r => Math.max(1, Math.round(r));
function dil(m, W, H, r) { r = rr(r); const d = distTo(m, W, H); const o = new Uint8Array(W * H); for (let i = 0; i < o.length; i++) o[i] = d[i] <= r ? 1 : 0; return o; }
function ero(m, W, H, r) { r = rr(r); const inv = new Uint8Array(W * H); for (let i = 0; i < inv.length; i++) inv[i] = m[i] ? 0 : 1; const d = distTo(inv, W, H); const o = new Uint8Array(W * H); for (let i = 0; i < o.length; i++) o[i] = m[i] && d[i] > r ? 1 : 0; return o; }
const and = (a, b) => { const o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] & b[i]; return o; };
const andNot = (a, b) => { const o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] & (b[i] ^ 1); return o; };
const or = (a, b) => { const o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] | b[i]; return o; };
const any = a => { for (let i = 0; i < a.length; i++) if (a[i]) return true; return false; };
const sum = a => { let n = 0; for (let i = 0; i < a.length; i++) n += a[i]; return n; };
export function bbox(m, W, H) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1];
}
export function shortSide(m, W, H) { const b = bbox(m, W, H); return b ? Math.min(b[2] - b[0], b[3] - b[1]) : 0; }

// Connected components with cv2-style stats [x, y, w, h, area]; conn 4 or 8.
function components(m, W, H, conn) {
  const lab = new Int32Array(W * H), st = [null], stack = new Int32Array(W * H);
  let n = 0;
  for (let s0 = 0; s0 < W * H; s0++) {
    if (!m[s0] || lab[s0]) continue;
    n++; let sp = 0, a = 0, x1 = W, y1 = H, x2 = -1, y2 = -1; stack[sp++] = s0; lab[s0] = n;
    while (sp) {
      const i = stack[--sp], x = i % W, y = (i - x) / W; a++;
      if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue; if (conn === 4 && dx && dy) continue;
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const j = Y * W + X; if (m[j] && !lab[j]) { lab[j] = n; stack[sp++] = j; }
      }
    }
    st.push([x1, y1, x2 - x1 + 1, y2 - y1 + 1, a]);
  }
  return { lab, n, st };
}
const keepLabels = (lab, keep) => { const s = new Set(keep), o = new Uint8Array(lab.length); if (s.size) for (let i = 0; i < lab.length; i++) if (s.has(lab[i])) o[i] = 1; return o; };

// Strokes: pixels clearly darker OR clearly more saturated than their 31 px neighbourhood; specks < 6 px dropped.
function inkRaster(rgba, W, H) {
  const g = new Float32Array(W * H), s = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = rgba[4 * i], gg = rgba[4 * i + 1], b = rgba[4 * i + 2];
    g[i] = Math.round(0.299 * r + 0.587 * gg + 0.114 * b);
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b); s[i] = mx ? Math.round(255 * (mx - mn) / mx) : 0;
  }
  const mg = boxMean(g, W, H, INK_BLOCK >> 1), ms = boxMean(s, W, H, INK_BLOCK >> 1);
  const ink = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) ink[i] = (g[i] <= mg[i] - INK_C || (255 - s[i]) <= (255 - ms[i]) - SAT_C) ? 1 : 0;
  const { lab, n, st } = components(ink, W, H, 8), keep = [];
  for (let k = 1; k <= n; k++) if (st[k][4] >= MIN_INK) keep.push(k);
  return keepLabels(lab, keep);
}
function boxMean(a, W, H, r) {                       // mean over a (2r+1)^2 window, border replicated
  const I = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += a[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; } }
  const out = new Float32Array(W * H), cl = (v, n) => Math.min(Math.max(v, 0), n - 1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const xa = x - r, xb = x + r, ya = y - r, yb = y + r;
    if (xa >= 0 && ya >= 0 && xb < W && yb < H) {
      out[y * W + x] = (I[(yb + 1) * (W + 1) + xb + 1] - I[ya * (W + 1) + xb + 1] - I[(yb + 1) * (W + 1) + xa] + I[ya * (W + 1) + xa]) / ((2 * r + 1) ** 2);
    } else {                                           // replicate border: sample with clamped coordinates
      let t = 0; for (let yy = ya; yy <= yb; yy++) { const Y = cl(yy, H); for (let xx = xa; xx <= xb; xx++) t += a[Y * W + cl(xx, W)]; }
      out[y * W + x] = t / ((2 * r + 1) ** 2);
    }
  }
  return out;
}

// Lines running across `region`: rows (axis 0) or columns (axis 1) whose ink covers >= cov of the region there
// (a 5 px band tolerates slant). Returns relative positions (0 top/left .. 1 bottom/right) inside `zone`.
function lineRuns(L, region, W, H, axis = 0, cov = 0.5, zone = [0, 1], minWidth = 3) {
  const nA = axis === 0 ? H : W, nB = axis === 0 ? W : H, at = (a, b) => axis === 0 ? a * W + b : b * W + a;
  const w = new Float64Array(nA), hitc = new Float64Array(nA);
  for (let a = 0; a < nA; a++) for (let b = 0; b < nB; b++) {
    const i = at(a, b); if (!region[i]) continue; w[a]++;
    let ink = 0; for (let d = -2; d <= 2 && !ink; d++) { const aa = a + d; if (aa >= 0 && aa < nA && L[at(aa, b)]) ink = 1; }
    hitc[a] += ink;
  }
  const idx = []; for (let a = 0; a < nA; a++) if (w[a] > 0) idx.push(a);
  if (idx.length < 3) return [];
  const y0 = idx[0], y1 = idx[idx.length - 1], out = [];
  const hit = a => (w[a] >= minWidth ? hitc[a] / Math.max(w[a], 1) : 0) >= cov;
  for (let i = y0; i <= y1;) {
    if (hit(i)) { let j = i; while (j <= y1 && hit(j)) j++; const pos = ((i + j - 1) / 2 - y0) / Math.max(y1 - y0, 1); if (pos >= zone[0] && pos <= zone[1]) out.push(pos); i = j; }
    else i++;
  }
  return out;
}
function regular(pos) {
  if (pos.length < 3) return false;
  const s = [...pos].sort((a, b) => a - b), d = s.slice(1).map((v, i) => v - s[i]);
  const mu = d.reduce((a, b) => a + b, 0) / d.length, sd = Math.sqrt(d.reduce((a, b) => a + (b - mu) ** 2, 0) / d.length);
  return sd / Math.max(mu, 1e-9) <= R.spacing_cv;
}
function runsMask(region, W, H, pos, axis = 0) {
  const out = new Uint8Array(W * H), nA = axis === 0 ? H : W, nB = axis === 0 ? W : H, at = (a, b) => axis === 0 ? a * W + b : b * W + a;
  let lo = -1, hi = -1;
  for (let a = 0; a < nA; a++) { let has = false; for (let b = 0; b < nB && !has; b++) if (region[at(a, b)]) has = true; if (has) { if (lo < 0) lo = a; hi = a; } }
  if (lo < 0) return out;
  for (const p of pos) { const k = Math.round(lo + p * (hi - lo)); for (let a = Math.max(0, k - 1); a <= Math.min(nA - 1, k + 1); a++) for (let b = 0; b < nB; b++) { const i = at(a, b); if (region[i]) out[i] = 1; } }
  return out;
}
function enclosedCells(L, m, W, H, area, excl) {
  let region = dil(m, W, H, 2); if (excl) region = andNot(region, excl);
  const free = andNot(region, dil(L, W, H, 1));
  const { lab, n, st } = components(free, W, H, 4);
  const edge = andNot(region, ero(region, W, H, 1)), touch = new Set();
  for (let i = 0; i < edge.length; i++) if (edge[i] && lab[i]) touch.add(lab[i]);
  const A = Math.max(sum(m), 1), [x0, y0, x1, y1] = bbox(m, W, H), keep = [];
  for (let k = 1; k <= n; k++) {
    if (touch.has(k)) continue;
    const [, , w, h, a] = st[k];
    if (a / A < area[0] || a / A > area[1] || w > R.cell_span * (x1 - x0) || h > R.cell_span * (y1 - y0)) continue;
    if (a / Math.max(w * h, 1) >= R.cell_rect) keep.push(k);
  }
  return [keepLabels(lab, keep), keep.length];
}
function smallMarks(L, m, W, H, s) {
  const ring = andNot(m, ero(m, W, H, Math.max(2, R.handle_ring * s)));
  const { lab, n, st } = components(and(L, m), W, H, 8), onRing = new Set();
  for (let i = 0; i < lab.length; i++) if (ring[i] && L[i] && lab[i]) onRing.add(lab[i]);
  const A = Math.max(sum(m), 1), keep = [];
  for (let k = 1; k <= n; k++) {
    if (onRing.has(k)) continue;
    const [, , w, h] = st[k];
    if (w * h / A >= R.handle_box[0] && w * h / A <= R.handle_box[1] && Math.max(w, h) / Math.max(Math.min(w, h), 1) <= R.handle_aspect) keep.push(k);
  }
  return [keepLabels(lab, keep), keep.length];
}
// Share of each inset contour (mask eroded by o px) with ink within 1.5 px, o = 0..oMax (NaN when < 10 px).
function offsetProfile(L, m, W, H, oMax) {
  const D = distTo(L, W, H), inv = new Uint8Array(W * H); for (let i = 0; i < inv.length; i++) inv[i] = m[i] ? 0 : 1;
  const din = distTo(inv, W, H), prof = [];
  for (let o = 0; o <= oMax; o++) {
    let c = 0, h = 0;
    for (let i = 0; i < W * H; i++) { if (!m[i]) continue; const d = din[i]; if (d > o && d <= o + 1) { c++; if (D[i] <= 1.5) h++; } }
    prof.push(c >= 10 ? h / c : NaN);
  }
  return prof;
}
const ringAt = (m, W, H, o) => andNot(o > 0 ? ero(m, W, H, o) : m, ero(m, W, H, o + 2));
function rowsOf(region, W, H) { let a = -1, b = -1; for (let y = 0; y < H; y++) { let h = false; for (let x = 0; x < W && !h; x++) if (region[y * W + x]) h = true; if (h) { if (a < 0) a = y; b = y; } } return [a, b]; }
const zeros = n => new Uint8Array(n);

// ------------------------------------------------------------------ the five detectors (canonical ROI coordinates)
function fDoor(L, m, W, H, s, lab, excl) {
  const [marks, nh] = smallMarks(L, m, W, H, s), [cells, np] = enclosedCells(L, m, W, H, R.panel_area, excl);
  return [{ handle: nh > 0, "inset panels": np > 0 }, { marks, cells, lines: zeros(W * H) }];
}
function fWindow(L, m, W, H, s, lab, excl) {
  const o1 = Math.floor(R.frame_offset[0] * s), o2 = Math.floor(R.frame_offset[1] * s);
  const prof = offsetProfile(L, m, W, H, o2); let frame = false, oBest = 0;
  for (let o = Math.max(o1, 3); o <= o2; o++) {
    const seg = prof.slice(2, o);
    if (!(prof[o] >= R.frame_cov) || seg.every(Number.isNaN)) continue;
    let iv = -1, v = Infinity; seg.forEach((p, k) => { if (!Number.isNaN(p) && p < v) { v = p; iv = k + 2; } });
    const outer = Math.max(...prof.slice(0, iv + 1).filter(p => !Number.isNaN(p)));
    if (iv < o - 1 && prof[o] >= v + 0.15 && (v <= R.frame_gap || v <= 0.8 * Math.min(outer, prof[o]))) { frame = true; oBest = o; break; }
  }
  const region = ero(m, W, H, Math.max(2, RIM * s));
  const h = lineRuns(L, region, W, H, 0, R.pane_cov, R.pane_zone), v = lineRuns(L, region, W, H, 1, R.pane_cov, R.pane_zone);
  const [cells, nc] = enclosedCells(L, m, W, H, R.pane_area, excl);
  const panes = h.length + v.length > 0 || nc >= R.pane_cells;
  return [{ "outer frame": frame, "pane divisions": panes },
    { marks: frame ? ringAt(m, W, H, oBest) : zeros(W * H), cells, lines: or(runsMask(region, W, H, h, 0), runsMask(region, W, H, v, 1)) }];
}
function fWall(L, m, W, H, s, lab, excl) {
  const region = andNot(ero(m, W, H, Math.max(2, RIM * s)), excl);
  const courses = lineRuns(L, region, W, H, 0, R.course_cov), brick = courses.length >= R.course_min && regular(courses);
  const lows = lineRuns(L, region, W, H, 0, R.base_cov).filter(p => p >= 1 - R.base_zone && p <= 1 - R.base_h[0]);
  let base = false, band = zeros(W * H);
  if (lows.length && any(region)) {
    const pb = Math.max(...lows), [y0, y1] = rowsOf(region, W, H), yb = Math.floor(y0 + pb * (y1 - y0));
    if (1 - pb >= R.base_h[0] && 1 - pb <= R.base_h[1]) {
      band = region.slice(); for (let y = 0; y < Math.min(H, yb + 3); y++) band.fill(0, y * W, y * W + W);
      const above = region.slice(), lo = Math.max(0, Math.floor(yb - 0.3 * (y1 - y0)));
      for (let y = 0; y < H; y++) if (y < lo || y >= yb - 2) above.fill(0, y * W, y * W + W);
      if (!brick) base = any(band);
      else if (sum(band) > 20 && sum(above) > 20) {
        const mean = sel => { let n = 0; const t = [0, 0, 0]; for (let i = 0; i < W * H; i++) if (sel[i] && !L[i]) { n++; t[0] += lab[3 * i]; t[1] += lab[3 * i + 1]; t[2] += lab[3 * i + 2]; } return [n, t.map(v => v / Math.max(n, 1))]; };
        const [nb, cb] = mean(band), [na, ca] = mean(above);
        const col = nb > 10 && na > 10 ? Math.hypot(cb[0] - ca[0], cb[1] - ca[1], cb[2] - ca[2]) : 0;
        let ib = 0, ia = 0; for (let i = 0; i < W * H; i++) { if (band[i]) ib += L[i]; if (above[i]) ia += L[i]; }
        const dens = ib / sum(band) - ia / sum(above);
        base = col >= R.base_colour || dens >= R.base_contrast;
      }
    }
  }
  return [{ "brick courses": brick, "base course": base }, { marks: base ? band : zeros(W * H), cells: zeros(W * H), lines: brick ? runsMask(region, W, H, courses, 0) : zeros(W * H) }];
}
function fRoof(L, m, W, H, s, lab, excl) {
  const region = andNot(ero(m, W, H, Math.max(2, RIM * s)), excl);
  const h = lineRuns(L, region, W, H, 0, R.tile_cov), v = lineRuns(L, region, W, H, 1, R.tile_cov);
  const [cells, nc] = enclosedCells(L, m, W, H, R.tile_area, excl);
  const tile = (h.length >= R.tile_min && regular(h)) || (v.length >= R.tile_min && regular(v)) || nc >= R.tile_cells;
  const rg = andNot(dil(m, W, H, 2), excl);
  const low = lineRuns(L, rg, W, H, 0, R.gutter_cov, [1 - R.gutter_zone, 1]);
  const gap = low.length >= 2 ? low[low.length - 1] - low[low.length - 2] : Infinity;
  const hs = [...h].sort((a, b) => a - b), d = hs.slice(1).map((p, i) => p - hs[i]).sort((a, b) => a - b);
  const tileSp = h.length >= R.tile_min ? (d.length % 2 ? d[(d.length - 1) / 2] : (d[d.length / 2 - 1] + d[d.length / 2]) / 2) : Infinity;
  const gutter = gap <= R.gutter_gap && gap <= 0.7 * tileSp;
  const lines = or(h.length >= R.tile_min ? runsMask(region, W, H, h, 0) : zeros(W * H), v.length >= R.tile_min ? runsMask(region, W, H, v, 1) : zeros(W * H));
  return [{ "tile pattern": tile, gutter }, { marks: gutter ? runsMask(rg, W, H, low.slice(-2), 0) : zeros(W * H), cells, lines }];
}
function fChimney(L, m, W, H, s, lab, excl) {
  const rc = andNot(dil(m, W, H, 2), excl);
  const top = lineRuns(L, rc, W, H, 0, R.cap_cov, [0, R.cap_zone]);
  const [ya, yb] = rowsOf(rc, W, H), span = ya >= 0 ? yb - ya : 1;
  const band = top.length >= 2 && (top[top.length - 1] - top[0]) * span >= R.cap_gap * s;
  const [x0, y0, x1, y1] = bbox(m, W, H), hgt = y1 - y0, wid = [];
  for (let y = y0; y < y1; y++) { let c = 0; for (let x = x0; x < x1; x++) c += m[y * W + x]; wid.push(c); }
  const topMax = Math.max(...wid.slice(0, Math.max(1, Math.floor(0.15 * hgt))));
  const mid = wid.slice(Math.floor(0.25 * hgt), Math.max(Math.floor(0.25 * hgt) + 1, Math.floor(0.6 * hgt))).sort((a, b) => a - b);
  const med = mid.length % 2 ? mid[(mid.length - 1) / 2] : (mid[mid.length / 2 - 1] + mid[mid.length / 2]) / 2;
  const cap = band || topMax >= R.cap_overhang * med;
  const region = andNot(ero(m, W, H, Math.max(2, RIM * s)), excl);
  const lines = lineRuns(L, region, W, H, 0, R.masonry_cov, [R.cap_zone, 1]);
  const [cells, nc] = enclosedCells(L, m, W, H, R.masonry_area, excl);
  const masonry = lines.length >= R.masonry_min || nc >= R.masonry_cells;
  return [{ cap, "masonry pattern": masonry }, { marks: cap ? runsMask(rc, W, H, top, 0) : zeros(W * H), cells, lines: runsMask(region, W, H, lines, 0) }];
}
const FEATURES = { Door: fDoor, Window: fWindow, Wall: fWall, Roof: fRoof, Chimney: fChimney };

// ------------------------------------------------------------------ ROI, measurement, grade
// img: { data: RGBA, W, H } of the drawing; mask, excl: Uint8Array W x H.
function canonicalRoi(img, mask, excl) {
  const { W, H } = img; let [x1, y1, x2, y2] = bbox(mask, W, H);
  const pw = Math.floor((x2 - x1) * PAD) + 2, ph = Math.floor((y2 - y1) * PAD) + 2;
  x1 = Math.max(0, x1 - pw); y1 = Math.max(0, y1 - ph); x2 = Math.min(W, x2 + pw); y2 = Math.min(H, y2 + ph);
  let s = CANON / Math.max(shortSide(mask, W, H), 1); s = Math.min(Math.max(s, 0.25), 8); s = Math.min(s, MAX_LONG / Math.max(x2 - x1, y2 - y1));
  const w = Math.max(8, Math.round((x2 - x1) * s)), h = Math.max(8, Math.round((y2 - y1) * s));
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d", { willReadFrequently: true }); ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img.canvas, x1, y1, x2 - x1, y2 - y1, 0, 0, w, h);
  const roi = ctx.getImageData(0, 0, w, h).data;
  const near = src => { const o = new Uint8Array(w * h), sx = (x2 - x1) / w, sy = (y2 - y1) / h;
    for (let Y = 0; Y < h; Y++) { const yy = y1 + Math.min(Math.floor(Y * sy), y2 - y1 - 1); for (let X = 0; X < w; X++) o[Y * w + X] = src[yy * W + x1 + Math.min(Math.floor(X * sx), x2 - x1 - 1)]; }
    return o; };
  return { roi, canvas: cv, m: near(mask), ex: excl ? near(excl) : null, W: w, H: h, s, box: [x1, y1, x2, y2] };
}
function toLab(rgba, n) {                            // OpenCV 8-bit Lab (L * 255/100, a + 128, b + 128), D65
  const out = new Float32Array(3 * n), f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116, lin = c => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  for (let i = 0; i < n; i++) {
    const r = lin(rgba[4 * i]), g = lin(rgba[4 * i + 1]), b = lin(rgba[4 * i + 2]);
    const X = (0.412453 * r + 0.357580 * g + 0.180423 * b) / 0.950456, Y = 0.212671 * r + 0.715160 * g + 0.072169 * b, Z = (0.019334 * r + 0.119193 * g + 0.950227 * b) / 1.088754;
    const fx = f(X), fy = f(Y), fz = f(Z);
    out[3 * i] = (Y > 0.008856 ? 116 * fy - 16 : 903.3 * Y) * 2.55; out[3 * i + 1] = 500 * (fx - fy) + 128; out[3 * i + 2] = 200 * (fy - fz) + 128;
  }
  return out;
}

// Grade one element. Returns { grade: "B0".."B2" | "n/a", flags, view } where view holds the ROI and evidence rasters.
export function gradeElement(img, mask, cls, excl) {
  if (!FEATURES[cls]) return { grade: "n/a", flags: {} };
  if (shortSide(mask, img.W, img.H) < MIN_SIDE) return { grade: "n/a", flags: Object.fromEntries(DETAILS[cls].map(d => [d, false])), small: true };
  const c = canonicalRoi(img, mask, excl && any(excl) ? excl : null), { W, H, m } = c;
  const ex = c.ex && any(c.ex) ? dil(c.ex, W, H, 2) : zeros(W * H);
  const L = andNot(and(inkRaster(c.roi, W, H), dil(m, W, H, 2)), ex);
  const s = shortSide(m, W, H);
  const [flags, ev] = FEATURES[cls](L, m, W, H, s, toLab(c.roi, W * H), ex);
  const n = Object.values(flags).filter(Boolean).length;
  return { grade: "B" + Math.min(n, 2), flags, view: { ...c, ink: L, excl: ex, ...ev } };
}

// Union of the masks of the parts listed in EXCLUDE[cls], other than element i. parts = [{ name, mask }].
export function exclUnion(parts, i, cls, n) {
  const ex = new Uint8Array(n), list = EXCLUDE[cls] || [];
  parts.forEach((p, j) => { if (j !== i && list.includes(p.name)) for (let k = 0; k < n; k++) ex[k] |= p.mask[k]; });
  return ex;
}

// Evidence picture: the canonical ROI greyed, ink black, lines red, enclosed cells blue, marks orange, outline green.
export function evidenceCanvas(view) {
  const { W, H, roi, m, ink, lines, cells, marks, excl } = view, cv = document.createElement("canvas");
  cv.width = W; cv.height = H; const ctx = cv.getContext("2d"), im = ctx.createImageData(W, H), d = im.data;
  for (let i = 0; i < W * H; i++) {
    let r = 255 - (255 - roi[4 * i]) * 0.25, g = 255 - (255 - roi[4 * i + 1]) * 0.25, b = 255 - (255 - roi[4 * i + 2]) * 0.25;
    if (excl[i]) { r = g = b = 236; }
    if (ink[i]) { r = g = b = 40; }
    if (cells[i]) { r = 60; g = 120; b = 255; }
    if (lines[i]) { r = 232; g = 0; b = 28; }
    if (marks[i]) { r = 255; g = 140; b = 0; }
    d[4 * i] = r; d[4 * i + 1] = g; d[4 * i + 2] = b; d[4 * i + 3] = 255;
  }
  const edge = andNot(m, ero(m, W, H, 1));
  for (let i = 0; i < W * H; i++) if (edge[i]) { d[4 * i] = 0; d[4 * i + 1] = 166; d[4 * i + 2] = 90; }
  ctx.putImageData(im, 0, 0);
  return cv;
}
