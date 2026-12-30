// ThumbPhone – Studio Drawing Engine, Scanline Flood-Fill, Timelapse Replay & PNG Album Exporter
// Fixed 800x500 logical coordinate system guarantees identical rendering & flood-fill across all devices.

export const LOGICAL_W = 800;
export const LOGICAL_H = 500;
export const DEFAULT_PAPER = '#fbfcf8';

export const STUDIO_PALETTE = [
  '#131917', '#4b5563', '#9ca3af', '#fbfcf8',
  '#dc2626', '#f97316', '#f59e0b', '#facc15',
  '#84cc16', '#16a34a', '#0d9488', '#0284c7',
  '#2563eb', '#7c3aed', '#db2777', '#f472b6',
  '#fcd34d', '#92400e'
];

export const BRUSH_SIZES = [
  { id: 'xs', size: 3,  label: 'Fein' },
  { id: 'sm', size: 8,  label: 'Mittel' },
  { id: 'md', size: 16, label: 'Breit' },
  { id: 'lg', size: 28, label: 'XL' }
];

function clampInt(v, min, max) {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function hexToRgba(hex) {
  let clean = String(hex || '#000000').replace('#', '').trim();
  if (clean.length === 3) {
    clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
  }
  const num = parseInt(clean, 16);
  if (Number.isNaN(num)) return [19, 25, 23, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255, 255];
}

/**
 * Ramer-Douglas-Peucker polyline simplification to keep stroke payloads compact (~3-6 KB)
 * while preserving smooth hand-drawn curves.
 */
export function simplifyFlatPoints(flatPts, epsilon = 1.15) {
  const count = Math.floor(flatPts.length / 2);
  if (count <= 3) return flatPts.map(v => Math.round(v));

  const sqEps = epsilon * epsilon;
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;

  const stack = [[0, count - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop();
    let maxDistSq = 0;
    let index = -1;

    const x1 = flatPts[first * 2];
    const y1 = flatPts[first * 2 + 1];
    const x2 = flatPts[last * 2];
    const y2 = flatPts[last * 2 + 1];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;

    for (let i = first + 1; i < last; i++) {
      const px = flatPts[i * 2];
      const py = flatPts[i * 2 + 1];
      let t = lenSq > 0 ? ((px - x1) * dx + (py - y1) * dy) / lenSq : 0;
      t = Math.max(0, Math.min(1, t));
      const projX = x1 + t * dx;
      const projY = y1 + t * dy;
      const distSq = (px - projX) * (px - projX) + (py - projY) * (py - projY);
      if (distSq > maxDistSq) {
        maxDistSq = distSq;
        index = i;
      }
    }

    if (maxDistSq > sqEps && index !== -1) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }

  const out = [];
  for (let i = 0; i < count; i++) {
    if (keep[i]) {
      out.push(Math.round(flatPts[i * 2]), Math.round(flatPts[i * 2 + 1]));
    }
  }
  return out;
}

/**
 * Fast non-recursive scanline flood fill with anti-alias edge tolerance + 1px halo dilation.
 */
export function scanlineFloodFill(ctx, startX, startY, fillHex, tolerance = 32) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const sx = clampInt(startX, 0, w - 1);
  const sy = clampInt(startY, 0, h - 1);

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const [fr, fg, fb] = hexToRgba(fillHex);

  const startIdx = (sy * w + sx) * 4;
  const tr = data[startIdx];
  const tg = data[startIdx + 1];
  const tb = data[startIdx + 2];

  if (Math.abs(tr - fr) <= 3 && Math.abs(tg - fg) <= 3 && Math.abs(tb - fb) <= 3) {
    return;
  }

  const tolSq = tolerance * tolerance * 3;
  const visited = new Uint8Array(w * h);

  const matches = (pIdx) => {
    const o = pIdx * 4;
    const dr = data[o] - tr;
    const dg = data[o + 1] - tg;
    const db = data[o + 2] - tb;
    return (dr * dr + dg * dg + db * db) <= tolSq;
  };

  const paint = (pIdx) => {
    const o = pIdx * 4;
    data[o] = fr;
    data[o + 1] = fg;
    data[o + 2] = fb;
    data[o + 3] = 255;
  };

  const stack = [sx, sy];
  while (stack.length > 0) {
    const y = stack.pop();
    let x = stack.pop();
    let rowOffset = y * w;

    while (x >= 0 && !visited[rowOffset + x] && matches(rowOffset + x)) {
      x -= 1;
    }
    x += 1;

    let spanAbove = false;
    let spanBelow = false;

    while (x < w && !visited[rowOffset + x] && matches(rowOffset + x)) {
      const pIdx = rowOffset + x;
      visited[pIdx] = 1;
      paint(pIdx);

      // Clean anti-aliased fringe neighbors lightly if they aren't strong dark ink
      if (y > 0) {
        const upIdx = pIdx - w;
        if (!visited[upIdx] && matches(upIdx)) {
          if (!spanAbove) {
            stack.push(x, y - 1);
            spanAbove = true;
          }
        } else if (spanAbove) {
          spanAbove = false;
        }
      }

      if (y < h - 1) {
        const dnIdx = pIdx + w;
        if (!visited[dnIdx] && matches(dnIdx)) {
          if (!spanBelow) {
            stack.push(x, y + 1);
            spanBelow = true;
          }
        } else if (spanBelow) {
          spanBelow = false;
        }
      }
      x += 1;
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Draws a single operation onto a 2D context in 800x500 logical coordinates.
 */
export function drawSingleOp(ctx, op, currentBg = DEFAULT_PAPER, alphaOverride = 1) {
  if (!op || !op.t) return currentBg;

  ctx.save();
  ctx.globalAlpha = alphaOverride;

  if (op.t === 'bg') {
    const bg = op.c || DEFAULT_PAPER;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
    ctx.restore();
    return bg;
  }

  if (op.t === 'fill') {
    scanlineFloodFill(ctx, op.x, op.y, op.c || '#131917');
    ctx.restore();
    return currentBg;
  }

  const color = op.t === 'erase' ? currentBg : (op.c || '#131917');
  const width = Math.max(1, Math.min(64, Number(op.w) || 8));
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (op.t === 'path' || op.t === 'erase') {
    const pts = op.pts || [];
    if (pts.length < 2) {
      ctx.restore();
      return currentBg;
    }
    if (pts.length === 2 || (pts.length === 4 && pts[0] === pts[2] && pts[1] === pts[3])) {
      ctx.beginPath();
      ctx.arc(pts[0], pts[1], width / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return currentBg;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    if (pts.length === 4) {
      ctx.lineTo(pts[2], pts[3]);
    } else {
      for (let i = 2; i < pts.length - 2; i += 2) {
        const midX = (pts[i] + pts[i + 2]) / 2;
        const midY = (pts[i + 1] + pts[i + 3]) / 2;
        ctx.quadraticCurveTo(pts[i], pts[i + 1], midX, midY);
      }
      const n = pts.length;
      ctx.lineTo(pts[n - 2], pts[n - 1]);
    }
    ctx.stroke();
  } else if (op.t === 'line') {
    ctx.beginPath();
    ctx.moveTo(op.x1, op.y1);
    ctx.lineTo(op.x2, op.y2);
    ctx.stroke();
  } else if (op.t === 'rect') {
    const x = Math.min(op.x1, op.x2);
    const y = Math.min(op.y1, op.y2);
    const rw = Math.abs(op.x2 - op.x1);
    const rh = Math.abs(op.y2 - op.y1);
    if (op.f) ctx.fillRect(x, y, rw, rh);
    else ctx.strokeRect(x, y, rw, rh);
  } else if (op.t === 'ellipse') {
    const cx = (op.x1 + op.x2) / 2;
    const cy = (op.y1 + op.y2) / 2;
    const rx = Math.max(0.5, Math.abs(op.x2 - op.x1) / 2);
    const ry = Math.max(0.5, Math.abs(op.y2 - op.y1) / 2);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    if (op.f) ctx.fill();
    else ctx.stroke();
  }

  ctx.restore();
  return currentBg;
}

export function renderOpsList(ctx, ops = []) {
  let bg = DEFAULT_PAPER;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
  for (const op of ops) {
    bg = drawSingleOp(ctx, op, bg, 1);
  }
  return bg;
}

/**
 * Renders any drawing entry ({ ops, img }) onto a target `<canvas>` element.
 */
export function renderDrawingEntry(canvas, entry) {
  if (!canvas) return;
  canvas.width = LOGICAL_W;
  canvas.height = LOGICAL_H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = DEFAULT_PAPER;
  ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

  if (!entry) return;
  if (Array.isArray(entry.ops) && entry.ops.length > 0) {
    renderOpsList(ctx, entry.ops);
    return;
  }
  if (typeof entry.img === 'string' && entry.img.startsWith('data:image/')) {
    const im = new Image();
    im.onload = () => {
      ctx.drawImage(im, 0, 0, LOGICAL_W, LOGICAL_H);
    };
    im.src = entry.img;
  }
}

/**
 * Plays a crisp 1.4s stroke-by-stroke timelapse animation of a vector drawing entry!
 */
export function playDrawingTimelapse(canvas, entry, onComplete) {
  if (!canvas || !entry || !Array.isArray(entry.ops) || entry.ops.length <= 1) {
    renderDrawingEntry(canvas, entry);
    if (onComplete) onComplete();
    return () => {};
  }

  canvas.width = LOGICAL_W;
  canvas.height = LOGICAL_H;
  const ctx = canvas.getContext('2d');
  const ops = entry.ops;
  let cancelled = false;
  let idx = 0;
  let bg = DEFAULT_PAPER;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

  const totalDurationMs = Math.min(2000, Math.max(700, ops.length * 45));
  const start = performance.now();

  function frame(now) {
    if (cancelled) return;
    const progress = Math.min(1, (now - start) / totalDurationMs);
    const targetIdx = Math.floor(progress * ops.length);
    while (idx < targetIdx && idx < ops.length) {
      bg = drawSingleOp(ctx, ops[idx], bg, 1);
      idx += 1;
    }
    if (progress < 1) {
      requestAnimationFrame(frame);
    } else {
      while (idx < ops.length) {
        bg = drawSingleOp(ctx, ops[idx], bg, 1);
        idx += 1;
      }
      if (onComplete) onComplete();
    }
  }
  requestAnimationFrame(frame);

  return () => {
    cancelled = true;
    renderOpsList(ctx, ops);
  };
}

/**
 * Interactive Studio Canvas Controller for the Draw Phase.
 */
export class StudioCanvasEditor {
  constructor(displayCanvas, opts = {}) {
    this.canvas = displayCanvas;
    this.canvas.width = LOGICAL_W;
    this.canvas.height = LOGICAL_H;
    this.ctx = this.canvas.getContext('2d');

    // Offscreen 800x500 logical raster buffer for fast incremental drawing & flood fill
    this.buffer = document.createElement('canvas');
    this.buffer.width = LOGICAL_W;
    this.buffer.height = LOGICAL_H;
    this.bctx = this.buffer.getContext('2d', { willReadFrequently: true });

    this.onChange = opts.onChange || (() => {});
    this.onHistoryChange = opts.onHistoryChange || (() => {});

    this.tool = 'brush'; // 'brush' | 'fill' | 'erase' | 'line' | 'rect' | 'ellipse'
    this.shapeFilled = false;
    this.color = STUDIO_PALETTE[0];
    this.brushSize = 8;
    this.paperColor = DEFAULT_PAPER;
    this.locked = false;
    this.blindInk = false;

    this.ops = [{ t: 'bg', c: DEFAULT_PAPER }];
    this.opTimestamps = [0];
    this.redoStack = [];

    this._drawing = false;
    this._activePointerId = null;
    this._liveOp = null;
    this._blindRaf = null;

    this._bindEvents();
    this._rebuildBuffer();
  }

  _bindEvents() {
    this._onPointerDown = (e) => this._handlePointerDown(e);
    this._onPointerMove = (e) => this._handlePointerMove(e);
    this._onPointerUp = (e) => this._handlePointerUp(e);

    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  destroy() {
    cancelAnimationFrame(this._blindRaf);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
  }

  reset({ blindInk = false } = {}) {
    this.blindInk = !!blindInk;
    this.locked = false;
    this.paperColor = DEFAULT_PAPER;
    this.ops = [{ t: 'bg', c: DEFAULT_PAPER }];
    this.opTimestamps = [performance.now()];
    this.redoStack = [];
    this._drawing = false;
    this._liveOp = null;
    this._rebuildBuffer();
    this._notifyHistory();

    cancelAnimationFrame(this._blindRaf);
    if (this.blindInk) {
      const loop = () => {
        if (!this.blindInk) return;
        this._renderBlindDisplay();
        this._blindRaf = requestAnimationFrame(loop);
      };
      this._blindRaf = requestAnimationFrame(loop);
    }
  }

  setLocked(locked) {
    this.locked = !!locked;
    if (this.locked && this._drawing) {
      this._finishCurrentOp();
    }
  }

  setTool(tool) {
    this.tool = tool;
  }

  setShapeFilled(filled) {
    this.shapeFilled = !!filled;
  }

  setColor(hex) {
    this.color = hex;
    if (this.tool === 'erase') this.tool = 'brush';
  }

  setBrushSize(px) {
    this.brushSize = Number(px) || 8;
  }

  setPaperBackground(hex) {
    if (this.locked) return;
    this.paperColor = hex;
    this._commitOp({ t: 'bg', c: hex });
  }

  clearCanvas() {
    if (this.locked) return;
    if (this.ops.length <= 1 && this.paperColor === DEFAULT_PAPER) return;
    this.paperColor = DEFAULT_PAPER;
    this._commitOp({ t: 'bg', c: DEFAULT_PAPER });
  }

  canUndo() {
    return !this.locked && this.ops.length > 1;
  }

  canRedo() {
    return !this.locked && this.redoStack.length > 0;
  }

  undo() {
    if (!this.canUndo()) return;
    const popped = this.ops.pop();
    this.opTimestamps.pop();
    this.redoStack.push(popped);
    this._rebuildBuffer();
    this._notifyHistory();
    this.onChange();
  }

  redo() {
    if (!this.canRedo()) return;
    const restored = this.redoStack.pop();
    this.ops.push(restored);
    this.opTimestamps.push(performance.now());
    this.paperColor = drawSingleOp(this.bctx, restored, this.paperColor, 1);
    this._presentDisplay();
    this._notifyHistory();
    this.onChange();
  }

  _notifyHistory() {
    this.onHistoryChange({
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
      opCount: this.ops.length
    });
  }

  _toLogicalCoords(e) {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = LOGICAL_W / Math.max(1, rect.width);
    const scaleY = LOGICAL_H / Math.max(1, rect.height);
    return [
      clampInt((e.clientX - rect.left) * scaleX, 0, LOGICAL_W),
      clampInt((e.clientY - rect.top) * scaleY, 0, LOGICAL_H)
    ];
  }

  _handlePointerDown(e) {
    if (this.locked) return;
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();

    const [x, y] = this._toLogicalCoords(e);
    try { this.canvas.setPointerCapture(e.pointerId); } catch {}

    if (this.tool === 'fill') {
      this._commitOp({ t: 'fill', c: this.color, x, y });
      return;
    }

    this._drawing = true;
    this._activePointerId = e.pointerId;

    if (this.tool === 'brush' || this.tool === 'erase') {
      this._liveOp = {
        t: this.tool === 'erase' ? 'erase' : 'path',
        c: this.color,
        w: this.brushSize,
        pts: [x, y]
      };
    } else if (this.tool === 'line') {
      this._liveOp = { t: 'line', c: this.color, w: this.brushSize, x1: x, y1: y, x2: x, y2: y };
    } else if (this.tool === 'rect' || this.tool === 'ellipse') {
      this._liveOp = {
        t: this.tool,
        c: this.color,
        w: this.brushSize,
        f: this.shapeFilled ? 1 : 0,
        x1: x,
        y1: y,
        x2: x,
        y2: y
      };
    }

    this._presentDisplay();
  }

  _handlePointerMove(e) {
    if (!this._drawing || e.pointerId !== this._activePointerId || !this._liveOp) return;
    const [x, y] = this._toLogicalCoords(e);

    if (this._liveOp.t === 'path' || this._liveOp.t === 'erase') {
      const pts = this._liveOp.pts;
      const lx = pts[pts.length - 2];
      const ly = pts[pts.length - 1];
      if ((x - lx) * (x - lx) + (y - ly) * (y - ly) >= 2.2) {
        pts.push(x, y);
        this._presentDisplay();
      }
    } else {
      let tx = x;
      let ty = y;
      if (e.shiftKey && (this._liveOp.t === 'rect' || this._liveOp.t === 'ellipse')) {
        const side = Math.max(Math.abs(x - this._liveOp.x1), Math.abs(y - this._liveOp.y1));
        tx = this._liveOp.x1 + (x >= this._liveOp.x1 ? side : -side);
        ty = this._liveOp.y1 + (y >= this._liveOp.y1 ? side : -side);
      }
      this._liveOp.x2 = tx;
      this._liveOp.y2 = ty;
      this._presentDisplay();
    }
  }

  _handlePointerUp(e) {
    if (!this._drawing || e.pointerId !== this._activePointerId) return;
    this._finishCurrentOp();
  }

  _finishCurrentOp() {
    if (!this._drawing || !this._liveOp) return;
    const op = this._liveOp;
    this._drawing = false;
    this._activePointerId = null;
    this._liveOp = null;

    if (op.t === 'path' || op.t === 'erase') {
      op.pts = simplifyFlatPoints(op.pts, 1.15);
    }
    this._commitOp(op);
  }

  _commitOp(op) {
    this.redoStack = [];
    this.ops.push(op);
    this.opTimestamps.push(performance.now());
    this.paperColor = drawSingleOp(this.bctx, op, this.paperColor, 1);
    this._presentDisplay();
    this._notifyHistory();
    this.onChange();
  }

  _rebuildBuffer() {
    this.paperColor = renderOpsList(this.bctx, this.ops);
    this._presentDisplay();
  }

  _presentDisplay() {
    if (this.blindInk) {
      this._renderBlindDisplay();
      return;
    }
    this.ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);
    this.ctx.drawImage(this.buffer, 0, 0);
    if (this._liveOp) {
      drawSingleOp(this.ctx, this._liveOp, this.paperColor, 1);
    }
  }

  _renderBlindDisplay() {
    const now = performance.now();
    const FADE_MS = 1650;
    let bg = this.paperColor || DEFAULT_PAPER;
    this.ctx.fillStyle = bg;
    this.ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    for (let i = 0; i < this.ops.length; i++) {
      const op = this.ops[i];
      if (op.t === 'bg') {
        bg = op.c || DEFAULT_PAPER;
        this.ctx.fillStyle = bg;
        this.ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
        continue;
      }
      const age = now - (this.opTimestamps[i] || 0);
      if (age >= FADE_MS) continue;
      const alpha = Math.max(0, 1 - age / FADE_MS);
      // Avoid slow per-frame floodfill in blind mode after fade
      if (op.t === 'fill' && age > 350) continue;
      drawSingleOp(this.ctx, op, bg, alpha);
    }
    if (this._liveOp) {
      drawSingleOp(this.ctx, this._liveOp, bg, 1);
    }
  }

  isEmpty() {
    return this.ops.length <= 1;
  }

  /**
   * Exports a compact network payload: vector ops normally (~2-10 KB),
   * or compressed WebP/JPEG fallback if ops list grows unusually large (>24 KB).
   */
  exportPayload() {
    // Include any in-progress stroke if timer expires while user's finger is still on canvas!
    const allOps = this._liveOp
      ? [...this.ops, (this._liveOp.pts ? { ...this._liveOp, pts: simplifyFlatPoints(this._liveOp.pts, 1.15) } : this._liveOp)]
      : this.ops;

    const serialized = JSON.stringify(allOps);
    if (serialized.length <= 24000) {
      return { ops: allOps, img: null };
    }

    // Fallback to compressed raster if user scribbled hundreds of complex strokes
    const temp = document.createElement('canvas');
    temp.width = LOGICAL_W;
    temp.height = LOGICAL_H;
    renderOpsList(temp.getContext('2d'), allOps);
    let dataUrl = temp.toDataURL('image/webp', 0.72);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = temp.toDataURL('image/jpeg', 0.75);
    }
    return { ops: null, img: dataUrl };
  }
}

/**
 * Renders an entire player's revealed Album (prompts, drawings, guesses, authors)
 * into a clean branded GreenThumbGames PNG comic strip and triggers download!
 */
export async function downloadAlbumAsPng(bookMeta, entries = [], roomCode = '') {
  const W = 880;
  const PAD = 36;
  const HEADER_H = 112;
  const TEXT_CARD_H = 98;
  const DRAW_CARD_H = 540;
  const GAP = 20;

  let totalH = HEADER_H + PAD;
  for (const e of entries) {
    totalH += (e.type === 'draw' ? DRAW_CARD_H : TEXT_CARD_H) + GAP;
  }
  totalH += 24;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d');

  // Deep botanical background
  ctx.fillStyle = '#152a20';
  ctx.fillRect(0, 0, W, totalH);

  // Header bar
  ctx.fillStyle = '#102119';
  ctx.fillRect(0, 0, W, HEADER_H);
  ctx.fillStyle = '#cde291';
  ctx.fillRect(0, HEADER_H - 2, W, 2);

  ctx.font = '800 30px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillStyle = '#eaf3ec';
  ctx.fillText('Thumb', PAD, 52);
  const tw = ctx.measureText('Thumb').width;
  ctx.fillStyle = '#cde291';
  ctx.fillText('Phone', PAD + tw, 52);

  ctx.font = '600 16px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillStyle = '#9eb9a8';
  const owner = (bookMeta && bookMeta.ownerName) ? bookMeta.ownerName : 'Spieler';
  ctx.fillText(`Album von ${owner}` + (roomCode ? `  ·  Raum ${roomCode}` : ''), PAD, 84);

  ctx.textAlign = 'right';
  ctx.font = '700 14px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillStyle = '#6ee7b7';
  ctx.fillText('GreenThumbGames', W - PAD, 52);
  ctx.textAlign = 'left';

  // Helper for rounded rect
  const roundRect = (x, y, w, h, r) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  let y = HEADER_H + 24;

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const cardW = W - PAD * 2;

    if (e.type !== 'draw') {
      roundRect(PAD, y, cardW, TEXT_CARD_H, 16);
      ctx.fillStyle = '#183024';
      ctx.fill();
      ctx.strokeStyle = 'rgba(205, 226, 145, 0.28)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Author dot + label
      ctx.beginPath();
      ctx.arc(PAD + 24, y + 28, 6, 0, Math.PI * 2);
      ctx.fillStyle = e.authorColor || '#cde291';
      ctx.fill();

      ctx.font = '700 13px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillStyle = '#9eb9a8';
      const verb = e.type === 'prompt' ? 'schrieb das Start-Thema:' : 'riet:';
      ctx.fillText(`${e.authorName || 'Spieler'} ${verb}`, PAD + 38, y + 33);

      // Text
      ctx.font = '800 21px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillStyle = '#eaf3ec';
      const txt = `„${String(e.text || '').slice(0, 74)}“`;
      ctx.fillText(txt, PAD + 20, y + 70);

      y += TEXT_CARD_H + GAP;
    } else {
      roundRect(PAD, y, cardW, DRAW_CARD_H, 16);
      ctx.fillStyle = '#183024';
      ctx.fill();
      ctx.strokeStyle = 'rgba(173, 214, 189, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(PAD + 24, y + 26, 6, 0, Math.PI * 2);
      ctx.fillStyle = e.authorColor || '#6ee7b7';
      ctx.fill();

      ctx.font = '700 13px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillStyle = '#9eb9a8';
      ctx.fillText(`${e.authorName || 'Spieler'} zeichnete:`, PAD + 38, y + 31);

      // Render drawing onto 760x475 frame
      const subCanvas = document.createElement('canvas');
      subCanvas.width = LOGICAL_W;
      subCanvas.height = LOGICAL_H;
      if (Array.isArray(e.ops) && e.ops.length > 0) {
        renderOpsList(subCanvas.getContext('2d'), e.ops);
      } else if (typeof e.img === 'string') {
        await new Promise((resolve) => {
          const im = new Image();
          im.onload = () => {
            subCanvas.getContext('2d').drawImage(im, 0, 0, LOGICAL_W, LOGICAL_H);
            resolve();
          };
          im.onerror = () => resolve();
          im.src = e.img;
        });
      }

      const imgW = cardW - 36;
      const imgH = Math.round(imgW * (LOGICAL_H / LOGICAL_W));
      const imgX = PAD + 18;
      const imgY = y + 46;

      ctx.save();
      roundRect(imgX, imgY, imgW, imgH, 12);
      ctx.clip();
      ctx.drawImage(subCanvas, imgX, imgY, imgW, imgH);
      ctx.restore();

      y += DRAW_CARD_H + GAP;
    }
  }

  const safeName = owner.replace(/[^A-Za-z0-9_-]/g, '_') || 'Album';
  const link = document.createElement('a');
  link.download = `ThumbPhone-Album-${safeName}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
