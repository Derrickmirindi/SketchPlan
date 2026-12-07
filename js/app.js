import { loadModel, letterbox, segment, fullMask, provider, CLASSES } from "./yolo.js?v=1";
import { GRADED, DETAILS, B0_TEXT, gradeElement, exclUnion, evidenceCanvas } from "./grade.js?v=1";
import { drawHints, nextDetail, TIPS } from "./hints.js?v=1";
import { initPad } from "./pad.js?v=1";

const V = 1, MODEL = `models/sketchplan_yolo11s_seg.onnx?v=${V}`;
const COL = { Chimney: "#ff7a00", Clouds: "#5fa8ff", Door: "#7a3cff", Roof: "#e8001c", Wall: "#00a65a", Window: "#0047ff" };
const GCOL = { B0: "#9a9a9a", B1: "#0047ff", B2: "#e8001c" };
const WORK = 640;
const $ = id => document.getElementById(id);
const state = { ready: false, res: null, hidden: new Set(), house: null, sig: "" };
window.sketchplan = () => state;

// ------------------------------------------------------------------ background + model
import("./bg.js?v=1").then(m => { state.bg = m; m.initBackground($("bg3d")); }).catch(e => console.warn("background off:", e));
loadModel(MODEL, "sketchplan-model-v1", p => { $("modelFill").style.width = (100 * p).toFixed(0) + "%"; })
  .then(() => { state.ready = true; $("modelStatus").textContent = `Model ready · ${provider === "webgpu" ? "WebGPU" : "WASM (CPU)"}`; $("modelFill").style.width = "100%"; if (state.queued) { const q = state.queued; state.queued = null; analyse(...q); } })
  .catch(e => { $("modelStatus").textContent = "The model could not be loaded: " + e.message; });

// ------------------------------------------------------------------ inputs
document.querySelectorAll(".tab").forEach(t => t.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach(x => x.classList.toggle("active", x === t));
  document.querySelectorAll(".panel").forEach(p => p.classList.toggle("active", p.id === "panel-" + t.dataset.tab));
}));
const pad = initPad($("pad"), $("padGhost"), blank => {
  $("padGhost").getContext("2d").clearRect(0, 0, 960, 720);
  if (blank || !$("live").checked) return;
  clearTimeout(state.liveT); state.liveT = setTimeout(() => { if (!pad.isBlank()) analyse($("pad"), "pad"); }, 650);
});
document.querySelectorAll(".tool").forEach(b => b.addEventListener("click", () => { document.querySelectorAll(".tool").forEach(x => x.classList.toggle("active", x === b)); pad.setTool(b.dataset.tool); }));
$("padSize").addEventListener("input", e => pad.setScale(+e.target.value));
$("padUndo").addEventListener("click", () => pad.undo());
$("padClear").addEventListener("click", () => pad.clear());
$("padRead").addEventListener("click", () => { if (pad.isBlank()) { $("readStatus").textContent = "The pad is empty: draw a house first."; return; } analyse($("pad"), "pad"); });
$("padHints").addEventListener("change", () => paintPadGhost());

const drop = $("drop");
drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); if (e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]); });
$("fileInput").addEventListener("change", e => { if (e.target.files[0]) openFile(e.target.files[0]); });
document.querySelectorAll(".sample").forEach(b => b.addEventListener("click", () => loadImage(b.dataset.src + `?v=${V}`).then(im => analyse(im, b.textContent))));
function openFile(f) { const u = URL.createObjectURL(f); loadImage(u).then(im => analyse(im, f.name)).finally(() => setTimeout(() => URL.revokeObjectURL(u), 5000)); }
function loadImage(src) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("Cannot open " + src)); im.src = src; }); }

let stream = null;
$("camStart").addEventListener("click", async () => {
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 } } }); const v = $("camVideo"); v.srcObject = stream; v.classList.add("on"); await v.play(); $("camSnap").disabled = false; }
  catch (e) { $("readStatus").textContent = "Camera unavailable: " + e.message; }
});
$("camSnap").addEventListener("click", () => { const v = $("camVideo"), c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext("2d").drawImage(v, 0, 0); analyse(c, "camera"); });

["conf", "confGrade"].forEach(id => $(id).addEventListener("change", () => state.res && analyse(state.res.source, state.res.label)));
$("showMasks").addEventListener("change", () => state.res && render());
$("showHints").addEventListener("change", () => state.res && render());
$("toPad").addEventListener("click", () => { if (!state.res) return; pad.load(state.res.img.canvas); document.querySelector('.tab[data-tab="pad"]').click(); $("pad").scrollIntoView({ behavior: "smooth", block: "center" }); });

