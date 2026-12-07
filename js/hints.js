// Detail coach: for every graded part, the next missing detail type, explained and ghost-drawn where it belongs.
export const TIPS = {
  Door: { handle: "Draw a small handle or knob near the edge of the door.", "inset panels": "Add inset panels: two rectangles inside the door." },
  Window: { "outer frame": "Draw a second outline just inside the window, as a frame.", "pane divisions": "Divide the glass into panes with a cross." },
  Wall: { "brick courses": "Fill the wall with rows of bricks: evenly spaced horizontal lines.", "base course": "Mark a base course: a band along the bottom of the wall." },
  Roof: { "tile pattern": "Cover the roof with rows of tiles.", gutter: "Add a gutter: two close lines along the lower edge of the roof." },
  Chimney: { cap: "Put a cap on top of the chimney: a slightly wider band.", "masonry pattern": "Draw masonry on the stack: a few rows of brick lines." },
};
const CLIP = new Set(["inset panels", "pane divisions", "brick courses", "base course", "tile pattern", "masonry pattern"]);

export function nextDetail(part) {
  if (!part.flags || part.grade === "n/a" || part.grade === "B2") return null;
  const missing = Object.entries(part.flags).find(([, v]) => !v);
  return missing ? missing[0] : null;
}

function shape(ctx, detail, [x1, y1, x2, y2]) {
  const w = x2 - x1, h = y2 - y1, m = Math.min(w, h);
  ctx.beginPath();
  switch (detail) {
    case "handle": ctx.arc(x1 + 0.8 * w, y1 + 0.55 * h, Math.max(3, 0.06 * w), 0, 2 * Math.PI); break;
    case "inset panels": ctx.rect(x1 + 0.18 * w, y1 + 0.12 * h, 0.64 * w, 0.3 * h); ctx.rect(x1 + 0.18 * w, y1 + 0.52 * h, 0.64 * w, 0.3 * h); break;
    case "outer frame": ctx.rect(x1 + 0.13 * m, y1 + 0.13 * m, w - 0.26 * m, h - 0.26 * m); break;
    case "pane divisions": ctx.moveTo(x1 + w / 2, y1); ctx.lineTo(x1 + w / 2, y2); ctx.moveTo(x1, y1 + h / 2); ctx.lineTo(x2, y1 + h / 2); break;
    case "brick courses": case "masonry pattern": {
      const top = detail === "masonry pattern" ? y1 + 0.35 * h : y1, n = detail === "masonry pattern" ? 3 : 6, step = (y2 - top) / (n + 1), bw = Math.max(10, 0.14 * w);
      for (let i = 1; i <= n; i++) {
        const y = top + i * step; ctx.moveTo(x1, y); ctx.lineTo(x2, y);
        for (let x = x1 + (i % 2 ? bw / 2 : 0); x < x2; x += bw) { ctx.moveTo(x, y); ctx.lineTo(x, y + step); }
      }
      break;
    }
    case "base course": { const y = y2 - 0.12 * h; ctx.moveTo(x1, y); ctx.lineTo(x2, y); for (let x = x1; x < x2; x += Math.max(8, 0.06 * w)) { ctx.moveTo(x, y); ctx.lineTo(x + 0.04 * w, y2); } break; }
    case "tile pattern": {
      const r = Math.max(6, 0.05 * w);
      for (let y = y1 + 0.3 * h; y < y2 - r; y += 1.6 * r) for (let x = x1; x < x2; x += 2 * r) { ctx.moveTo(x + 2 * r, y); ctx.arc(x + r, y, r, 0, Math.PI); }
      break;
    }
    case "gutter": ctx.moveTo(x1, y2 - 0.02 * h); ctx.lineTo(x2, y2 - 0.02 * h); ctx.moveTo(x1, y2 + 0.05 * h); ctx.lineTo(x2, y2 + 0.05 * h); break;
    case "cap": ctx.rect(x1 - 0.14 * w, y1 - 0.05 * h, 1.28 * w, 0.14 * h); break;
  }
  ctx.stroke();
}

// Draw the ghost hints on ctx (drawing pixels). parts need { box, mask, flags, grade }. offset animates the dashes.
export function drawHints(ctx, parts, W, H, offset = 0) {
  const tmp = document.createElement("canvas"); tmp.width = W; tmp.height = H;
  for (const p of parts) {
    const d = nextDetail(p); if (!d) continue;
    const t = tmp.getContext("2d"); t.clearRect(0, 0, W, H);
    t.strokeStyle = "#c8102e"; t.lineWidth = Math.max(2, Math.min(W, H) / 220); t.setLineDash([7, 6]); t.lineDashOffset = -offset; t.lineCap = "round";
    shape(t, d, p.box);
    if (CLIP.has(d)) {                                 // keep the hint inside the part
      const mc = maskCanvas(p, W, H); t.globalCompositeOperation = "destination-in"; t.drawImage(mc, 0, 0); t.globalCompositeOperation = "source-over";
    }
    ctx.drawImage(tmp, 0, 0);
  }
}
function maskCanvas(p, W, H) {
  if (p._mc) return p._mc;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d"), im = x.createImageData(W, H);
  for (let i = 0; i < W * H; i++) if (p.mask[i]) im.data[4 * i + 3] = 255;
  x.putImageData(im, 0, 0); p._mc = c; return c;
}
