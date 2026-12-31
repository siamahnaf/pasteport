const $ = (id) => document.getElementById(id);
const stage = $("stage");
const image = $("image");
const textView = $("text");

const MAX_SCALE = 32;
const MAX_TEXT = 500000;
const EXTENSIONS = { "image/jpeg": "jpg", "image/svg+xml": "svg", "image/x-icon": "ico", "text/plain": "txt" };

let clips = [];
let clip = null;
// The element being zoomed: the image, the text, the drawing or nothing
let surface = null;
let view = { scale: 1, x: 0, y: 0 };
let fitted = true;

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "⌘" : "Ctrl+";
if (isMac) {
  document.querySelectorAll(".mod").forEach((k) => (k.textContent = "⌘"));
  document.querySelectorAll(".shift").forEach((k) => (k.textContent = "⇧"));
}

let toastTimer;
function toast(message, undo) {
  $("toast").textContent = message;
  $("toast").classList.toggle("actionable", !!undo);
  if (undo) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Undo";
    button.addEventListener("click", () => {
      $("toast").classList.remove("show");
      undo();
    }, { once: true });
    $("toast").append(button);
  }
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), undo ? 8000 : 3500);
}

// Resolves to true only when the action button is pressed
let dropTimer;
function askConfirm(c, title, message, action) {
  const dialog = $("confirmbox");
  $("confirmtitle").textContent = title;
  $("confirmtext").textContent = message;
  $("confirmname").textContent = c.name;
  $("confirmaction").textContent = action;
  $("confirmsheet").classList.toggle("snippet", !!c.snippet);
  $("confirmsheet").replaceChildren(...c.thumb.cloneNode(true).childNodes);
  dialog.classList.remove("dropping");
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), { once: true }));
}
$("confirmyes").addEventListener("click", () => {
  // Let the sheet fall away before closing
  $("confirmbox").classList.add("dropping");
  clearTimeout(dropTimer);
  dropTimer = setTimeout(() => $("confirmbox").close("yes"), 260);
});
$("confirmbox").addEventListener("close", () => clearTimeout(dropTimer));
$("confirmno").addEventListener("click", () => $("confirmbox").close());
$("confirmbox").addEventListener("click", (e) => e.target === $("confirmbox") && $("confirmbox").close());

/* History */

