# SketchPlan

**House drawings read, graded for detail, coached and built in 3D, entirely in the browser.**

Live: https://derrickmirindi.github.io/SketchPlan/

Draw a house on the sketch pad, drop a scan or photo, or use the camera. SketchPlan:

1. **Segments** chimney, clouds, door, roof, wall and window as instance masks with YOLO11s-seg (ONNX, WebGPU with a WASM fallback).
2. **Grades the detail** of every door, window, wall, roof and chimney from B0 to B2, a JavaScript port of section 9 of the
   training notebook: a canonical ROI (short side 160 px), an adaptive grey and saturation ink raster, the part's outline rim
   and the parts inside it excluded, and one detector per detail type.
3. **Shows its evidence** for every part: the lines, closed cells, marks and bands it found.
4. **Coaches**: the next missing detail type of each part is explained and ghost-drawn, as marching dashes, where it belongs.
   On the sketch pad the reading updates after every stroke, so drawing over a ghost raises the grade.
5. **Builds the drawing in 3D**: each part is extruded from its own outline and textured with the drawing at the exact pixels
   where it was drawn, so the child's strokes become the facade. The house assembles itself; night mode lights the windows;
   export to GLB.

The background is a three.js field of hand-drawn houses that draw themselves stroke by stroke in 3D space, with "boiling"
lines like frame-by-frame animation. After each reading, the outlines of your own drawing are drawn into the field in red.

| Part | B1 detail | B2 adds |
|---|---|---|
| Door | handle | inset panels |
| Window | outer frame | pane divisions |
| Wall | brick courses | base course |
| Roof | tile pattern | gutter |
| Chimney | cap | masonry pattern |
| Clouds | not graded | |

**The grade counts drawn details. It describes the drawing, not the artist, and must not be used to assess a child's ability,
development or wellbeing.**

## Model

YOLO11s-seg (10.1 M parameters) trained on House-Parts v6, fold 5 (Roboflow Universe, kyteai/house-parts, CC BY 4.0),
pooled and re-split 70/15/15 by source drawing (811 / 174 / 174 images). It ranked first of YOLOv8s-seg, YOLOv9c-seg, YOLO11s-seg
and YOLO26s-seg on validation mask mAP@50-95 (0.648). Test split: mask mAP@50 0.881, mask mAP@50-95 0.617, box mAP@50 0.890.
The four sample drawings are test images from that dataset.

## Privacy

Everything runs on your device. No drawing is uploaded; only the model file is cached by the browser.

## Files

- `index.html`, `css/style.css`: page and Müller-Brockmann grid layout
- `js/yolo.js`: ONNX inference, NMS, masks
- `js/grade.js`: B0–B2 detail grading (port of the notebook rules)
- `js/hints.js`: detail coach and ghost hints
- `js/pad.js`: sketch pad
- `js/house3d.js`: sketch-to-3D and GLB export
- `js/bg.js`: background motion
- `models/sketchplan_yolo11s_seg.onnx`: the model (40.6 MB)

Every asset and import carries the same `?v=N` tag; bump it on each deploy.
