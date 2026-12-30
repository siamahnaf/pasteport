const $ = (id) => document.getElementById(id);
const stage = $("stage");
const image = $("image");
const textView = $("text");

const MAX_SCALE = 32;
const EXTENSIONS = { "image/jpeg": "jpg", "image/svg+xml": "svg", "image/x-icon": "ico", "text/plain": "txt" };

let clips = [];
let clip = null;
let view = { scale: 1, x: 0, y: 0 };
let fitted = true;

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "⌘" : "Ctrl+";
if (isMac) {
  document.querySelectorAll(".mod").forEach((k) => (k.textContent = "⌘"));
  document.querySelectorAll(".shift").forEach((k) => (k.textContent = "⇧"));
}

let toastTimer;
function toast(message) {
  $("toast").textContent = message;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 3500);
}

/* Files */

function makeClip(blob, originalName = "") {
  const pad = (n) => String(n).padStart(2, "0");
  const d = new Date();
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const type = blob.type.split(";")[0];
  const ext = EXTENSIONS[type] || type.split("/")[1] || "bin";
  // Browsers name every pasted screenshot "image.png"
  const generic = !originalName || originalName === "image.png";
  return { blob, type, name: generic ? `clip-${stamp}.${ext}` : originalName };
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

function save(c) {
  const url = URL.createObjectURL(c.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = c.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast(`Downloading ${c.name}`);
}

function updateInfo() {
  $("info").hidden = $("actions").hidden = !clip;
  if (!clip) return;
  $("name").textContent = clip.name;
  const size = formatSize(clip.blob.size);
  $("status").textContent = clip.width ? `${clip.width} × ${clip.height} · ${size}` : size;
}

/* Preview */

function showOnly(id) {
  for (const el of ["empty", "image", "text", "nopreview"]) $(el).hidden = el !== id;
  $("zoombar").hidden = id !== "image";
  stage.classList.toggle("has-image", id === "image");
}

async function show(next) {
  clip = next;
  image.removeAttribute("src");
  textView.textContent = "";
  updateInfo();
  updateRail();
  if (!next) return showOnly("empty");

  if (next.url) {
    image.src = next.url;
    return;
  }
  if (next.type.startsWith("text/") || next.type === "application/json") {
    const content = await next.blob.slice(0, 500000).text();
    if (clip !== next) return;
    textView.textContent = content;
    return showOnly("text");
  }
  showOnly("nopreview");
}

/* Clip list */

function makeThumb(c) {
  const thumb = document.createElement("button");
  thumb.type = "button";
  thumb.className = "thumb";
  thumb.title = c.name;
  thumb.setAttribute("aria-label", `Show ${c.name}`);
  const label = c.name.includes(".") ? c.name.split(".").pop().slice(0, 4) : "file";
  if (c.url) {
    const img = new Image();
    img.alt = "";
    img.draggable = false;
    img.onerror = () => thumb.replaceChildren(label);
    img.src = c.url;
    thumb.append(img);
  } else {
    thumb.textContent = label;
  }
  thumb.addEventListener("click", () => c !== clip && show(c));
  return thumb;
}

function makeItem(c) {
  const item = document.createElement("div");
  item.className = "item";
  const del = document.createElement("button");
  del.type = "button";
  del.className = "delete";
  del.title = "Delete";
  del.setAttribute("aria-label", `Delete ${c.name}`);
  del.innerHTML = '<svg class="icon"><use href="#i-close" /></svg>';
  del.addEventListener("click", () => remove(c));
  c.thumb = makeThumb(c);
  item.append(c.thumb, del);
  return item;
}

function updateRail() {
  $("rail").hidden = clips.length < 2;
  for (const c of clips) c.thumb.setAttribute("aria-current", c === clip);
  clip?.thumb.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function add(items) {
  if (!items.length) return;
  for (const c of items) {
    if (c.type.startsWith("image/")) c.url = URL.createObjectURL(c.blob);
    c.item = makeItem(c);
    $("rail").append(c.item);
    clips.push(c);
  }
  show(items.at(-1));
}

function remove(c) {
  const index = clips.indexOf(c);
  clips.splice(index, 1);
  c.item.remove();
  if (c === clip) show(clips[index] || clips[index - 1] || null);
  else {
    updateRail();
    if (fitted && !image.hidden) fit();
  }
  if (c.url) URL.revokeObjectURL(c.url);
  (clips.length > 1 ? clip.thumb : stage).focus();
}

function closeAll() {
  const closed = clips;
  clips = [];
  $("rail").replaceChildren();
  show(null);
  for (const c of closed) if (c.url) URL.revokeObjectURL(c.url);
  stage.focus();
}

image.addEventListener("load", () => {
  if (!clip) return;
  // SVGs without dimensions can report zero
  clip.width = image.naturalWidth || 512;
  clip.height = image.naturalHeight || 512;
  image.style.width = `${clip.width}px`;
  image.style.height = `${clip.height}px`;
  showOnly("image");
  fit();
  updateInfo();
});
image.addEventListener("error", () => {
  if (clip?.url) showOnly("nopreview");
});

/* Zoom and pan */

function fitScale() {
  const w = Math.max(stage.clientWidth - (clips.length > 1 && stage.clientWidth > 640 ? 216 : 48), 50);
  const h = Math.max(stage.clientHeight - 176, 50);
  return Math.min(1, w / clip.width, h / clip.height);
}

function render() {
  // Keep part of the image reachable at all times
  const edge = 60;
  const w = clip.width * view.scale;
  const h = clip.height * view.scale;
  view.x = Math.min(stage.clientWidth - Math.min(edge, w), Math.max(Math.min(edge, w) - w, view.x));
  view.y = Math.min(stage.clientHeight - Math.min(edge, h), Math.max(Math.min(edge, h) - h, view.y));
  image.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  image.classList.toggle("pixelated", view.scale >= 4);
  const percent = view.scale * 100;
  $("zoomlevel").textContent = `${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
}

function fit() {
  const scale = fitScale();
  view = {
    scale,
    x: (stage.clientWidth - clip.width * scale) / 2,
    y: (stage.clientHeight - clip.height * scale) / 2,
  };
  fitted = true;
  render();
}

// Keeps the image point under (px, py) in place
function zoomTo(scale, px = stage.clientWidth / 2, py = stage.clientHeight / 2) {
  const next = Math.min(MAX_SCALE, Math.max(Math.min(fitScale(), 0.1), scale));
  const ratio = next / view.scale;
  view = { scale: next, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio };
  fitted = false;
  render();
}

function pan(dx, dy) {
  view.x += dx;
  view.y += dy;
  fitted = false;
  render();
}

function stagePoint(e) {
  const rect = stage.getBoundingClientRect();
  return { x: e.clientX - rect.left - stage.clientLeft, y: e.clientY - rect.top - stage.clientTop };
}

stage.addEventListener("wheel", (e) => {
  if (image.hidden) return;
  e.preventDefault();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  const delta = Math.max(-150, Math.min(150, e.deltaY * unit));
  // Trackpad pinches arrive as ctrl+wheel with small deltas
  const speed = e.ctrlKey && Math.abs(delta) < 50 ? 0.01 : 0.002;
  const p = stagePoint(e);
  zoomTo(view.scale * Math.exp(-delta * speed), p.x, p.y);
}, { passive: false });

const pointers = new Map();

stage.addEventListener("pointerdown", (e) => {
  if (image.hidden || e.button !== 0) return;
  stage.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, stagePoint(e));
  stage.classList.add("panning");
});
stage.addEventListener("pointermove", (e) => {
  const previous = pointers.get(e.pointerId);
  if (!previous || image.hidden) return;
  const current = stagePoint(e);
  const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
  pointers.set(e.pointerId, current);
  if (!other) return pan(current.x - previous.x, current.y - previous.y);

  const distance = (p) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
  pan((current.x - previous.x) / 2, (current.y - previous.y) / 2);
  zoomTo(view.scale * (distance(current) / distance(previous)), (current.x + other.x) / 2, (current.y + other.y) / 2);
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  stage.addEventListener(type, (e) => {
    pointers.delete(e.pointerId);
    if (!pointers.size) stage.classList.remove("panning");
  });
}

stage.addEventListener("dblclick", (e) => {
  if (image.hidden) return;
  const p = stagePoint(e);
  if (fitted) zoomTo(view.scale < 1 ? 1 : 2, p.x, p.y);
  else fit();
});

new ResizeObserver(() => {
  if (image.hidden || !clip) return;
  if (fitted) fit();
  else render();
}).observe(stage);

$("zoomin").addEventListener("click", () => zoomTo(view.scale * 1.25));
$("zoomout").addEventListener("click", () => zoomTo(view.scale / 1.25));
$("zoomlevel").addEventListener("click", () => zoomTo(1));
$("fit").addEventListener("click", fit);

/* Input */

window.addEventListener("paste", (e) => {
  const data = e.clipboardData;
  if (!data) return;
  const files = [...data.files];
  const text = data.getData("text/plain");
  if (!files.length && !text) return;
  e.preventDefault();
  if (files.length) openFiles(files);
  else add([makeClip(new Blob([text], { type: "text/plain;charset=utf-8" }))]);
});

// Browsers strip images from Shift+paste events, so read the clipboard directly
async function readClipboard(use) {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith("image/")) || item.types.find((t) => t === "text/plain");
      if (type) return use(makeClip(await item.getType(type)));
    }
    toast("There is no image or text on the clipboard");
  } catch {
    toast(`Clipboard access was blocked. Press ${mod}V to view, then ${mod}S to download`);
  }
}

$("pasteview").addEventListener("click", () => readClipboard((c) => add([c])));
$("pastedownload").addEventListener("click", () => readClipboard(save));

function openFiles(files) {
  add([...files].map((f) => makeClip(f, f.name)));
}

$("browse").addEventListener("click", () => $("picker").click());
$("picker").addEventListener("change", (e) => {
  openFiles(e.target.files);
  e.target.value = "";
});
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  stage.classList.add("dragover");
});
window.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) stage.classList.remove("dragover");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  stage.classList.remove("dragover");
  openFiles(e.dataTransfer.files);
});

$("save").addEventListener("click", () => clip && save(clip));
$("clear").addEventListener("click", closeAll);

window.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "v") {
    e.preventDefault();
    if (!e.repeat) readClipboard(save);
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && clip) {
    e.preventDefault();
    if (!e.repeat) save(clip);
    return;
  }
  if (image.hidden || e.metaKey || e.ctrlKey || e.altKey) return;
  const actions = {
    "+": () => zoomTo(view.scale * 1.25),
    "=": () => zoomTo(view.scale * 1.25),
    "-": () => zoomTo(view.scale / 1.25),
    0: fit,
    1: () => zoomTo(1),
    ArrowLeft: () => pan(60, 0),
    ArrowRight: () => pan(-60, 0),
    ArrowUp: () => pan(0, 60),
    ArrowDown: () => pan(0, -60),
  };
  if (!actions[e.key]) return;
  e.preventDefault();
  actions[e.key]();
});
