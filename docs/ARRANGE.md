# Drag-and-drop arranging (Ms. Jeah's requests 1 and 4)

**Exact-copy templates** (`public/assets/js/builder/arrange.js`)
- Click a text, picture or shape: drag to move, drag the square handles to resize (corners keep a picture's proportions; Shift keeps any item's), snap guides to page edges, centres and other items (hold Alt to turn snapping off).
- Arrow keys nudge (Shift = 10 px), Delete removes/hides, Ctrl+D duplicates an added item, Ctrl+Z / Ctrl+Y undo and redo.
- "+ Text box / + Rectangle / + Circle" add items; X, Y, Width, Height can be typed.
- Stored per report page: `geo` (moved template items) and `extras` (added items). The template is never changed.

**Built-in TOLE pages** (`tole-arrange.js`, the "Arrange" button above the preview)
- Blocks (title, photos, tables, signature, contact list...) can be moved and scaled. Sections, order and data stay as they are (loose structure).
- Stored in `data.arrange`, applies to every page of that section.

Both are validated on the server (`normalize_report_geo`, `normalize_report_extras`, `normalize_report_arrange`) and print in the PDF export.
Tested locally on SQLite with headless Chromium: move, resize, nudge, add, undo/redo, autosave, reload, PDF.
Not yet tested: MySQL, a real uploaded PDF template, touch screens, Safari/Firefox.

---

# Tables, extra pages, required sections and text styles (requests 1–4)

No database migration is needed for this part. Everything is stored inside the report's existing `data` JSON (and the template's `layout.json`), and reports saved before this build open unchanged.

## Tables on exact-copy pages (request 2)
- **+ Table** in the page toolbar adds a table (3 × 3, header row on). Move and resize it like any added item.
- In the panel: add/delete a row or column anywhere (＋▴ ＋▾ ✕ beside each row, ＋◂ ▸＋ ✕ above each column), type in the cells, set each column's width in %, header on/off, text size, font, bold/italic, alignment, padding and colours. Double-click a cell on the page to jump to its box in the panel.
- No merged cells (agreed with the client). Limits: 80 rows, 10 columns, enforced again on the server (`normalize_table_fields`).
- The built-in design (Shoot log and Scope breakdown) can get up to 4 extra named columns each ("+ Add column" above the table). Existing rows keep working; extra columns are stored in `data.tableCols` and per-row `cells`.

## Long content → more pages (request 3)
- **Automatic:** a table with "Continue on a new page" ticked (the default) moves rows that would pass the bottom margin to a continuation table on the next page (a new blank page is created if needed). The header row is repeated. When rows are deleted and fit again, they are pulled back and an emptied continuation page is removed. Continuation tables are marked with `cont` = the id of the table they continue.
- **Manual:** **+ Add a blank page** in the page list adds an empty page after the open one. Duplicate/move/remove work on it like any page.

## Required sections (request 4)
- Each template page has a **Required page** checkbox in the template review screen (default: ticked). In a report, a required page's only copy cannot be removed, and the texts that fill in from the report cannot be hidden. Copies, blank pages and non-required pages can be removed.
- The server enforces this too (`enforce_required_pages`): a save that is missing a required page gets it back in its original place.

## Text styling (request 4)
- Select any text on an exact-copy page → **Text style**: size, font, bold, italic, alignment, colour. "Back to the template style" clears it. Stored per text in `page.styles`.

## Known limits
- Auto-flow measures the browser's layout, so a table is split by what Chrome shows; PDF export uses the same preview pages.
- Rows are never split in the middle. A single row taller than a page is kept whole and clipped to the page edge.
- The built-in design's own pages already paginate; this auto-flow is for tables you add to exact-copy pages.

## Update: faster table editing, and a position fix

- **Fix:** tables ignored their X/Y position and sat at the top of the page (missing `position: absolute` in `report.css`). Tables now stay where you put them and move with the mouse.
- **Type on the page:** double-click any table cell and type right there. Enter saves and moves down, Tab saves and moves right (Shift reverses), Tab on the very last cell adds a new row, Esc cancels. Ctrl+Z undoes.
- **Floating toolbar:** select a table and a small bar appears above it: + Row, − Row, + Col, − Col. They work on the cell you last clicked.
- **Alternate row shading:** new "Alternate rows" colour in the table panel (on by default, can be set to None).
- **Wider default table:** new tables fill the page between the margins (674 px).
- **Page list:** "+ Blank page" under the page list adds a page after the one you have open.
- No database migration needed for this update.

## Update: placement tools, spreadsheet paste, history

**Placement (exact-copy pages)**
- **Select several:** Shift + click (or Ctrl + click) more items on the page. Drag any of them to move the group, or use the arrow keys. The panel then offers **Align** (to each other), **Spread out evenly** (3 or more items) and Delete.
- **One item:** the Position and size box now has **Align on the page** (left, centre, right, top, middle, bottom), **Full page width**, and **Keep the proportions** (on by default for pictures; applied when you leave the width/height field).
- **Lock in place:** a locked item cannot be dragged, resized, nudged or deleted (and its X/Y/W/H fields are disabled) until it is unlocked. Stored per page in `page.locked`; the server keeps it (`normalize_report_layout`). No database migration needed.
- **Layers:** added items can go Forward one, Back one, to the front or to the back. (Template elements keep the template's order.)
- Touch: items and handles do not scroll the page while you drag; handles are larger on touch screens.

**Tables**
- **Paste from Excel / Google Sheets:** open "Paste from Excel or Google Sheets" in the table panel, paste, press **Fill the table**. Or click a cell on the page and press Ctrl+V to paste from that cell on. Tabs, commas and "quoted, cells" are understood. Limits: 80 rows, 10 columns; the person is told when cells did not fit.
- **Move a row:** ▲ ▼ in the table panel and in the floating toolbar. The header row stays first.
- **Column borders:** drag the thin handles between columns on the page (undo works).

**Before the PDF:** Generate PDF now shows a checklist (empty picture slots, "Type your text" left in a text box, items outside the page, a table with only a header, status still Draft). It never blocks: "Generate anyway" is always there.

**History:** the **History** button lists up to 10 earlier copies of the report (one every 5 minutes while saving, plus one before each restore). They are kept **in this browser only**, not on the server.

New files: `align.js` (align/distribute/ratio maths), `checks.js`, `history.js`. Unit tests for the maths live in table-ops/align helpers, which are plain functions.
