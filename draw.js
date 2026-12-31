/* Drawing canvas: shapes are kept as vectors and exported as PNG */

const PAGE = { width: 1600, height: 1000 };
const EXPORT_SCALE = 2;
const FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";
const COLORS = ["#111827", "#6b7280", "#e5383b", "#f58a07", "#f2c200", "#2a9d4a", "#1b74ff", "#8b3ffd"];
const TOOL_KEYS = { h: "hand", p: "pen", m: "marker", e: "eraser", l: "line", a: "arrow", r: "rect", o: "ellipse", t: "text" };

const drawView = document.getElementById("drawing");
const drawSvg = drawView.querySelector("svg");
const drawInput = document.getElementById("drawtext");
const drawBar = document.getElementById("drawbar");
const customColor = document.getElementById("customcolor");

let tool = "pen";
let color = COLORS[0];
let size = 6;
let draft = null;
let typing = null;
let undoStack = [];
let redoStack = [];

const round = (n) => Math.round(n * 10) / 10;
const fontSize = (width) => 16 + width * 4;

function pathOf(name, points, width) {
  const [a, b] = [points[0], points.at(-1)].map((p) => ({ x: round(p.x), y: round(p.y) }));
  if (name === "rect") return `M${a.x} ${a.y}H${b.x}V${b.y}H${a.x}Z`;
  if (name === "ellipse") {
    const rx = round(Math.abs(b.x - a.x) / 2);
    const ry = round(Math.abs(b.y - a.y) / 2);
    const left = Math.min(a.x, b.x);
    const y = round((a.y + b.y) / 2);
    return `M${left} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
  }
  if (name === "line" || name === "arrow") {
    let d = `M${a.x} ${a.y}L${b.x} ${b.y}`;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (name === "arrow" && length) {
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const head = Math.min(length, Math.max(18, width * 4));
      const wing = (turn) => `${round(b.x - head * Math.cos(angle + turn))} ${round(b.y - head * Math.sin(angle + turn))}`;
      d += `M${wing(0.5)}L${b.x} ${b.y}L${wing(-0.5)}`;
    }
    return d;
  }
  // Curves through the midpoints smooth freehand strokes
  let d = `M${a.x} ${a.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const next = points[i + 1];
    d += `Q${round(p.x)} ${round(p.y)} ${round((p.x + next.x) / 2)} ${round((p.y + next.y) / 2)}`;
  }
  return points.length > 1 ? `${d}L${b.x} ${b.y}` : `${d}l0.01 0`;
}

// Shift keeps lines at 45° steps and shapes square
function constrain(name, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (name === "line" || name === "arrow") {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const length = Math.hypot(dx, dy);
    return { x: a.x + length * Math.cos(angle), y: a.y + length * Math.sin(angle) };
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: a.x + side * (Math.sign(dx) || 1), y: a.y + side * (Math.sign(dy) || 1) };
}

/* Rendering */

function shapeElement(s) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", s.text ? "text" : "path");
  const attributes = s.text
    ? { x: s.x, y: s.y, fill: s.color, "font-size": s.font, "font-family": FONT }
    : { d: s.d, stroke: s.color, "stroke-width": s.width, "stroke-opacity": s.opacity, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  if (s.text) el.textContent = s.text;
  return el;
}

function renderShapes(shapes) {
  drawSvg.replaceChildren(...shapes.map(shapeElement));
}

function rasterize(shapes) {
  const canvas = document.createElement("canvas");
  canvas.width = PAGE.width * EXPORT_SCALE;
  canvas.height = PAGE.height * EXPORT_SCALE;
  const ctx = canvas.getContext("2d");
  ctx.scale(EXPORT_SCALE, EXPORT_SCALE);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, PAGE.width, PAGE.height);
  ctx.lineCap = ctx.lineJoin = "round";
  for (const s of shapes) {
    ctx.globalAlpha = s.opacity ?? 1;
    if (s.text) {
      ctx.fillStyle = s.color;
      ctx.font = `${s.font}px ${FONT}`;
      ctx.fillText(s.text, s.x, s.y);
    } else {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.stroke(new Path2D(s.d));
    }
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Export failed"))), "image/png"));
}

/* Saving and undo */

async function newDrawing() {
  const c = makeClip(await rasterize([]));
  c.name = c.name.replace("clip-", "drawing-");
  c.drawing = [];
  add([c]);
  stage.focus();
}

// Refreshes the PNG used for the thumbnail and download
async function exportDrawing(c) {
  const shapes = c.drawing;
  const blob = await rasterize(shapes);
  if (c.drawing !== shapes || !clips.includes(c)) return;
  const oldUrl = c.url;
  c.blob = blob;
  c.stale = false;
  c.url = URL.createObjectURL(blob);
  fillThumb(c);
  URL.revokeObjectURL(oldUrl);
  persist(c);
}

function applyShapes(shapes) {
  const c = clip;
  c.drawing = shapes;
  c.stale = true;
  renderShapes(shapes);
  updateDrawBar();
  persist(c);
  clearTimeout(c.exportTimer);
  c.exportTimer = setTimeout(() => exportDrawing(c).catch(() => {}), 500);
}

function setShapes(shapes) {
  undoStack.push(clip.drawing);
  redoStack = [];
  applyShapes(shapes);
}

function stepHistory(from, to) {
  if (draft || !from.length) return;
  to.push(clip.drawing);
  applyShapes(from.pop());
}
const undo = () => stepHistory(undoStack, redoStack);
const redo = () => stepHistory(redoStack, undoStack);

function openDrawing(c) {
  undoStack = [];
  redoStack = [];
  draft = null;
  c.width = PAGE.width;
  c.height = PAGE.height;
  drawView.style.width = `${PAGE.width}px`;
  drawView.style.height = `${PAGE.height}px`;
  renderShapes(c.drawing);
  updateDrawBar();
}

async function clearDrawing() {
  const c = clip;
  if (!c.drawing.length) return;
  const yes = await askConfirm(c, "Start with a clean sheet?", "This clears everything you drew. Undo brings it back while the drawing is open.", "Clear");
  if (yes && c === clip) setShapes([]);
}

/* Pointer input */

const toPage = (p) => ({ x: (p.x - view.x) / view.scale, y: (p.y - view.y) / view.scale });

// Returns false when the press should move the canvas instead
function startDraw(e) {
  if (typing) {
    commitText();
    draft = { tool: "none" };
    return true;
  }
  const p = toPage(stagePoint(e));
  if (tool === "hand" || p.x < 0 || p.y < 0 || p.x > PAGE.width || p.y > PAGE.height) return false;
  draft = { tool, points: [p] };
  if (tool === "text") return true;
  if (tool === "eraser") {
    draft.shapes = clip.drawing;
    erase(p, p);
    return true;
  }
  const marker = tool === "marker";
  draft.shape = { color, width: marker ? size * 4 : size, opacity: marker ? 0.35 : 1 };
  draft.shape.d = pathOf("pen", draft.points);
  draft.element = shapeElement(draft.shape);
  drawSvg.append(draft.element);
  return true;
}

function moveDraw(e) {
  if (draft.tool === "none" || draft.tool === "text") return;
  if (draft.tool === "eraser") {
    const p = toPage(stagePoint(e));
    erase(draft.points[0], p);
    draft.points = [p];
    return;
  }
  const freehand = draft.tool === "pen" || draft.tool === "marker";
  if (freehand) {
    const events = e.getCoalescedEvents?.() || [];
    for (const event of events.length ? events : [e]) draft.points.push(toPage(stagePoint(event)));
  } else {
    const start = draft.points[0];
    const end = toPage(stagePoint(e));
    draft.points = [start, e.shiftKey ? constrain(draft.tool, start, end) : end];
  }
  draft.shape.d = pathOf(draft.tool, draft.points, draft.shape.width);
  draft.element.setAttribute("d", draft.shape.d);
}

function endDraw() {
  const done = draft;
  draft = null;
  if (done.tool === "text") return startText(done.points[0]);
  if (done.tool === "eraser" && done.shapes !== clip.drawing) return setShapes(done.shapes);
  if (!done.shape) return;
  const freehand = done.tool === "pen" || done.tool === "marker";
  // Ignore plain clicks with the shape tools
  if (!freehand && done.points.length < 2) return renderShapes(clip.drawing);
  setShapes([...clip.drawing, done.shape]);
}

function cancelDraw() {
  if (!draft) return;
  draft = null;
  renderShapes(clip.drawing);
}

const hitContext = document.createElement("canvas").getContext("2d");

function isHit(s, p) {
  if (s.text) {
    hitContext.font = `${s.font}px ${FONT}`;
    const width = hitContext.measureText(s.text).width;
    return p.x >= s.x && p.x <= s.x + width && p.y >= s.y - s.font && p.y <= s.y + s.font * 0.3;
  }
  hitContext.lineCap = hitContext.lineJoin = "round";
  hitContext.lineWidth = s.width + 14;
  return hitContext.isPointInStroke(new Path2D(s.d), p.x, p.y);
}

// Checks along the whole movement so fast strokes do not skip shapes
function erase(from, to) {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 6) || 1;
  const path = Array.from({ length: steps + 1 }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }));
  const left = draft.shapes.filter((s) => !path.some((p) => isHit(s, p)));
  if (left.length === draft.shapes.length) return;
  draft.shapes = left;
  renderShapes(left);
}

