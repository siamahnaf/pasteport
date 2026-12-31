/* Rich text helpers */

const KEEP = new Set("P DIV BR HR H1 H2 H3 H4 H5 H6 B STRONG I EM U S STRIKE DEL SUB SUP MARK CODE PRE BLOCKQUOTE UL OL LI A TABLE THEAD TBODY TFOOT TR TH TD IMG".split(" "));
const DROP = new Set("SCRIPT STYLE HEAD TITLE META LINK TEMPLATE NOSCRIPT IFRAME OBJECT EMBED SVG MATH BUTTON INPUT SELECT TEXTAREA AUDIO VIDEO CANVAS".split(" "));
const BLOCKS = new Set("P DIV HR H1 H2 H3 H4 H5 H6 PRE BLOCKQUOTE UL OL LI TABLE THEAD TBODY TFOOT TR SECTION ARTICLE HEADER FOOTER MAIN NAV ASIDE FIGURE FIGCAPTION ADDRESS DL DT DD".split(" "));
const FORMATTED = "b, strong, i, em, u, s, strike, del, sub, sup, mark, h1, h2, h3, h4, h5, h6, li, blockquote, table, a, hr, img";

const isFormatted = (root) => !!root.querySelector(FORMATTED);

function cleanText(node, keepSpace) {
  if (keepSpace) return node.data;
  const { previousSibling: before, nextSibling: after, parentNode } = node;
  const inBlock = BLOCKS.has(parentNode.nodeName) || parentNode.nodeName === "BODY";
  const breaks = (sibling) => (sibling ? BLOCKS.has(sibling.nodeName) || sibling.nodeName === "BR" : inBlock);
  let text = node.data.replace(/[ \t\r\n\f]+/g, " ");
  if (breaks(before)) text = text.replace(/^ /, "");
  if (breaks(after)) text = text.replace(/ $/, "");
  return text;
}

// Rebuilds HTML from allowed tags only, so no scripts, styles or remote images survive
function sanitize(html, keepSpace = false) {
  const probe = document.createElement("i");

  function copy(source, target, pre) {
    for (const node of source.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = cleanText(node, pre);
        if (text) target.append(text);
        continue;
      }
      const tag = node.nodeName.toUpperCase();
      if (node.nodeType !== Node.ELEMENT_NODE || DROP.has(tag)) continue;

      // The security policy ignores parsed style attributes, so read them through a probe
      probe.style.cssText = node.getAttribute("style") || "";
      const { fontWeight, fontStyle, textDecoration, whiteSpace } = probe.style;
      const bold = fontWeight === "bold" || Number(fontWeight) >= 600;
      const isBold = tag === "B" || tag === "STRONG";
      // Google Docs wraps everything in a <b> with normal weight
      const fakeBold = isBold && fontWeight && !bold;

      let parent = target;
      if (KEEP.has(tag) && !fakeBold) {
        const el = document.createElement(tag);
        if (tag === "A" && /^(https?:|mailto:|tel:)/i.test(node.getAttribute("href") || "")) el.href = node.getAttribute("href");
        if (tag === "IMG") {
          const src = node.getAttribute("src") || "";
          if (!src.startsWith("data:image/")) continue;
          el.src = src;
          el.alt = node.getAttribute("alt") || "";
        }
        for (const name of ["colspan", "rowspan", "start"]) if (node.hasAttribute(name)) el.setAttribute(name, node.getAttribute(name));
        if (tag === "LI") {
          // Task lists from other sites use a checkbox input
          const box = node.querySelector(":scope > input[type=checkbox], :scope > :is(p, label, div) > input[type=checkbox]");
          const done = node.getAttribute("data-done") || (box && String(box.hasAttribute("checked")));
          if (done) el.setAttribute("data-done", done === "true");
        }
        target.append(el);
        parent = el;
      } else if (BLOCKS.has(tag)) {
        parent = document.createElement("div");
        target.append(parent);
      }

      const wrap = (name) => {
        const el = document.createElement(name);
        parent.append(el);
        parent = el;
      };
      if (node.hasChildNodes()) {
        if (bold && !isBold && !/^(H\d|TH)$/.test(tag)) wrap("b");
        if (fontStyle === "italic" && tag !== "I" && tag !== "EM") wrap("i");
        if (textDecoration.includes("underline") && tag !== "U" && tag !== "A") wrap("u");
        if (textDecoration.includes("line-through") && !/^(S|STRIKE|DEL)$/.test(tag)) wrap("s");
      }
      copy(node, parent, pre || tag === "PRE" || /^(pre|break-spaces)/.test(whiteSpace));
    }
  }

  const result = document.createDocumentFragment();
  copy(new DOMParser().parseFromString(html, "text/html").body, result, keepSpace);
  return result;
}

function toHtml(fragment) {
  const box = document.createElement("div");
  box.append(fragment);
  return box.innerHTML;
}

// One block per line, so headings and lists apply to single lines
function toLines(text) {
  const result = document.createDocumentFragment();
  for (const line of text.split(/\r?\n/)) {
    const div = document.createElement("div");
    div.append(line || document.createElement("br"));
    result.append(div);
  }
  return result;
}

// innerText doubles blank lines in editable content
function toText(root) {
  const lines = [""];
  let fresh = true;
  const newLine = () => {
    lines.push("");
    fresh = true;
  };
  (function walk(parent) {
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.data) continue;
        lines[lines.length - 1] += node.data;
        fresh = false;
      } else if (node.nodeName === "BR") {
        newLine();
      } else {
        const block = BLOCKS.has(node.nodeName);
        if (block && !fresh) newLine();
        const done = node.nodeName === "LI" && node.getAttribute("data-done");
        if (done) lines[lines.length - 1] += done === "true" ? "☑ " : "☐ ";
        walk(node);
        if (block && !fresh) newLine();
      }
    }
  })(root);
  if (fresh && lines.length > 1) lines.pop();
  return lines.join("\n");
}