const db = new Promise((resolve, reject) => {
  const request = indexedDB.open("pasteport", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("clips", { keyPath: "id" });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
db.catch(() => {});

async function store(mode, run) {
  const tx = (await db).transaction("clips", mode);
  const request = run(tx.objectStore("clips"));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

// Increasing ids keep the order, and the fraction avoids clashes between tabs
let lastId = 0;
function nextId() {
  lastId = Math.max(Date.now(), Math.floor(lastId) + 1) + Math.random();
  return lastId;
}

function persist(c) {
  const { id, name, type, blob, rich, snippet, box, drawing, stale } = c;
  store("readwrite", (s) => s.put({ id, name, type, blob, rich, snippet, box, drawing, stale })).catch(() => toast(`Could not save ${c.name} to history`));
}

function forget(run) {
  store("readwrite", run).catch(() => toast("Could not delete from history"));
}

async function restore() {
  try {
    const saved = await store("readonly", (s) => s.getAll());
    for (const c of saved.reverse()) {
      insert(c, true);
      // The tab closed before the last strokes were exported
      if (c.stale) exportDrawing(c).catch(() => {});
    }
    updateRail();
    refit();
  } catch {
    toast("History is not available in this browser window");
  }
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

// Keeps checkboxes visible in downloaded files
const HTML_HEAD = `<!doctype html><meta charset="utf-8">
<style>li[data-done]{list-style:none}li[data-done]::before{content:"☐ "}li[data-done=true]::before{content:"☑ "}li[data-done=true]{text-decoration:line-through}</style>
`;

async function save(c) {
  commit();
  const blob = c.drawing ? await rasterize(c.drawing) : c.rich ? new Blob([HTML_HEAD, c.blob], { type: "text/html" }) : c.blob;
  const url = URL.createObjectURL(blob);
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
  if (isText(clip)) $("status").textContent = `${size} · ${isEditable(clip) ? "Click text to edit" : "Read only"}`;
  else if (clip.drawing) $("status").textContent = "Drawing";
  else $("status").textContent = clip.width ? `${clip.width} × ${clip.height} · ${size}` : size;
}

/* Preview */

function showOnly(id) {
  for (const el of ["empty", "image", "text", "drawing", "nopreview"]) $(el).hidden = el !== id;
  surface = id === "image" ? image : id === "text" ? textView : id === "drawing" ? drawView : null;
  $("zoombar").hidden = !surface;
  drawBar.hidden = id !== "drawing";
  $("boxsize").hidden = id !== "text";
  $("formatbar").hidden = id !== "text" || !isEditable(clip) || !canFormat(clip);
  stage.classList.toggle("has-image", id === "image");
  stage.classList.toggle("zoomable", !!surface);
}

async function show(next) {
  commit();
  if (!textView.hidden || !drawView.hidden) showOnly(null);
  surface = null;
  // An unused canvas or note is not worth keeping
  if (clip && clip !== next && isBlank(clip) && clips.includes(clip)) discard(clip);
  clip = next;
  image.removeAttribute("src");
  textView.replaceChildren();
  updateInfo();
  updateRail();
  if (!next) return showOnly("empty");

  if (next.drawing) {
    openDrawing(next);
    showOnly("drawing");
    return fit();
  }
  if (next.url) {
    image.src = next.url;
    return;
  }
  if (isText(next)) {
    const content = await (next.rich ? next.blob : next.blob.slice(0, MAX_TEXT)).text();
    if (clip !== next) return;
    textView.replaceChildren(next.rich ? sanitize(content, true) : toLines(content));
    textView.contentEditable = !isEditable(next) ? "false" : canFormat(next) ? "true" : "plaintext-only";
    textView.classList.toggle("prose", canFormat(next));
    markBlank();
    showOnly("text");
    textView.scrollTop = 0;
    measure();
    return fit();
  }
  showOnly("nopreview");
}

/* Text editing */

const isText = (c) => c.type.startsWith("text/") || c.type === "application/json";
const isEditable = (c) => c.rich || c.blob.size <= MAX_TEXT;
const canFormat = (c) => c.rich || c.type === "text/plain";
const isBlank = (c) => (c.drawing ? !c.drawing.length : isText(c) && canFormat(c) && !c.blob.size);
const isEditing = () => surface === textView && document.activeElement === textView && textView.isContentEditable;
const makeSnippet = (text) => text.trim().slice(0, 160);

// Returns null when the HTML has no text, such as a copied image
function readRich(html) {
  const rich = html ? sanitize(html) : null;
  return rich?.textContent.trim() ? rich : null;
}

function makeTextClip(text, rich) {
  const formatted = !!rich && isFormatted(rich);
  const plain = text || (rich ? toText(rich) : "");
  const c = formatted
    ? makeClip(new Blob([toHtml(rich)], { type: "text/html;charset=utf-8" }))
    : makeClip(new Blob([plain], { type: "text/plain;charset=utf-8" }));
  return Object.assign(c, { rich: formatted, snippet: makeSnippet(plain) });
}

let dirty = null;
let commitTimer;

// Saves pending edits to the clip and the history
function commit() {
  commitText();
  clearTimeout(commitTimer);
  if (!dirty) return;
  const c = dirty;
  dirty = null;
  const text = toText(textView);
  if (canFormat(c)) {
    c.rich = isFormatted(textView);
    c.type = c.rich ? "text/html" : "text/plain";
    c.name = c.name.replace(/\.(txt|html)$/i, "") + (c.rich ? ".html" : ".txt");
  }
  c.blob = new Blob([c.rich ? toHtml(sanitize(textView.innerHTML, true)) : text], { type: `${c.type};charset=utf-8` });
  c.snippet = makeSnippet(text);
  labelItem(c);
  updateInfo();
  persist(c);
}

const markBlank = () => textView.classList.toggle("blank", !textView.textContent && !textView.querySelector("li, img, table"));

function markEdited() {
  dirty = clip;
  markBlank();
  refit();
  clearTimeout(commitTimer);
  commitTimer = setTimeout(commit, 400);
}

textView.addEventListener("input", (e) => {
  // Browsers copy the done state to the item that Enter creates
  if (e.inputType === "insertParagraph") {
    const item = currentTask();
    for (const li of [item, item?.previousElementSibling]) if (li?.dataset.done === "true" && !li.textContent) li.dataset.done = "false";
  }
  markEdited();
});
textView.addEventListener("blur", commit);
window.addEventListener("pagehide", commit);
document.addEventListener("visibilitychange", () => document.hidden && commit());

/* Tasks */

function currentTask() {
  const node = getSelection().anchorNode;
  const li = (node?.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest?.("li");
  return li && textView.contains(li) ? li : null;
}

function selectedTasks() {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return [currentTask()].filter(Boolean);
  const range = selection.getRangeAt(0);
  return [...textView.querySelectorAll("li")].filter((li) => range.intersectsNode(li));
}

function toggleTask(li) {
  li.dataset.done = li.dataset.done !== "true";
  markEdited();
}

function toggleChecklist() {
  if (!isEditing()) textView.focus({ preventScroll: true });
  const tasks = selectedTasks();
  if (tasks.length && tasks.every((li) => li.dataset.done)) {
    for (const li of tasks) delete li.dataset.done;
    document.execCommand(tasks[0].closest("ol, ul")?.nodeName === "OL" ? "insertOrderedList" : "insertUnorderedList");
  } else {
    if (!tasks.length) document.execCommand("insertUnorderedList");
    for (const li of selectedTasks()) li.dataset.done ||= "false";
  }
  markEdited();
  updateFormatBar();
}

// The checkbox is drawn in the space before the item's text
function isCheckbox(e) {
  return surface === textView && !!e.target.matches?.("li[data-done]") && e.clientX < e.target.getBoundingClientRect().left;
}

textView.addEventListener("click", (e) => isCheckbox(e) && toggleTask(e.target));

async function newNote() {
  const c = makeTextClip("", null);
  c.name = c.name.replace("clip-", "note-");
  const side = Math.min(420, stage.clientWidth - 48);
  c.box = { width: side, height: side, fixed: false };
  await add([c]);
  if (clip === c) textView.focus({ preventScroll: true });
}

function editAt(x, y) {
  textView.focus({ preventScroll: true });
  const position = document.caretPositionFromPoint?.(x, y);
  const range = position ? null : document.caretRangeFromPoint?.(x, y);
  const node = position?.offsetNode || range?.startContainer;
  if (node && textView.contains(node)) getSelection().collapse(node, position ? position.offset : range.startOffset);
}

const currentBlock = () => document.queryCommandValue("formatBlock").toLowerCase();

function format(command, block) {
  if (!isEditing()) textView.focus({ preventScroll: true });
  if (block) document.execCommand("formatBlock", false, currentBlock() === block ? "<div>" : `<${block}>`);
  else document.execCommand(command);
  if (command === "removeFormat") document.execCommand("formatBlock", false, "<div>");
  updateFormatBar();
}

function updateFormatBar() {
  if ($("formatbar").hidden) return;
  const editing = isEditing();
  for (const button of $("formatbar").children) {
    const { command, block } = button.dataset;
    if (command === "removeFormat") continue;
    const inTask = editing && !!currentTask()?.dataset.done;
    if (command === "checklist" || (command === "insertUnorderedList" && inTask)) {
      button.setAttribute("aria-pressed", inTask && command === "checklist");
      continue;
    }
    button.setAttribute("aria-pressed", editing && (block ? currentBlock() === block : document.queryCommandState(command)));
  }
}

// Keep the text selection when a button is pressed
$("formatbar").addEventListener("mousedown", (e) => e.preventDefault());
$("formatbar").addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (!button) return;
  if (button.dataset.command === "checklist") toggleChecklist();
  else format(button.dataset.command, button.dataset.block);
});
document.addEventListener("selectionchange", updateFormatBar);

/* Clip list */

function labelItem(c) {
  c.thumb.title = c.name;
  c.thumb.setAttribute("aria-label", `Show ${c.name}`);
  c.item.querySelector(".delete").setAttribute("aria-label", `Delete ${c.name}`);
  c.item.querySelector("strong").textContent = c.name;
  if (c.url) return;
  c.thumb.classList.toggle("snippet", !!c.snippet);
  c.thumb.textContent = c.snippet || (c.name.includes(".") ? c.name.split(".").pop().slice(0, 4) : "file");
}

function makeThumb(c) {
  const thumb = document.createElement("button");
  thumb.type = "button";
  thumb.className = "thumb";
  thumb.addEventListener("click", () => c !== clip && show(c));
  return thumb;
}

function fillThumb(c) {
  const img = new Image();
  img.alt = "";
  img.loading = "lazy";
  img.draggable = false;
  img.onerror = () => c.thumb.replaceChildren(c.name.split(".").pop().slice(0, 4));
  img.src = c.url;
  c.thumb.replaceChildren(img);
}

function makeItem(c) {
  const item = document.createElement("div");
  item.className = "item";
  const del = document.createElement("button");
  del.type = "button";
  del.className = "delete";
  del.title = "Delete";
  del.innerHTML = '<svg class="icon"><use href="#i-close" /></svg>';
  del.addEventListener("click", () => askRemove(c));
  c.thumb = makeThumb(c);
  if (c.url) fillThumb(c);
  const caption = document.createElement("div");
  caption.className = "caption";
  const time = document.createElement("span");
  time.textContent = new Date(c.id).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  caption.append(document.createElement("strong"), time);
  caption.addEventListener("click", () => show(c));
  item.append(c.thumb, caption, del);
  c.item = item;
  labelItem(c);
}

function updateRail() {
  $("rail").hidden = !clips.length;
  $("rail").classList.toggle("home", !clip);
  stage.classList.toggle("has-rail", clips.length > 0);
  stage.classList.toggle("at-home", !clip);
  for (const c of clips) c.thumb.setAttribute("aria-current", c === clip);
  clip?.thumb.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function insert(c, last = false) {
  if (c.type.startsWith("image/")) c.url = URL.createObjectURL(c.blob);
  makeItem(c);
  if (last) {
    clips.push(c);
    $("create").before(c.item);
  } else {
    clips.unshift(c);
    $("rail").prepend(c.item);
  }
}

function add(items, open = true) {
  if (!items.length) return;
  for (const c of items) {
    c.id = nextId();
    insert(c);
    if (!isBlank(c)) persist(c);
  }
  // Ask the browser not to evict the history when space runs low
  navigator.storage?.persist?.().catch(() => {});
  if (open) return show(items.at(-1));
  updateRail();
  refit();
}

function discard(c) {
  clips.splice(clips.indexOf(c), 1);
  c.item.remove();
  forget((s) => s.delete(c.id));
  if (c.url) URL.revokeObjectURL(c.url);
}

async function askRemove(c) {
  commit();
  const yes = isBlank(c) || (await askConfirm(c, "Throw this one away?", "Changed your mind? You can undo it for a few seconds after.", "Delete"));
  if (yes && clips.includes(c)) remove(c);
}

function remove(c) {
  // Keep the latest edits in case the delete is undone
  commit();
  const wasOpen = c === clip;
  const index = clips.indexOf(c);
  discard(c);
  if (wasOpen) show(clips[index] || clips[index - 1] || null);
  else {
    updateRail();
    refit();
  }
  (clip?.thumb || stage).focus();
  toast(`Deleted ${c.name}`, () => putBack(c, wasOpen));
}

function putBack(c, open) {
  if (c.url) c.url = URL.createObjectURL(c.blob);
  makeItem(c);
  // Newer items have higher ids and come first
  const older = clips.findIndex((other) => other.id < c.id);
  const index = older < 0 ? clips.length : older;
  (clips[index]?.item || $("create")).before(c.item);
  clips.splice(index, 0, c);
  persist(c);
  if (c.stale) exportDrawing(c).catch(() => {});
  if (open) return show(c);
  updateRail();
  refit();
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

// The part of the stage that the floating bars leave free
function freeArea() {
  const { clientWidth, clientHeight } = stage;
  const narrow = clientWidth <= 640;
  const secondRow = surface === drawView ? clientWidth <= 1360 : clientWidth <= 1000 && !$("formatbar").hidden;
  const x = clips.length && !narrow ? 108 : 24;
  const y = secondRow ? 128 : 80;
  const bottom = clips.length && narrow ? 170 : 80;
  return { x, y, width: Math.max(clientWidth - x * 2, 50), height: Math.max(clientHeight - y - bottom, 50) };
}

function fitScale() {
  const { width, height } = freeArea();
  const scale = Math.min(1, width / clip.width, height / clip.height);
  // Leave some space around the drawing canvas
  return surface === drawView ? scale * 0.84 : scale;
}

const MIN_BOX = 240;
const MAX_BOX = 860;

// Sizes the box to the smallest square that holds the text, up to the free space
function fitSquare() {
  const { style } = textView;
  const area = freeArea();
  const max = Math.floor(Math.min(MAX_BOX, area.width, area.height));
  style.width = style.height = `${max}px`;
  if (textView.scrollHeight > textView.clientHeight) return;

  let low = Math.min(MIN_BOX, max);
  let high = max;
  style.height = "auto";
  while (low < high) {
    const side = Math.floor((low + high) / 2);
    style.width = `${side}px`;
    if (textView.offsetHeight <= side && textView.scrollWidth <= textView.clientWidth) high = side;
    else low = side + 1;
  }
  style.width = style.height = `${high}px`;
}

function contentHeight() {
  const { scrollTop, style } = textView;
  const before = style.height;
  style.height = "auto";
  const height = textView.offsetHeight;
  style.height = before;
  textView.scrollTop = scrollTop;
  return height;
}

function measure() {
  if (!clip.box) {
    // The first view decides the shape, which is then kept
    fitSquare();
    clip.box = { width: textView.offsetWidth, height: textView.offsetHeight, fixed: false };
    if (!isBlank(clip)) persist(clip);
  }
  const { width, height, fixed } = clip.box;
  const { scrollTop, style } = textView;
  style.width = `${width}px`;
  // Typing adds height until the window is full, then the text scrolls
  const limit = Math.max(height, freeArea().height);
  style.height = `${fixed ? height : Math.min(limit, Math.max(height, contentHeight()))}px`;
  textView.scrollTop = scrollTop;
  clip.width = textView.offsetWidth;
  clip.height = textView.offsetHeight;
}

function refit() {
  if (!surface) return;
  if (surface === textView) measure();
  if (fitted) fit();
  else render();
}

function render() {
  // Keep part of the item reachable at all times
  const edge = 60;
  const w = clip.width * view.scale;
  const h = clip.height * view.scale;
  view.x = Math.min(stage.clientWidth - Math.min(edge, w), Math.max(Math.min(edge, w) - w, view.x));
  view.y = Math.min(stage.clientHeight - Math.min(edge, h), Math.max(Math.min(edge, h) - h, view.y));
  surface.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  placeInput();
  if (surface === textView) {
    const { style } = $("boxsize");
    style.transform = `translate(${view.x}px, ${view.y}px)`;
    style.width = `${w}px`;
    style.height = `${h}px`;
    // The corner mark follows the box's rounding at any zoom
    style.setProperty("--r", `${parseFloat(getComputedStyle(textView).borderBottomRightRadius) * view.scale}px`);
  }
  image.classList.toggle("pixelated", view.scale >= 4);
  const percent = view.scale * 100;
  $("zoomlevel").textContent = `${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
}

function fit() {
  const scale = fitScale();
  const area = freeArea();
  const height = clip.height * scale;
  // Center in the window, but stay clear of the bars
  const y = Math.min(area.y + area.height - height, Math.max(area.y, (stage.clientHeight - height) / 2));
  // The history bar ends 98px from the left, so center items in the space after it
  const shift = clips.length && stage.clientWidth > 640 ? 49 : 0;
  view = {
    scale,
    x: area.x + shift + (area.width - clip.width * scale) / 2,
    y,
  };
  fitted = true;
  render();
}

// Keeps the point under (px, py) in place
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

const canScroll = () => textView.scrollHeight > textView.clientHeight + 1;

// Text being edited and scrollbars keep their normal mouse behaviour
function isNative(e) {
  if (surface !== textView || !textView.contains(e.target)) return false;
  return document.activeElement === textView || (e.target === textView && e.offsetX >= textView.clientWidth);
}

stage.addEventListener("wheel", (e) => {
  if (!surface) return;
  // Long text scrolls, and zooms with a pinch or a modifier key
  if (!e.ctrlKey && !e.metaKey && surface === textView && textView.contains(e.target) && canScroll()) return;
  e.preventDefault();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  const delta = Math.max(-150, Math.min(150, e.deltaY * unit));
  // Trackpad pinches arrive as ctrl+wheel with small deltas
  const speed = e.ctrlKey && Math.abs(delta) < 50 ? 0.01 : 0.002;
  const p = stagePoint(e);
  zoomTo(view.scale * Math.exp(-delta * speed), p.x, p.y);
}, { passive: false });

const pointers = new Map();
let press = null;
let spaceHeld = false;

stage.addEventListener("pointerdown", (e) => {
  if (!surface || e.button !== 0 || e.target === drawInput) return;
  const link = (e.metaKey || e.ctrlKey) && surface === textView && e.target.closest("a[href]");
  if (link) {
    e.preventDefault();
    window.open(link.href, "_blank", "noopener");
    return;
  }
  if (isNative(e) || isCheckbox(e)) return;
  press = { x: e.clientX, y: e.clientY, onText: surface === textView && textView.contains(e.target), moved: pointers.size > 0 };
  stage.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, stagePoint(e));
  if (surface === drawView) {
    // A second finger turns drawing into pinch and pan
    if (pointers.size > 1) cancelDraw();
    else if (!spaceHeld && startDraw(e)) return;
  }
  stage.classList.add("panning");
});
// A press on text either pans or places the caret, which is decided on release
stage.addEventListener("mousedown", (e) => {
  // Touch sends this after release, when the drawing text box is already open
  if (press?.onText || isCheckbox(e) || (typing && e.target !== drawInput)) e.preventDefault();
});
stage.addEventListener("pointermove", (e) => {
  const previous = pointers.get(e.pointerId);
  if (!previous || !surface) return;
  if (draft) {
    pointers.set(e.pointerId, stagePoint(e));
    return moveDraw(e);
  }
  if (press?.onText && !press.moved) {
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4) return;
    press.moved = true;
  }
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
    if (draft) type === "pointerup" ? endDraw() : cancelDraw();
    if (type === "pointerup" && press?.onText && !press.moved && surface === textView) editAt(e.clientX, e.clientY);
    if (!pointers.size) press = null;
    if (!pointers.size) stage.classList.remove("panning");
  });
}

stage.addEventListener("dblclick", (e) => {
  if (!surface || surface === drawView || document.activeElement === textView || isCheckbox(e)) return;
  const p = stagePoint(e);
  if (fitted) zoomTo(view.scale < 1 ? 1 : 2, p.x, p.y);
  else fit();
});

/* Resizing the text box */

let resizing = null;

$("boxsize").addEventListener("mousedown", (e) => {
  // Keep the caret while resizing
  e.preventDefault();
  e.stopPropagation();
});
$("boxsize").addEventListener("dblclick", (e) => e.stopPropagation());
$("boxsize").addEventListener("pointerdown", (e) => {
  e.stopPropagation();
  if (e.button !== 0 || resizing) return;
  e.target.setPointerCapture(e.pointerId);
  resizing = { clip, edge: e.target.dataset.edge, x: e.clientX, y: e.clientY, width: clip.width, height: clip.height, moved: false };
  // Stay in place instead of centering again on every move
  fitted = false;
});
$("boxsize").addEventListener("pointermove", (e) => {
  if (!resizing || resizing.clip !== clip) return;
  const { edge, x, y, width, height } = resizing;
  const box = { ...clip.box };
  if (edge.includes("x")) box.width = Math.round(Math.max(160, width + (e.clientX - x) / view.scale));
  if (edge.includes("y")) {
    box.height = Math.round(Math.max(80, height + (e.clientY - y) / view.scale));
    box.fixed = true;
  }
  resizing.moved = true;
  clip.box = box;
  refit();
});
$("boxsize").addEventListener("lostpointercapture", () => {
  const done = resizing;
  resizing = null;
  if (!done?.moved || done.clip !== clip) return;
  // A box shorter than its text keeps its height and scrolls
  if (done.edge.includes("y")) clip.box.fixed = clip.box.height < contentHeight();
  persist(clip);
});

// Browsers scroll the stage to reveal the caret, so turn that into panning
stage.addEventListener("scroll", () => {
  const { scrollLeft, scrollTop } = stage;
  if (!surface || (!scrollLeft && !scrollTop)) return;
  stage.scrollTo(0, 0);
  pan(-scrollLeft, -scrollTop);
});

const resizes = new ResizeObserver(refit);
resizes.observe(stage);
resizes.observe(textView);

$("zoomin").addEventListener("click", () => zoomTo(view.scale * 1.25));
$("zoomout").addEventListener("click", () => zoomTo(view.scale / 1.25));
$("zoomlevel").addEventListener("click", () => zoomTo(1));
$("fit").addEventListener("click", fit);

/* Input */

window.addEventListener("paste", (e) => {
  const data = e.clipboardData;
  if (!data || e.target === drawInput || $("confirmbox").open) return;
  const files = [...data.files];
  const text = data.getData("text/plain");
  const rich = readRich(data.getData("text/html"));
  if (!files.length && !text && !rich) return;
  e.preventDefault();
  // Office apps add a picture of the copied text, so prefer the text
  if (files.length && !(rich && files.every((f) => f.type.startsWith("image/")))) return openFiles(files);
  if (!isEditing()) return add([makeTextClip(text, rich)]);
  if (rich && canFormat(clip) && isFormatted(rich)) document.execCommand("insertHTML", false, toHtml(rich));
  else document.execCommand("insertText", false, text || toText(rich));
});

// Browsers strip images from Shift+paste events, so read the clipboard directly
async function readClipboard(use) {
  try {
    for (const item of await navigator.clipboard.read()) {
      const read = async (type) => (item.types.includes(type) ? (await item.getType(type)).text() : "");
      const rich = readRich(await read("text/html"));
      const picture = item.types.find((t) => t.startsWith("image/"));
      if (picture && !rich) return use(makeClip(await item.getType(picture)));
      const text = await read("text/plain");
      if (text || rich) return use(makeTextClip(text, rich));
    }
    toast("There is no image or text on the clipboard");
  } catch {
    toast(`Clipboard access was blocked. Press ${mod}V to view, then ${mod}S to download`);
  }
}

$("pasteview").addEventListener("click", () => readClipboard((c) => add([c])));
$("pastedownload").addEventListener("click", () => readClipboard(download));

function download(c) {
  add([c], false);
  save(c);
}

function openFiles(files) {
  add([...files].map((f) => makeClip(f, f.name)));
}

$("newdrawing").addEventListener("click", newDrawing);
$("newnote").addEventListener("click", newNote);
$("noteblank").addEventListener("click", newNote);
$("drawblank").addEventListener("click", newDrawing);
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
$("delete").addEventListener("click", () => clip && askRemove(clip));
$("close").addEventListener("click", () => {
  show(null);
  stage.focus();
});

window.addEventListener("keydown", (e) => {
  if ($("confirmbox").open) return;
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "v") {
    e.preventDefault();
    if (!e.repeat) readClipboard(download);
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && clip) {
    e.preventDefault();
    if (!e.repeat) save(clip);
    return;
  }
  if (e.target === drawInput) return;
  if (surface === drawView && e.target !== customColor) {
    if (e.key === " " && !e.target.closest?.("button")) {
      e.preventDefault();
      spaceHeld = true;
      return;
    }
    if (drawKey(e)) return e.preventDefault();
  }
  if (isEditing()) {
    const task = e.key === "Enter" && (e.metaKey || e.ctrlKey) && currentTask();
    if (task && task.dataset.done) {
      e.preventDefault();
      toggleTask(task);
    }
    if (e.key === "Escape" && !e.isComposing) stage.focus();
    return;
  }
  if (!surface || e.metaKey || e.ctrlKey || e.altKey) return;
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

window.addEventListener("keyup", (e) => {
  if (e.key === " ") spaceHeld = false;
});
window.addEventListener("blur", () => (spaceHeld = false));
// A normal mouse wheel should move along the history
$("rail").addEventListener("wheel", (e) => {
  if ($("rail").scrollWidth <= $("rail").clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
  e.preventDefault();
  $("rail").scrollLeft += e.deltaY;
}, { passive: false });

restore();