/* Text tool */

function startText(p) {
  typing = { x: round(p.x), y: p.y, color, font: fontSize(size) };
  drawInput.value = "";
  drawInput.size = 2;
  drawInput.hidden = false;
  drawInput.style.color = color;
  drawInput.style.fontSize = `${typing.font}px`;
  placeInput();
  drawInput.focus({ preventScroll: true });
}

function placeInput() {
  if (!typing) return;
  const x = view.x + typing.x * view.scale;
  const y = view.y + typing.y * view.scale;
  drawInput.style.transform = `translate(${x}px, ${y}px) scale(${view.scale}) translateY(-50%)`;
}

function cancelText() {
  typing = null;
  drawInput.hidden = true;
}

function commitText() {
  if (!typing) return;
  const { x, y, color: fill, font } = typing;
  const text = drawInput.value.trim();
  cancelText();
  if (text) setShapes([...clip.drawing, { text, x, y: round(y + font * 0.35), color: fill, font }]);
}

drawInput.addEventListener("input", () => (drawInput.size = drawInput.value.length + 2));
drawInput.addEventListener("blur", commitText);
drawInput.addEventListener("keydown", (e) => {
  if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === "Enter") commitText();
  else cancelText();
  stage.focus();
});

/* Toolbar */

function updateDrawBar() {
  for (const button of drawBar.querySelectorAll("button")) {
    const { tool: name, color: value, size: width, action } = button.dataset;
    if (name) button.setAttribute("aria-pressed", name === tool);
    if (value) button.setAttribute("aria-pressed", value === color);
    if (width) button.setAttribute("aria-pressed", Number(width) === size);
    if (action === "undo") button.disabled = !undoStack.length;
    if (action === "redo") button.disabled = !redoStack.length;
    if (action === "clear") button.disabled = !clip?.drawing?.length;
  }
  customColor.parentElement.classList.toggle("chosen", !COLORS.includes(color));
  drawView.classList.toggle("hand", tool === "hand");
}