// ------------------------------------------------------------------ analysis
async function analyse(source, label) {
  if (!state.ready) { state.queued = [source, label]; $("readStatus").textContent = "Waiting for the model…"; return; }
  const run = (state.run = (state.run || 0) + 1);
  const w = source.naturalWidth || source.videoWidth || source.width, h = source.naturalHeight || source.videoHeight || source.height;
  const r = WORK / Math.max(w, h), W = Math.round(w * r), H = Math.round(h * r);
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d", { willReadFrequently: true }); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H); ctx.imageSmoothingQuality = "high"; ctx.drawImage(source, 0, 0, W, H);
  const img = { canvas: cv, data: ctx.getImageData(0, 0, W, H).data, W, H };
  $("readStatus").textContent = "Reading…";
  const t0 = performance.now(), lb = letterbox(cv, W, H);
  const dets = await segment(lb, +$("conf").value || 0.25);
  if (run !== state.run) return;                       // a newer stroke started another reading
  const parts = dets.map(d => ({ name: d.name, conf: d.conf, box: d.box, mask: fullMask(d, lb), area: d.area }));
  const cg = +$("confGrade").value || 0.35;
  parts.forEach((p, i) => {
    if (!GRADED.includes(p.name)) { p.grade = "n/a"; p.note = "not applicable"; return; }
    if (p.conf < cg) { p.grade = "n/a"; p.note = "low confidence"; return; }
    const g = gradeElement(img, p.mask, p.name, exclUnion(parts, i, p.name, W * H));
    p.grade = g.grade; p.flags = g.flags; p.view = g.view; if (g.small) p.note = "too small";
  });
  const counts = {}; parts.forEach(p => { counts[p.name] = (counts[p.name] || 0) + 1; p.idx = counts[p.name]; });
  state.res = { img, parts, source, label, ms: dets.ms, total: performance.now() - t0, fromPad: label === "pad" };
  ["secRead", "secDetail", "sec3d"].forEach(id => $(id).classList.remove("hidden"));
  render(); renderDetails(); paintPadGhost(); build3d();
  try { const { outline } = await import("./house3d.js?v=1"); state.bg?.addSketch(parts.filter(p => p.conf >= 0.3).map(p => outline(p.mask, W, H, p.box)).filter(Boolean), W, H); } catch (e) { console.warn(e); }
  $("readStatus").textContent = `${parts.length} parts · inference ${dets.ms.toFixed(0)} ms on ${provider === "webgpu" ? "WebGPU" : "CPU"} · reading and grading ${state.res.total.toFixed(0)} ms`;
}

