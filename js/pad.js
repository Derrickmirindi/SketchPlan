// Sketch pad: draw a house with pencil, felt-tip or crayons; every finished stroke can trigger a live reading.
export const TOOLS = {
  pencil: { color: "#4a4a4a", width: 3, alpha: 0.9 }, pen: { color: "#111111", width: 4, alpha: 1 },
  red: { color: "#d7263d", width: 9, alpha: 0.85, crayon: true }, blue: { color: "#2e86de", width: 9, alpha: 0.85, crayon: true },
  yellow: { color: "#f7c600", width: 9, alpha: 0.85, crayon: true }, green: { color: "#2e9e5b", width: 9, alpha: 0.85, crayon: true },
  brown: { color: "#8b5a2b", width: 9, alpha: 0.85, crayon: true }, eraser: { color: "#ffffff", width: 26, alpha: 1 },
};

export function initPad(canvas, ghost, onStroke) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true }), W = canvas.width, H = canvas.height;
  let tool = TOOLS.pencil, scale = 1, drawing = false, last = null, undo = [];
  const clear = () => { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H); };
  clear();
  const pt = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height, p: e.pressure || 0.5 }; };
  function seg(a, b) {
    const w = tool.width * scale * (0.6 + 0.8 * b.p);
    ctx.globalAlpha = tool.alpha; ctx.strokeStyle = tool.color; ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (tool.crayon) {                                  // waxy texture: several thin offset passes with gaps
      for (let k = 0; k < 4; k++) {
        const o = (k - 1.5) * w / 4, nx = -(b.y - a.y), ny = b.x - a.x, L = Math.hypot(nx, ny) || 1;
        ctx.lineWidth = w / 3; ctx.globalAlpha = tool.alpha * (0.5 + 0.5 * Math.random());
        ctx.beginPath(); ctx.moveTo(a.x + nx / L * o, a.y + ny / L * o); ctx.lineTo(b.x + nx / L * o, b.y + ny / L * o); ctx.stroke();
      }
    } else { ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    ctx.globalAlpha = 1;
  }
  canvas.addEventListener("pointerdown", e => {
    e.preventDefault(); canvas.setPointerCapture(e.pointerId);
    undo.push(ctx.getImageData(0, 0, W, H)); if (undo.length > 30) undo.shift();
    drawing = true; last = pt(e); seg(last, { ...last, x: last.x + 0.1 });
  });
  canvas.addEventListener("pointermove", e => { if (!drawing) return; for (const ev of e.getCoalescedEvents?.() || [e]) { const p = pt(ev); seg(last, p); last = p; } });
  const end = () => { if (!drawing) return; drawing = false; onStroke?.(); };
  canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end); canvas.addEventListener("pointerleave", end);
  return {
    setTool(name) { tool = TOOLS[name]; },
    setScale(v) { scale = v; },
    undo() { if (undo.length) { ctx.putImageData(undo.pop(), 0, 0); onStroke?.(); } },
    clear() { undo.push(ctx.getImageData(0, 0, W, H)); clear(); ghost.getContext("2d").clearRect(0, 0, W, H); onStroke?.(true); },
    load(img) { undo.push(ctx.getImageData(0, 0, W, H)); clear(); const r = Math.min(W / img.width, H / img.height); ctx.drawImage(img, (W - img.width * r) / 2, (H - img.height * r) / 2, img.width * r, img.height * r); onStroke?.(); },
    isBlank() { const d = ctx.getImageData(0, 0, W, H).data; for (let i = 0; i < d.length; i += 16) if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) return false; return true; },
    canvas,
  };
}