function pickTool(name) {
  tool = name;
  updateDrawBar();
}

function pickColor(value) {
  color = value;
  if (typing) {
    typing.color = value;
    drawInput.style.color = value;
  }
  updateDrawBar();
}

for (const value of COLORS) {
  const swatch = document.createElement("button");
  swatch.type = "button";
  swatch.className = "swatch";
  swatch.dataset.color = value;
  swatch.style.color = value;
  swatch.title = value;
  swatch.setAttribute("aria-label", `Color ${value}`);
  customColor.parentElement.before(swatch);
}

// Keep focus on the canvas or the text being typed
drawBar.addEventListener("mousedown", (e) => e.target !== customColor && e.preventDefault());
drawBar.addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (!button) return;
  const { tool: name, color: value, size: width, action } = button.dataset;
  if (value) return pickColor(value);
  if (width) {
    size = Number(width);
    return updateDrawBar();
  }
  commitText();
  if (name) pickTool(name);
  if (action === "undo") undo();
  if (action === "redo") redo();
  if (action === "clear") clearDrawing();
});
customColor.addEventListener("input", () => pickColor(customColor.value));

// Returns true when the key was used
function drawKey(e) {
  const key = e.key.toLowerCase();
  if (e.metaKey || e.ctrlKey) {
    if (key === "z") (e.shiftKey ? redo : undo)();
    else if (key === "y") redo();
    else return false;
    return true;
  }
  if (e.altKey || !TOOL_KEYS[key]) return false;
  pickTool(TOOL_KEYS[key]);
  return true;
}
