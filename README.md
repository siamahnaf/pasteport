<div align="center">
  <img src="./favicon.svg" alt="Pasteport icon" width="96" height="96" />
  <h1>Pasteport</h1>
  <p>Paste a screenshot, zoom in, edit text, and download it as a file.<br />Your history stays in your browser.</p>
  <p><a href="https://pasteport.siamahnaf.com"><strong>pasteport.siamahnaf.com</strong></a></p>
</div>

## Features

- **Paste to view:** open screenshots, images, files and text straight from the clipboard.
- **Paste to download:** save the clipboard as a file without opening a preview.
- **Rich text:** pasted formatting is kept. Drag the edges or corner of the text box to resize it. Click the text to edit it, with bold, italic, underline, strikethrough, headings and lists.
- **Drawing:** open a blank canvas and draw with a pen, highlighter, lines, arrows, shapes and text. Drawings stay editable in the history and download as PNG.
- **Notes and tasks:** open an empty note, add a checklist, and click a checkbox to mark a task as done.
- **History:** everything you paste, open or draw is saved in this browser until you delete it or clear the browser's data.
- **Zoom:** works on images, text and drawings. Scroll to zoom towards the cursor, up to 3200%, and drag to move around.
- **Multiple items:** each paste is added to the history, newest first. It shows as cards on the start screen and as a bar on the left while you view an item, where you can switch between items or delete them.
- **Drag and drop:** drop one or more files on the page, or choose them from your computer.
- **Light and dark:** the theme follows your system.

## Shortcuts

On Windows and Linux, use `Ctrl` instead of `⌘`.

| Shortcut | Action |
| --- | --- |
| `⌘ V` | Paste to view |
| `⌘ ⇧ V` | Paste to download |
| `⌘ S` | Download the current item |
| `+` / `-` | Zoom in or out |
| `0` | Fit to window |
| `1` | Actual size |
| Arrow keys | Move around the item |
| Double-click | Switch between fitted and zoomed |
| `⌘` click | Open a link in the text |
| `⌘ Enter` | Mark the current task as done |
| `Esc` | Stop editing text |

While drawing:

| Shortcut | Action |
| --- | --- |
| `P` `M` `E` | Pen, highlighter, eraser |
| `L` `A` `R` `O` `T` | Line, arrow, rectangle, ellipse, text |
| `H`, or hold `Space` | Move the canvas |
| `Shift` while dragging | Straight lines, squares and circles |
| `⌘ Z` / `⌘ ⇧ Z` | Undo or redo |

Long text scrolls normally. Pinch or hold `⌘` while scrolling to zoom it. While you edit text, `⌘ V` pastes into it. Formatted text downloads as an HTML file, and plain text as a TXT file.

`⌘ ⇧ V` needs clipboard permission, and works with images and text. For a file copied from Finder or File Explorer, use `⌘ V` and then `⌘ S`.

## Privacy

Pasted items are saved in this browser's storage (IndexedDB) and are never uploaded. Anyone who uses the same browser profile can see them. Delete items one by one with the `X` on a start screen card or the header's delete button, or clear the browser's site data. Pasteport uses no cookies or analytics, and its security policy blocks the page's scripts from sending data to a server.

## Files

Pasteport is plain HTML, CSS and JavaScript, with no dependencies.

| File | Purpose |
| --- | --- |
| `index.html` | Page markup |
| `style.css` | Layout and themes |
| `app.js` | Clipboard, editing, zoom and history |
| `draw.js` | Drawing canvas and tools |
| `text.js` | Cleaning and converting rich text |
| `favicon.svg`, `apple-touch-icon.png` | Icons |
| `site.webmanifest` | App name and icons for installing |
| `_headers` | Security headers |

## Credits

Icons are from [Lucide](https://lucide.dev), used under the [ISC License](https://lucide.dev/license).