// ------------------------------------------------------------------ reading view
function render(offset = 0, anim = false) {
  const res = state.res, { img, parts } = res, { W, H } = img, S = 2, cv = $("view");
  if (cv.width !== W * S || cv.height !== H * S) { cv.width = W * S; cv.height = H * S; }
  const ctx = cv.getContext("2d"); ctx.drawImage(img.canvas, 0, 0, W * S, H * S);
  const vis = parts.filter(p => !state.hidden.has(p.name)), key = [...state.hidden].join();
  if ($("showMasks").checked) {
    if (res.ovKey !== key) {                          // mask overlay, cached until the class filter changes
      const ov = document.createElement("canvas"); ov.width = W; ov.height = H; const oc = ov.getContext("2d"), im = oc.createImageData(W, H);
      for (const p of [...vis].sort((a, b) => b.area - a.area)) {
        const c = hex(COL[p.name]);
        for (let i = 0; i < W * H; i++) if (p.mask[i]) { im.data[4 * i] = c[0]; im.data[4 * i + 1] = c[1]; im.data[4 * i + 2] = c[2]; im.data[4 * i + 3] = 90; }
      }
      oc.putImageData(im, 0, 0); res.ov = ov; res.ovKey = key;
    }
    ctx.imageSmoothingEnabled = false; ctx.drawImage(res.ov, 0, 0, W * S, H * S); ctx.imageSmoothingEnabled = true;
  }
  if ($("showHints").checked) { ctx.save(); ctx.scale(S, S); drawHints(ctx, vis, W, H, offset); ctx.restore(); }
  for (const p of vis) {
    const [x1, y1, x2, y2] = p.box.map(v => v * S), col = COL[p.name];
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    const txt = `${p.name} ${p.idx}${p.grade && p.grade !== "n/a" ? " · " + p.grade : ""}`;
    ctx.font = "700 22px 'Space Mono', monospace"; const tw = ctx.measureText(txt).width + 12, ty = y1 > 30 ? y1 - 28 : y1;
    ctx.fillStyle = p.grade in GCOL ? GCOL[p.grade] : col; ctx.fillRect(x1, ty, tw, 28); ctx.fillStyle = "#fff"; ctx.fillText(txt, x1 + 6, ty + 21);
  }
  if (anim) return;
  const graded = parts.filter(p => p.grade in GCOL), found = graded.reduce((a, p) => a + Object.values(p.flags).filter(Boolean).length, 0);
  const b = g => graded.filter(p => p.grade === g).length;
  $("kpis").innerHTML = [
    [parts.length, "parts found"], [graded.length, "parts graded"],
    [graded.length ? `${found}/${2 * graded.length}` : "–", "detail types drawn"],
    [`${b("B0")}·${b("B1")}·${b("B2")}`, "B0 · B1 · B2"],
  ].map(([v, l]) => `<div class="kpi"><span class="big">${v}</span><small>${l}</small></div>`).join("");
  const counts = {}; parts.forEach(p => counts[p.name] = (counts[p.name] || 0) + 1);
  $("chips").innerHTML = CLASSES.map(c => `<span class="chip${state.hidden.has(c) ? " off" : ""}" data-c="${c}"><i style="background:${COL[c]}"></i>${c} ${counts[c] || 0}</span>`).join("");
  $("chips").querySelectorAll(".chip").forEach(ch => ch.addEventListener("click", () => { const c = ch.dataset.c; state.hidden.has(c) ? state.hidden.delete(c) : state.hidden.add(c); render(); }));
  animateHints();
}
let hintAnim = null;
function animateHints() {                             // marching dashes on the ghost hints
  if (hintAnim || !$("showHints").checked) return;
  const t0 = performance.now();
  const step = () => { if (!state.res || !$("showHints").checked || !inView($("view"))) { hintAnim = null; return; } render(((performance.now() - t0) / 40) % 26, true); paintPadGhost((performance.now() - t0) / 40 % 26); hintAnim = setTimeout(step, 80); };
  hintAnim = setTimeout(step, 80);
}
const inView = el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
$("view").addEventListener("mousemove", e => {
  if (!state.res) return; const { W, H } = state.res.img, r = e.target.getBoundingClientRect();
  const x = Math.floor((e.clientX - r.left) * W / r.width), y = Math.floor((e.clientY - r.top) * H / r.height), i = y * W + x;
  const p = state.res.parts.filter(q => !state.hidden.has(q.name) && q.mask[i]).sort((a, b) => a.area - b.area)[0], tip = $("tip");
  if (!p) { tip.classList.add("hidden"); return; }
  const fl = p.flags ? " · " + Object.entries(p.flags).map(([k, v]) => `${k} ${v ? "✓" : "✗"}`).join(" · ") : "";
  tip.textContent = `${p.name} ${p.idx} · ${p.grade}${p.note ? " (" + p.note + ")" : ""}${fl} · conf ${p.conf.toFixed(2)}`;
  tip.style.left = Math.min(e.clientX - r.left + 14, r.width - 260) + "px"; tip.style.top = (e.clientY - r.top + 14) + "px"; tip.classList.remove("hidden");
});
$("view").addEventListener("mouseleave", () => $("tip").classList.add("hidden"));

function paintPadGhost(offset = 0) {
  const g = $("padGhost").getContext("2d"); g.clearRect(0, 0, 960, 720);
  if (!state.res?.fromPad || !$("padHints").checked) return;
  const { W, H } = state.res.img; g.save(); g.scale(960 / W, 720 / H); drawHints(g, state.res.parts, W, H, offset); g.restore();
}

