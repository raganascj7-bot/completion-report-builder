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