// ------------------------------------------------------------------ detail grades + coach
function renderDetails() {
  const { parts } = state.res, graded = parts.filter(p => p.grade in GCOL);
  const n = g => graded.filter(p => p.grade === g).length, tot = Math.max(graded.length, 1);
  $("ladder").innerHTML = graded.length ? `<div class="gbar">${["B0", "B1", "B2"].map(g => n(g) ? `<span style="flex:${n(g)};background:${GCOL[g]};color:#fff">${g} · ${n(g)}</span>` : "").join("")}</div>` : `<p class="hint">No part could be graded. Try a clearer photo or draw bigger.</p>`;
  const steps = graded.map(p => [p, nextDetail(p)]).filter(([, d]) => d);
  $("coach").innerHTML = steps.length
    ? `<div class="advice"><b>Next details to draw</b><ul class="coachlist">${steps.map(([p, d]) => `<li><span class="pill" style="background:${GCOL[p.grade]};color:#fff">${p.name} ${p.idx} · ${p.grade} → B${+p.grade[1] + 1}</span>${TIPS[p.name][d]}</li>`).join("")}</ul><p class="hint" style="margin:0">The dashed red ghosts on the drawing show where. On the sketch pad, draw over them and the grades update.</p></div>`
    : graded.length ? `<div class="advice r0"><b>Every graded part is at B2.</b> All the detail types of the table are drawn.</div>` : "";
  const cards = $("cards"); cards.innerHTML = "";
  for (const p of parts) {
    const c = document.createElement("div"); c.className = "pcard";
    const head = `<div class="phead"><b>${p.name} ${p.idx}</b><span class="pill" style="background:${GCOL[p.grade] || "#e6e7e8"};color:${p.grade in GCOL ? "#fff" : "#111"}">${p.grade}</span></div>`;
    let body = "";
    if (p.flags && p.grade in GCOL) body = `<ul class="checks">${DETAILS[p.name].map(d => `<li class="${p.flags[d] ? "yes" : "no"}">${p.flags[d] ? "✓" : "✗"} ${d}</li>`).join("")}</ul>${p.grade === "B0" ? `<p class="hint" style="margin:0">${B0_TEXT[p.name]}</p>` : ""}`;
    else body = `<p class="hint" style="margin:0">${p.note || "not graded"}</p>`;
    c.innerHTML = head + `<div class="pev"></div>` + body + `<p class="mono" style="margin:0;color:var(--ink-soft)">conf ${p.conf.toFixed(2)}</p>`;
    const ev = c.querySelector(".pev");
    if (p.view) ev.appendChild(evidenceCanvas(p.view)); else ev.appendChild(crop(p));
    cards.appendChild(c);
  }
}
function crop(p) {
  const { img } = state.res, [x1, y1, x2, y2] = p.box, c = document.createElement("canvas"), s = 160 / Math.max(x2 - x1, y2 - y1, 1);
  c.width = Math.max(8, (x2 - x1) * s); c.height = Math.max(8, (y2 - y1) * s); c.getContext("2d").drawImage(img.canvas, x1, y1, x2 - x1, y2 - y1, 0, 0, c.width, c.height); return c;
}

// ------------------------------------------------------------------ 3D
async function build3d() {
  const { img, parts } = state.res;
  const sig = parts.filter(p => p.conf >= 0.3).map(p => p.name + p.box.map(v => Math.round(v / 8)).join(",")).join("|");
  if (sig === state.sig && state.house) return; state.sig = sig;
  const { buildHouse } = await import("./house3d.js?v=1");
  state.house?.dispose();
  state.house = parts.some(p => p.conf >= 0.3) ? buildHouse($("view3d"), img, parts) : null;
  if (!state.house) $("view3d").innerHTML = `<p class="hint" style="padding:24px">Nothing to build yet: no part was found.</p>`;
  else state.house.setAutoRotate($("spin").checked);
  $("night").textContent = "Night: light the windows";
}
$("replay").addEventListener("click", () => state.house?.replay());
$("night").addEventListener("click", () => { if (!state.house) return; const n = state.house.toggleNight(); $("night").textContent = n ? "Day" : "Night: light the windows"; });
$("spin").addEventListener("change", e => state.house?.setAutoRotate(e.target.checked));
$("dlGlb").addEventListener("click", async () => { if (state.house) save(await state.house.exportGLB(), "sketchplan_house.glb"); });
$("dl3dPng").addEventListener("click", () => { if (state.house) saveUrl(state.house.snapshot(), "sketchplan_house.png"); });

// ------------------------------------------------------------------ exports
$("dlPng").addEventListener("click", () => saveUrl($("view").toDataURL("image/png"), "sketchplan_reading.png"));
$("dlJson").addEventListener("click", () => {
  const { img, parts, label } = state.res;
  const out = { app: "SketchPlan", model: "YOLO11s-seg (House-Parts v6 fold 5)", source: label, size: [img.W, img.H],
    parts: parts.map(p => ({ class: p.name, index: p.idx, confidence: +p.conf.toFixed(3), box: p.box.map(v => +v.toFixed(1)), area_px: p.area, grade: p.grade, note: p.note || null, details: p.flags || null, next_detail: nextDetail(p) })) };
  save(new Blob([JSON.stringify(out, null, 2)], { type: "application/json" }), "sketchplan_reading.json");
});
function save(blob, name) { const u = URL.createObjectURL(blob); saveUrl(u, name); setTimeout(() => URL.revokeObjectURL(u), 4000); }
function saveUrl(u, name) { const a = document.createElement("a"); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
