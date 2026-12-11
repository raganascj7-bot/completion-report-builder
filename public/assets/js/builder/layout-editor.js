/**
 * Page editor for reports that use an exact-copy template.
 *   left    the report's pages: open, duplicate, move, remove, add from the template
 *   middle  what is selected on the page: its text, picture or link
 *   right   the pages themselves — click a text or picture to select it;
 *           drop or paste a picture onto a picture box to replace it
 * Every change goes through the store, so autosave, conflicts and the
 * browser backup work exactly as for TOLE reports.
 */
import { $, $$, esc, debounce } from '../lib/dom.js';
import { apiUpload } from '../lib/api.js';
import { toast, confirmDialog } from '../lib/ui.js';
import { store, change, setPath } from './store.js';
import { prepareImage } from './image-prep.js';
import {
    prepareLayout, textContent, soleField, LAYOUT_FIELDS, newPageId, fitTexts, LAYOUT_FONT_STACKS, templatePageFor, BLANK_SRC,
} from './layout-render.js';
import {
    initArrange, drawFrame, effectiveBox, setBox, resetBox, hasMoved, addExtra, updateExtra, duplicateExtra,
    reorderExtra, removeElement, undo, redo, canUndo, canRedo, recordUndo, newExtraId,
    alignItems, distributeItems, fullWidth, toggleLock, isLocked, removeItems,
} from './arrange.js';
import { resizeKeepingRatio } from './align.js';
import * as Tbl from './table-ops.js';

let host = null;             // { nav, editor, preview, renderPreview, renderPreviewSoon }
let current = null;          // id of the open report page
let selected = null;         // element id on that page
let uploading = 0;
const multi = new Set();    // more items picked with Shift + click (the first one is `selected`)
let ratioLock = null;        // 'keep proportions' for the size fields; null = on for pictures, off for the rest

const layout = () => prepareLayout(store.design.layout);
const pages = () => store.data?.layout?.pages ?? [];
const pageById = (id) => pages().find((page) => page.id === id);
const templateOf = (page) => templatePageFor(layout(), page);
const blankPage = () => ({ id: newPageId(), src: BLANK_SRC, texts: {}, images: {}, links: {}, hidden: [], geo: {}, styles: {}, extras: [] });

/**
 * A page the report must keep: its template page is marked required and this is the only copy of it.
 * Copies, blank pages and the pages of templates that don't require it can be removed.
 */
const isRequired = (page) => page.src !== BLANK_SRC && templateOf(page)?.required !== false
    && pages().filter((other) => other.src === page.src).length === 1;
const pageName = (page, index) => templateOf(page)?.name || `Page ${index + 1}`;
const asset = (page, name) => `${store.design.assetBase}p${page.src + 1}-${name}`;

function emptySlotsOn(page) {
    const template = templateOf(page);
    if (!template) return 0;
    const hidden = new Set(page.hidden ?? []);
    return template.images.filter((image) => image.role === 'slot' && !hidden.has(image.id) && !page.images?.[image.id]?.imageId).length;
}

/* ---------- Left: pages ---------- */

export function renderLayoutNav() {
    const list = pages();
    if (!current || !pageById(current)) current = list[0]?.id ?? null;
    const done = list.filter((page) => emptySlotsOn(page) === 0).length;
    host.nav.innerHTML = list.map((page, index) => {
        const empty = emptySlotsOn(page);
        const active = page.id === current;
        return `<li><button type="button" class="section-item${active ? ' active' : ''}${empty ? '' : ' done'}" data-lt-open="${page.id}"${active ? ' aria-current="page"' : ''}>
            <span class="section-dot" aria-hidden="true">${empty ? index + 1 : '✓'}</span>
            <span>${esc(pageName(page, index))}${empty ? `<small class="muted"> · ${empty} picture${empty === 1 ? '' : 's'} to add</small>` : ''}</span>
        </button></li>`;
    }).join('') + '<li><button type="button" class="btn btn-ghost btn-sm lt-nav-add" data-lt-nav-blank>+ Blank page</button></li>';
    $('#sectionProgress').textContent = `${done} of ${list.length} pages have all their pictures`;
}

/* ---------- Middle: the selected element ---------- */

function pageTools(page, index) {
    const count = pages().length;
    return `<div class="lt-pagebar">
        <div><span class="muted small">Page ${index + 1} of ${count}</span><h2>${esc(pageName(page, index))}</h2>
            ${isRequired(page) ? '<span class="pill pill-brand" title="Part of the required report structure. You can move it and restyle it, but not remove it.">Required page</span>' : ''}</div>
        <div class="lt-pagebar-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-lt-page-action="up"${index === 0 ? ' disabled' : ''} aria-label="Move page up">↑</button>
            <button type="button" class="btn btn-ghost btn-sm" data-lt-page-action="down"${index === count - 1 ? ' disabled' : ''} aria-label="Move page down">↓</button>
            <button type="button" class="btn btn-secondary btn-sm" data-lt-page-action="duplicate">Duplicate page</button>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-lt-page-action="remove"${count === 1 || isRequired(page) ? ' disabled' : ''}${isRequired(page) ? ' title="Required page: it cannot be removed"' : ''}>Remove</button>
        </div>
    </div>`;
}

function itemList(page) {
    const template = templateOf(page);
    const hidden = new Set(page.hidden ?? []);
    const state = { data: store.data, meta: store.meta };
    const texts = template.texts.map((text) => {
        const value = textContent(text, page, state).value.replace(/\s+/g, ' ').trim();
        return `<li><button type="button" class="lt-item${hidden.has(text.id) ? ' is-hidden' : ''}" data-lt-select="${text.id}">
            <span class="lt-item-kind">${text.pattern ? 'Report value' : 'Text'}</span><span>${esc(value.slice(0, 80) || '(empty)')}</span></button></li>`;
    }).join('');
    const pictures = template.images.filter((image) => image.role !== 'fixed').map((image, index) => {
        const set = page.images?.[image.id]?.imageId;
        const status = set ? 'Replaced' : image.role === 'slot' ? 'Empty — add a picture' : 'Original photo';
        return `<li><button type="button" class="lt-item${hidden.has(image.id) ? ' is-hidden' : ''}${!set && image.role === 'slot' ? ' is-empty' : ''}" data-lt-select="${image.id}">
            <span class="lt-item-kind">Picture ${index + 1}</span><span>${status}</span></button></li>`;
    }).join('');
    return `${arrangeToolbar()}
        <p class="muted small">Click any text or picture on the page (right) to change it. Drag it to move it, drag the square handles to resize. Arrow keys nudge (Shift = 10 px; press Esc first if you are typing), Delete removes, Ctrl+Z undoes.</p>
        ${extrasList(page)}
        ${pictures ? `<p class="design-subhead">Pictures</p><ul class="lt-items">${pictures}</ul>` : ''}
        ${texts ? `<p class="design-subhead">Texts</p><ul class="lt-items">${texts}</ul>` : ''}`;
}

function arrangeToolbar() {
    return `<div class="arr-toolbar" role="toolbar" aria-label="Add to this page">
        <button type="button" class="btn btn-secondary btn-sm" data-lt-add-extra="text">+ Text box</button>
        <button type="button" class="btn btn-secondary btn-sm" data-lt-add-extra="rect">+ Rectangle</button>
        <button type="button" class="btn btn-secondary btn-sm" data-lt-add-extra="ellipse">+ Circle</button>
        <button type="button" class="btn btn-secondary btn-sm" data-lt-add-extra="table">+ Table</button>
        <span class="arr-toolbar-gap"></span>
        <button type="button" class="btn btn-ghost btn-sm" data-lt-undo${canUndo() ? '' : ' disabled'} aria-label="Undo">↶ Undo</button>
        <button type="button" class="btn btn-ghost btn-sm" data-lt-redo${canRedo() ? '' : ' disabled'} aria-label="Redo">↷ Redo</button>
    </div>`;
}

function extrasList(page) {
    if (!page.extras?.length) return '';
    const items = page.extras.map((item) => {
        const label = item.kind === 'text' ? (item.text || '(empty)').replace(/\s+/g, ' ').slice(0, 60)
            : item.kind === 'table' ? `${item.rows.length} rows × ${Tbl.columnCount(item)} columns${item.cont ? ' (continued)' : ''}`
            : item.kind === 'rect' ? 'Rectangle' : 'Circle';
        const kind = item.kind === 'text' ? 'Added text' : item.kind === 'table' ? 'Table' : 'Shape';
        return `<li><button type="button" class="lt-item" data-lt-select="${esc(item.id)}"><span class="lt-item-kind">${kind}${isLocked(page, item.id) ? ' 🔒' : ''}</span><span>${esc(label)}</span></button></li>`;
    }).join('');
    return `<p class="design-subhead">Added to this page</p><ul class="lt-items">${items}</ul>`;
}

const ALIGN_BUTTONS = [['left', '⇤', 'Left'], ['hcenter', '↔', 'Centre'], ['right', '⇥', 'Right'], ['top', '⤒', 'Top'], ['vcenter', '↕', 'Middle'], ['bottom', '⤓', 'Bottom']];
const alignButtons = (what) => `<div class="arr-align" role="group" aria-label="Align ${what}">${ALIGN_BUTTONS.map(([mode, icon, name]) =>
    `<button type="button" class="btn btn-secondary btn-sm" data-lt-align="${mode}" title="Align ${name.toLowerCase()}" aria-label="Align ${name.toLowerCase()}"><span aria-hidden="true">${icon}</span> ${name}</button>`).join('')}</div>`;

const keepsRatio = (page, id) => ratioLock ?? Boolean(templateOf(page)?.images.some((image) => image.id === id));

/** X, Y, width, height in page pixels (a page is 794 px wide), align, lock: exact placement. */
function boxFields(page, id) {
    const box = effectiveBox(page, id);
    if (!box) return '';
    const locked = isLocked(page, id);
    const field = (name, label) => `<label class="arr-num">${label}<input type="number" step="1" data-lt-box="${name}" value="${Math.round(box[name])}"${locked ? ' disabled' : ''}></label>`;
    return `<div class="arr-box"><p class="design-subhead">Position and size</p>
        <div class="arr-box-grid">${field('x', 'X')}${field('y', 'Y')}${field('w', 'Width')}${field('h', 'Height')}</div>
        <label class="arr-none"><input type="checkbox" data-lt-ratio${keepsRatio(page, id) ? ' checked' : ''}${locked ? ' disabled' : ''}> Keep the proportions when I change the width or height</label>
        <p class="design-subhead">Align on the page</p>
        ${alignButtons('on the page')}
        <div class="lt-panel-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-lt-fullwidth${locked ? ' disabled' : ''}>Full page width</button>
            <button type="button" class="btn btn-ghost btn-sm" data-lt-lock aria-pressed="${locked}">${locked ? '🔓 Unlock' : '🔒 Lock in place'}</button>
            ${hasMoved(page, id) ? `<button type="button" class="btn btn-ghost btn-sm" data-lt-reset-box="${esc(id)}"${locked ? ' disabled' : ''}>Back to the template position</button>` : ''}
        </div></div>`;
}

/** Shown when several items are picked with Shift + click. */
function multiPanel(page) {
    const ids = [selected, ...multi];
    const locked = ids.filter((id) => isLocked(page, id)).length;
    return `<div class="stack">
        <div class="lt-selected-head"><button type="button" class="btn btn-ghost btn-sm" data-lt-multi-clear>← Select just one</button><h3>${ids.length} items selected</h3></div>
        <p class="hint">Drag any of them to move them together, or use the arrow keys. Shift + click on the page adds or removes an item.${locked ? ` ${locked} locked item${locked === 1 ? ' stays' : 's stay'} where ${locked === 1 ? 'it is' : 'they are'}.` : ''}</p>
        <p class="design-subhead">Align to each other</p>
        ${alignButtons('the selected items')}
        <p class="design-subhead">Spread out evenly</p>
        <div class="arr-row">
            <button type="button" class="btn btn-secondary btn-sm" data-lt-distribute="x"${ids.length < 3 ? ' disabled' : ''}>↔ Left to right</button>
            <button type="button" class="btn btn-secondary btn-sm" data-lt-distribute="y"${ids.length < 3 ? ' disabled' : ''}>↕ Top to bottom</button>
        </div>
        ${ids.length < 3 ? '<p class="hint">Pick three or more items to spread them out.</p>' : ''}
        <div class="lt-panel-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-lt-lock>🔒 Lock / unlock</button>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-lt-multi-delete>Delete these</button>
        </div>
    </div>`;
}

function extraPanel(page, item) {
    if (item.kind === 'table') return tablePanel(page, item);
    const isText = item.kind === 'text';
    const colorField = (key, label, value, allowNone) => `<div class="arr-color"><span class="arr-color-label">${label}</span>
        <input type="color" aria-label="${label}" data-lt-extra-color="${key}" value="${value || '#ffffff'}"${value ? '' : ' disabled'}>
        ${allowNone ? `<label class="arr-none"><input type="checkbox" data-lt-extra-none="${key}"${value ? '' : ' checked'}> None</label>` : ''}</div>`;
    const fonts = Object.keys(LAYOUT_FONT_STACKS).map((key) => `<option value="${key}"${item.font === key ? ' selected' : ''}>${key[0].toUpperCase()}${key.slice(1)}</option>`).join('');
    return `<div class="stack">
        ${isText ? `<label>Text <textarea rows="4" data-lt-extra-text maxlength="3000">${esc(item.text)}</textarea></label>
        <div class="arr-row">
            <label class="inline-select">Size <input type="number" min="6" max="200" step="1" data-lt-extra="size" value="${item.size}" style="width:70px"></label>
            <label class="inline-select">Font <select data-lt-extra="font">${fonts}</select></label>
        </div>
        <div class="arr-row">
            <button type="button" class="btn btn-sm ${item.weight >= 600 ? 'btn-primary' : 'btn-secondary'}" data-lt-extra-toggle="bold" aria-pressed="${item.weight >= 600}"><b>B</b></button>
            <button type="button" class="btn btn-sm ${item.italic ? 'btn-primary' : 'btn-secondary'}" data-lt-extra-toggle="italic" aria-pressed="${item.italic}"><i>I</i></button>
            ${['left', 'center', 'right'].map((align) => `<button type="button" class="btn btn-sm ${item.align === align ? 'btn-primary' : 'btn-secondary'}" data-lt-extra-align="${align}" aria-pressed="${item.align === align}">${align[0].toUpperCase()}${align.slice(1)}</button>`).join('')}
        </div>
        ${colorField('color', 'Text colour', item.color, false)}` : ''}
        ${colorField('fill', isText ? 'Background' : 'Fill', item.fill, true)}
        ${colorField('border', 'Outline', item.border, true)}
        ${item.border ? `<label class="inline-select">Outline width <input type="number" min="0" max="30" step="1" data-lt-extra="borderW" value="${item.borderW}" style="width:70px"></label>` : ''}
        ${item.kind !== 'ellipse' ? `<label class="inline-select">Rounded corners <input type="number" min="0" max="400" step="1" data-lt-extra="radius" value="${item.radius}" style="width:70px"></label>` : ''}
        ${isText ? `<label>Link address (optional) <input type="url" data-lt-extra="link" value="${esc(item.link ?? '')}" maxlength="2000" placeholder="https://…"></label>` : ''}
        ${boxFields(page, item.id)}
        <div class="lt-panel-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-lt-extra-duplicate="${esc(item.id)}">Duplicate</button>
            <button type="button" class="btn btn-ghost btn-sm" data-lt-extra-order="forward">Forward one</button>
            <button type="button" class="btn btn-ghost btn-sm" data-lt-extra-order="backward">Back one</button>
            <button type="button" class="btn btn-ghost btn-sm" data-lt-extra-order="front">Bring to front</button>
            <button type="button" class="btn btn-ghost btn-sm" data-lt-extra-order="back">Send to back</button>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-lt-extra-delete="${esc(item.id)}">Delete</button>
        </div>
    </div>`;
}

/* ---------- Tables ---------- */

function tablePanel(page, item) {
    const cols = Tbl.columnCount(item);
    const shares = item.colW?.length === cols ? item.colW : Array(cols).fill(1 / cols);
    const colorField = (key, label, value, allowNone) => `<div class="arr-color"><span class="arr-color-label">${label}</span>
        <input type="color" aria-label="${label}" data-lt-extra-color="${key}" value="${value || '#ffffff'}"${value ? '' : ' disabled'}>
        ${allowNone ? `<label class="arr-none"><input type="checkbox" data-lt-extra-none="${key}"${value ? '' : ' checked'}> None</label>` : ''}</div>`;
    const fonts = Object.keys(LAYOUT_FONT_STACKS).map((key) => `<option value="${key}"${item.font === key ? ' selected' : ''}>${key[0].toUpperCase()}${key.slice(1)}</option>`).join('');
    const head = Array.from({ length: cols }, (_, c) => `<th scope="col">
        <div class="tbl-col-tools">
            <button type="button" class="icon-btn" data-lt-tbl="col+" data-at="${c}" title="Add a column before this one" aria-label="Add a column before column ${c + 1}">＋◂</button>
            <button type="button" class="icon-btn" data-lt-tbl="col+" data-at="${c + 1}" title="Add a column after this one" aria-label="Add a column after column ${c + 1}">▸＋</button>
            <button type="button" class="icon-btn danger" data-lt-tbl="col-" data-at="${c}" title="Delete this column"${cols === 1 ? ' disabled' : ''} aria-label="Delete column ${c + 1}">✕</button>
        </div>
        <label class="tbl-share">Width % <input type="number" min="5" max="90" step="1" data-lt-colshare="${c}" value="${Math.round(shares[c] * 100)}"${cols === 1 ? ' disabled' : ''}></label>
    </th>`).join('');
    const body = item.rows.map((row, r) => `<tr>
        <th scope="row"><div class="tbl-row-tools">
            <button type="button" class="icon-btn" data-lt-tbl="row+" data-at="${r}" title="Add a row above" aria-label="Add a row above row ${r + 1}">＋▴</button>
            <button type="button" class="icon-btn" data-lt-tbl="row+" data-at="${r + 1}" title="Add a row below" aria-label="Add a row below row ${r + 1}">＋▾</button>
            <button type="button" class="icon-btn" data-lt-tbl="row-up" data-at="${r}" title="Move this row up"${r <= (item.header !== false ? 1 : 0) ? ' disabled' : ''} aria-label="Move row ${r + 1} up">▲</button>
            <button type="button" class="icon-btn" data-lt-tbl="row-down" data-at="${r}" title="Move this row down"${r < (item.header !== false ? 1 : 0) || r >= item.rows.length - 1 ? ' disabled' : ''} aria-label="Move row ${r + 1} down">▼</button>
            <button type="button" class="icon-btn danger" data-lt-tbl="row-" data-at="${r}" title="Delete this row"${item.rows.length === 1 ? ' disabled' : ''} aria-label="Delete row ${r + 1}">✕</button>
        </div></th>
        ${Array.from({ length: cols }, (_, c) => `<td><input type="text" data-lt-cell="${r},${c}" value="${esc(row[c] ?? '')}" maxlength="500" aria-label="Row ${r + 1}, column ${c + 1}"></td>`).join('')}
    </tr>`).join('');
    return `<div class="stack">
        <p class="hint">${item.rows.length} rows × ${cols} columns. Double-click a cell on the page to type in it. Drag the table to move it; drag its handles to change its width.</p>
        <div class="arr-row">
            <button type="button" class="btn btn-secondary btn-sm" data-lt-tbl="row+" data-at="${item.rows.length}">+ Row</button>
            <button type="button" class="btn btn-secondary btn-sm" data-lt-tbl="col+" data-at="${cols}">+ Column</button>
        </div>
        <details class="tbl-import"><summary>Paste from Excel or Google Sheets</summary>
            <p class="hint">Copy the cells in your spreadsheet, click in the box, press Ctrl+V, then press the button. This replaces the cells of this table. (You can also click a cell on the page and press Ctrl+V to paste from that cell on.)</p>
            <textarea rows="4" data-lt-import placeholder="Paste your cells here" aria-label="Cells copied from a spreadsheet"></textarea>
            <button type="button" class="btn btn-secondary btn-sm" data-lt-import-go>Fill the table</button>
        </details>
        <div class="tbl-edit-wrap"><table class="tbl-edit"><thead><tr><th></th>${head}</tr></thead><tbody>${body}</tbody></table></div>
        <label class="arr-none"><input type="checkbox" data-lt-tbl-opt="header"${item.header !== false ? ' checked' : ''}> First row is a header</label>
        <label class="arr-none"><input type="checkbox" data-lt-tbl-opt="flow"${item.flow !== false ? ' checked' : ''}> Continue on a new page when it gets too long</label>
        <div class="arr-row">
            <label class="inline-select">Text size <input type="number" min="6" max="60" step="1" data-lt-extra="size" value="${item.size}" style="width:70px"></label>
            <label class="inline-select">Font <select data-lt-extra="font">${fonts}</select></label>
            <label class="inline-select">Cell padding <input type="number" min="0" max="40" step="1" data-lt-extra="pad" value="${item.pad ?? 8}" style="width:70px"></label>
        </div>
        <div class="arr-row">
            <button type="button" class="btn btn-sm ${item.weight >= 600 ? 'btn-primary' : 'btn-secondary'}" data-lt-extra-toggle="bold" aria-pressed="${item.weight >= 600}"><b>B</b></button>
            <button type="button" class="btn btn-sm ${item.italic ? 'btn-primary' : 'btn-secondary'}" data-lt-extra-toggle="italic" aria-pressed="${item.italic}"><i>I</i></button>
            ${['left', 'center', 'right'].map((align) => `<button type="button" class="btn btn-sm ${item.align === align ? 'btn-primary' : 'btn-secondary'}" data-lt-extra-align="${align}" aria-pressed="${item.align === align}">${align[0].toUpperCase()}${align.slice(1)}</button>`).join('')}
        </div>
        ${colorField('color', 'Text colour', item.color, false)}
        ${colorField('fill', 'Cell background', item.fill, true)}
        ${colorField('headerFill', 'Header background', item.headerFill, true)}
        ${colorField('headerColor', 'Header text', item.headerColor, false)}
        ${colorField('stripe', 'Alternate rows', item.stripe, true)}
        ${colorField('border', 'Lines', item.border, true)}
        ${item.border ? `<label class="inline-select">Line width <input type="number" min="0" max="30" step="1" data-lt-extra="borderW" value="${item.borderW}" style="width:70px"></label>` : ''}
        ${boxFields(page, item.id)}
        <div class="lt-panel-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-lt-extra-duplicate="${esc(item.id)}">Duplicate</button>
            <button type="button" class="btn btn-ghost btn-sm" data-lt-extra-order="forward">Forward one</button>
            <button type="button" class="btn btn-ghost btn-sm" data-lt-extra-order="backward">Back one</button>
            <button type="button" class="btn btn-ghost btn-sm" data-lt-extra-order="front">Bring to front</button>
            <button type="button" class="btn btn-ghost btn-sm" data-lt-extra-order="back">Send to back</button>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-lt-extra-delete="${esc(item.id)}">Delete</button>
        </div>
    </div>`;
}

/** Applies add/delete row or column from a panel button. */
function tableOperation(page, item, op, at) {
    const patch = op === 'row+' ? Tbl.addRow(item, at) : op === 'row-' ? Tbl.deleteRow(item, at)
        : op === 'col+' ? Tbl.addColumn(item, at) : op === 'col-' ? Tbl.deleteColumn(item, at)
        : op === 'row-up' ? Tbl.moveRow(item, at, -1) : op === 'row-down' ? Tbl.moveRow(item, at, 1) : null;
    if (!patch) {
        if (op.startsWith('row-') && op.length > 4) { toast('The header row stays first, and a row cannot move past the ends.', { error: true }); return; }
        toast(op === 'row+' ? `A table can have up to ${Tbl.MAX_ROWS} rows.` : op === 'col+' ? `A table can have up to ${Tbl.MAX_COLS} columns.` : 'A table needs at least one row and one column.', { error: true });
        return;
    }
    updateExtra(page, item.id, patch, { undoable: true });
    if (op === 'row-up' && activeCell?.id === item.id) activeCell.r = Math.max(0, activeCell.r - 1);
    if (op === 'row-down' && activeCell?.id === item.id) activeCell.r += 1;
}

/** Puts cells copied from a spreadsheet into a table, starting at row r, column c. */
function pasteCells(page, item, text, r = 0, c = 0) {
    const result = Tbl.pasteGrid(item, Tbl.parseGrid(text), r, c);
    if (!result) return false;
    updateExtra(page, item.id, result.patch, { undoable: true });
    scheduleFlow();
    toast(result.cut ? `Pasted. Some cells did not fit (a table holds up to ${Tbl.MAX_ROWS} rows and ${Tbl.MAX_COLS} columns).` : 'Cells pasted.', { error: result.cut });
    return true;
}

/* ---------- Text style (template texts) ---------- */

function textStyleFields(page, text) {
    const look = page.styles?.[text.id] ?? {};
    const font = look.font ?? text.font;
    const weight = look.weight ?? text.weight;
    const italic = look.italic ?? text.italic;
    const align = look.align ?? text.align;
    const size = look.size ?? Math.round(text.size * 10) / 10;
    const colour = look.color ?? text.color;
    const fonts = Object.keys(LAYOUT_FONT_STACKS).map((key) => `<option value="${key}"${font === key ? ' selected' : ''}>${key[0].toUpperCase()}${key.slice(1)}</option>`).join('');
    return `<div class="arr-box"><p class="design-subhead">Text style</p>
        <div class="arr-row">
            <label class="inline-select">Size <input type="number" min="6" max="200" step="1" data-lt-style="size" value="${size}" style="width:70px"></label>
            <label class="inline-select">Font <select data-lt-style="font">${fonts}</select></label>
        </div>
        <div class="arr-row">
            <button type="button" class="btn btn-sm ${weight >= 600 ? 'btn-primary' : 'btn-secondary'}" data-lt-style-toggle="bold" aria-pressed="${weight >= 600}"><b>B</b></button>
            <button type="button" class="btn btn-sm ${italic ? 'btn-primary' : 'btn-secondary'}" data-lt-style-toggle="italic" aria-pressed="${italic}"><i>I</i></button>
            ${['left', 'center', 'right'].map((value) => `<button type="button" class="btn btn-sm ${align === value ? 'btn-primary' : 'btn-secondary'}" data-lt-style-align="${value}" aria-pressed="${align === value}">${value[0].toUpperCase()}${value.slice(1)}</button>`).join('')}
        </div>
        <div class="arr-color"><span class="arr-color-label">Text colour</span><input type="color" aria-label="Text colour" data-lt-style="color" value="${colour}"></div>
        ${page.styles?.[text.id] ? `<button type="button" class="btn btn-ghost btn-sm" data-lt-style-reset="${text.id}">Back to the template style</button>` : ''}
    </div>`;
}

function setTextStyle(page, textId, patch, { undoable = false } = {}) {
    if (undoable) recordUndo(page);
    page.styles = { ...(page.styles ?? {}), [textId]: { ...(page.styles?.[textId] ?? {}), ...patch } };
    change(undoable ? { structural: true } : {});
}

function textPanel(page, text) {
    const state = { data: store.data, meta: store.meta };
    const content = textContent(text, page, state);
    const sole = text.pattern ? soleField(text.pattern) : null;
    const hidden = (page.hidden ?? []).includes(text.id);
    let note = '';
    if (content.source === 'field' && sole) {
        note = `Filled in from <strong>${esc(LAYOUT_FIELDS[sole.field].label)}</strong>. Changing it here changes it on every page that shows it.`;
    } else if (content.source === 'pattern') {
        note = 'Filled in from this report (month, dates…). Typing here replaces it with your own text on this page only.';
    } else if (content.source === 'edited') {
        note = 'Changed on this page.';
    }
    const link = page.links?.[text.id] ?? text.link;
    return `<div class="stack">
        <label>Text
            <textarea rows="${Math.min(10, Math.max(3, content.value.split('\n').length + 1))}" data-lt-text="${text.id}">${esc(content.value)}</textarea></label>
        ${note ? `<p class="hint">${note}</p>` : ''}
        ${link ? `<label>Link address <input type="url" data-lt-link="${text.id}" value="${esc(link)}" maxlength="2000" placeholder="https://drive.google.com/…"></label>` : ''}
        <div class="lt-panel-actions">
            ${content.source === 'edited' ? `<button type="button" class="btn btn-ghost btn-sm" data-lt-reset="${text.id}">Back to the template text</button>` : ''}
            ${isRequired(page) && text.pattern ? '<span class="hint">This report value is part of the required structure, so it cannot be hidden.</span>'
        : `<button type="button" class="btn btn-ghost btn-sm" data-lt-hide="${text.id}">${hidden ? 'Show this text' : 'Hide this text'}</button>`}
        </div>
        ${textStyleFields(page, text)}
        ${boxFields(page, text.id)}
    </div>`;
}

function imagePanel(page, image) {
    const set = page.images?.[image.id];
    const meta = set?.imageId ? store.images[String(set.imageId)] : null;
    const hidden = (page.hidden ?? []).includes(image.id);
    const preview = meta ? meta.url : image.role !== 'slot' ? asset(page, image.id) : '';
    const what = image.role === 'slot' ? 'A picture that is new every month.' : image.role === 'keep' ? 'This photo stays until you replace it.' : 'A logo or icon from the template.';
    return `<div class="stack">
        <p class="hint">${what} Box size ${Math.round(image.w)} × ${Math.round(image.h)} px.</p>
        <div class="lt-drop" data-lt-drop="${image.id}" tabindex="0">
            ${preview ? `<img src="${preview}" alt="">` : '<span>No picture yet</span>'}
            <span class="muted small">${uploading ? 'Uploading…' : 'Click to choose a picture · drag one here · or paste with Ctrl+V'}</span>
        </div>
        <input type="file" accept="image/*" hidden data-lt-file="${image.id}">
        ${meta ? `<label class="inline-select">Fit
            <select data-lt-fit="${image.id}">
                <option value="cover"${set.fit !== 'contain' ? ' selected' : ''}>Fill the box (may crop)</option>
                <option value="contain"${set.fit === 'contain' ? ' selected' : ''}>Show the whole picture</option>
            </select></label>` : ''}
        <div class="lt-panel-actions">
            ${meta ? `<button type="button" class="btn btn-ghost btn-sm" data-lt-unset="${image.id}">${image.role === 'slot' ? 'Remove picture' : 'Back to the original photo'}</button>` : ''}
            <button type="button" class="btn btn-ghost btn-sm" data-lt-hide="${image.id}">${hidden ? 'Show this picture' : 'Hide this picture'}</button>
        </div>
        ${boxFields(page, image.id)}
    </div>`;
}

function linkPanel(page, link) {
    const hidden = (page.hidden ?? []).includes(link.id);
    return `<div class="stack">
        <label>Link address <input type="url" data-lt-link="${link.id}" value="${esc(page.links?.[link.id] ?? link.url)}" maxlength="2000"></label>
        <p class="hint">A clickable area in the PDF.</p>
        <div class="lt-panel-actions"><button type="button" class="btn btn-ghost btn-sm" data-lt-hide="${link.id}">${hidden ? 'Turn link on' : 'Turn link off'}</button></div>
    </div>`;
}

export function renderLayoutEditor() {
    const page = pageById(current);
    if (!page) {
        host.editor.innerHTML = '<p class="muted">This report has no pages.</p>';
        return;
    }
    const index = pages().indexOf(page);
    const template = templateOf(page);
    let body = '';
    if (selected && multi.size) {
        body = multiPanel(page);
    } else if (selected) {
        const text = template.texts.find((item) => item.id === selected);
        const image = template.images.find((item) => item.id === selected);
        const link = template.links.find((item) => item.id === selected);
        const extra = page.extras?.find((item) => item.id === selected);
        const title = text ? 'Text' : image ? 'Picture' : extra ? (extra.kind === 'text' ? 'Added text' : extra.kind === 'table' ? 'Table' : 'Shape') : 'Link';
        body = `<div class="lt-selected-head"><button type="button" class="btn btn-ghost btn-sm" data-lt-select="">← All items on this page</button>
            <h3>${title}</h3></div>`
            + (text ? textPanel(page, text) : image ? imagePanel(page, image) : extra ? extraPanel(page, extra) : link ? linkPanel(page, link) : '');
    } else {
        body = itemList(page);
    }
    const options = layout().pages.map((tpl, i) => `<option value="${i}">${i + 1}. ${esc(tpl.name || `Page ${i + 1}`)}</option>`).join('');
    host.editor.innerHTML = `${pageTools(page, index)}<div class="card lt-panel">${body}</div>
        <div class="lt-addpage">
            <button type="button" class="btn btn-secondary btn-sm" data-lt-blank>+ Add a blank page</button>
            <label class="inline-select">Add a page from the template
                <select data-lt-add><option value="">Choose…</option>${options}</select></label>
        </div>`;
}


function addBlankPageAfterCurrent() {
    const list = pages();
    const blank = blankPage();
    const at = list.findIndex((item) => item.id === current);
    list.splice(at < 0 ? list.length : at + 1, 0, blank);
    current = blank.id;
    selected = null;
    change({ structural: true });
    scrollToPage(blank.id);
}

/* ---------- Typing straight into a table cell on the page ---------- */

let activeCell = null;   // the table cell last clicked: { id, r, c }
let cellEdit = null;     // the open in-place editor: { box, pageId, id, r, c }

function closeCellEditor() {
    const edit = cellEdit;
    cellEdit = null;
    edit?.box.remove();
    return edit;
}

/** Puts a text box exactly over one table cell. Enter / Tab save and move on, Esc cancels. */
function openCellEditor(pageId, id, r, c) {
    closeCellEditor();
    const pageElement = $(`.report-page[data-lt-page="${pageId}"]`, host.preview);
    const page = pageById(pageId);
    const item = page?.extras?.find((entry) => entry.id === id);
    const cellElement = pageElement && $(`[data-el="${id}"] [data-r="${r}"][data-c="${c}"]`, pageElement);
    if (!item || !cellElement) return false;
    activeCell = { id, r, c };
    const frame = pageElement.parentElement;
    const rect = cellElement.getBoundingClientRect();
    const frameRect = frame.getBoundingClientRect();
    const zoom = pageElement.getBoundingClientRect().width / pageElement.offsetWidth || 1;
    const box = document.createElement('textarea');
    box.className = 'cell-editor';
    box.rows = 1;
    box.maxLength = 500;
    box.value = item.rows[r]?.[c] ?? '';
    box.setAttribute('aria-label', `Row ${r + 1}, column ${c + 1}`);
    const head = item.header !== false && r === 0;
    box.style.cssText = `left:${rect.left - frameRect.left}px;top:${rect.top - frameRect.top}px;width:${Math.max(rect.width, 60)}px;`
        + `min-height:${rect.height}px;height:${rect.height}px;font-size:${(Number(item.size) || 14) * zoom}px;font-weight:${head ? 700 : 400};text-align:${item.align || 'left'};`;
    frame.append(box);
    cellEdit = { box, pageId, id, r, c };
    box.focus();
    box.select();
    box.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') { event.preventDefault(); closeCellEditor(); return; }
        if (event.key !== 'Enter' && event.key !== 'Tab') return;
        event.preventDefault();
        const cols = Tbl.columnCount(item);
        let nr = r;
        let nc = c;
        if (event.key === 'Enter') nr = event.shiftKey ? r - 1 : r + 1;
        else if (event.shiftKey) { nc = c - 1; if (nc < 0) { nc = cols - 1; nr = r - 1; } }
        else { nc = c + 1; if (nc >= cols) { nc = 0; nr = r + 1; } }
        commitCell({ next: nr >= 0 ? [nr, Math.max(0, nc)] : null });
    });
    box.addEventListener('blur', () => { if (cellEdit?.box === box) commitCell({}); });
    return true;
}

/** Saves what was typed. With `next`, goes on to that cell (a new row is added when Tab/Enter runs past the end). */
function commitCell({ next = null }) {
    const edit = closeCellEditor();
    if (!edit) return;
    const page = pageById(edit.pageId);
    const item = page?.extras?.find((entry) => entry.id === edit.id);
    if (!item) return;
    const value = edit.box.value.replace(/\s*\n\s*/g, ' ').slice(0, 500);
    let patch = (value !== (item.rows[edit.r]?.[edit.c] ?? '') ? Tbl.setCell(item, edit.r, edit.c, value) : null) ?? {};
    let target = next;
    if (next && next[0] >= item.rows.length) {
        const grown = Tbl.addRow({ ...item, ...patch }, item.rows.length);
        if (grown) patch = { ...patch, ...grown }; else target = null;
    }
    if (Object.keys(patch).length) updateExtra(page, edit.id, patch, { undoable: true });
    scheduleFlow();
    if (target) {
        const [nr, nc] = target;
        // The page is redrawn straight away, so the next box can open at once (no lost keystrokes);
        // if the redraw is still pending, try again shortly.
        if (!openCellEditor(edit.pageId, edit.id, nr, nc)) setTimeout(() => openCellEditor(edit.pageId, edit.id, nr, nc), 80);
    }
}

/* ---------- Tables that run past the bottom of the page ---------- */

const FLOW_MARGIN = 40;       // keep this much free space under a table
let flowTimer = null;
let flowRuns = 0;

export function scheduleFlow() {
    clearTimeout(flowTimer);
    flowTimer = setTimeout(autoFlowTables, 350);
}

/** Natural row bottoms of a table on screen (the table's own min-height is switched off while measuring). */
function measureRows(tableElement) {
    const table = tableElement.querySelector('table');
    if (!table) return null;
    const saved = table.style.height;
    table.style.height = 'auto';
    const bottoms = [...table.rows].map((row) => row.offsetTop + row.offsetHeight);
    table.style.height = saved;
    return bottoms;
}

function rememberFocus() {
    const active = document.activeElement;
    const cell = active?.dataset?.ltCell;
    return cell ? { cell, start: active.selectionStart, end: active.selectionEnd } : null;
}

function restoreFocus(saved) {
    if (!saved) return;
    requestAnimationFrame(() => {
        const field = $(`[data-lt-cell="${saved.cell}"]`, host.editor);
        if (!field) return;
        field.focus();
        try { field.setSelectionRange(saved.start, saved.end); } catch { /* not a text field */ }
    });
}

/**
 * One pass: finds the first table that needs a change and does exactly one of
 *   - clamp its height to the page,
 *   - move rows that run past the page bottom to a continuation on the next page (a new blank page if needed),
 *   - pull rows back from a continuation when they fit again.
 * Every change re-renders, which calls this again, until nothing changes (or the loop guard stops it).
 */
export function autoFlowTables() {
    if (!isLayoutMode() || !store.data?.layout) return;
    if (cellEdit) { scheduleFlow(); return; }
    if (flowRuns > 40) { flowRuns = 0; return; }
    const list = pages();
    for (let pi = 0; pi < list.length; pi += 1) {
        const page = list[pi];
        const template = templateOf(page);
        if (!template) continue;
        const limit = template.height - FLOW_MARGIN;
        const pageElement = $(`.report-page[data-lt-page="${page.id}"]`, host.preview);
        if (!pageElement) continue;
        for (const item of page.extras ?? []) {
            if (item.kind !== 'table' || item.flow === false) continue;
            const element = $(`[data-el="${item.id}"]`, pageElement);
            if (!element) continue;
            const bottoms = measureRows(element);
            if (!bottoms?.length) continue;
            const room = limit - item.y;
            const focus = rememberFocus();

            // 1. rows past the bottom → continuation
            if (bottoms[bottoms.length - 1] > room) {
                const from = bottoms.findIndex((bottom) => bottom > room);
                const split = Tbl.splitRows(item, from);
                if (split) {
                    const next = list[pi + 1];
                    const cont = next?.extras?.find((entry) => entry.kind === 'table' && entry.cont === item.id);
                    recordUndo(page);
                    page.extras = page.extras.map((entry) => (entry.id === item.id
                        ? { ...entry, ...split.head, h: Math.min(entry.h, Math.max(24, bottoms[from - 1])) } : entry));
                    if (cont) {
                        next.extras = next.extras.map((entry) => (entry.id === cont.id
                            ? { ...entry, rows: Tbl.withHeader(item, [...split.moved, ...Tbl.bodyRows(cont)]) } : entry));
                    } else {
                        const target = next && next.src === BLANK_SRC && !next.extras?.length ? next : blankPage();
                        if (target !== next) list.splice(pi + 1, 0, target);
                        target.extras = [{
                            ...structuredClone(item), id: newExtraId(), x: item.x, y: FLOW_MARGIN, h: 24,
                            rows: Tbl.withHeader(item, split.moved), cont: item.id,
                        }];
                    }
                    flowRuns += 1;
                    change({ structural: true });
                    restoreFocus(focus);
                    return;
                }
                // a single row taller than the page: keep it inside the page edge
                if (item.h > room) { updateExtra(page, item.id, { h: Math.max(24, room) }); return; }
                continue;
            }
            // 2. the box itself is taller than the page allows
            if (item.h > room && item.h > bottoms[bottoms.length - 1]) {
                updateExtra(page, item.id, { h: Math.max(24, room) });
                flowRuns += 1;
                return;
            }
            // 3. pull a row back from the continuation
            const next = list[pi + 1];
            const cont = next?.extras?.find((entry) => entry.kind === 'table' && entry.cont === item.id);
            if (cont) {
                const contElement = $(`[data-el="${cont.id}"]`, $(`.report-page[data-lt-page="${next.id}"]`, host.preview) ?? host.preview);
                const contBottoms = contElement ? measureRows(contElement) : null;
                const body = Tbl.bodyRows(cont);
                if (!body.length) {
                    removeContinuation(next, cont);
                    flowRuns += 1;
                    change({ structural: true });
                    return;
                }
                const firstHeight = contBottoms ? contBottoms[Tbl.headerOffset(cont)] - (contBottoms[Tbl.headerOffset(cont) - 1] ?? 0) : null;
                if (firstHeight && bottoms[bottoms.length - 1] + firstHeight <= room && item.rows.length < Tbl.MAX_ROWS) {
                    recordUndo(page);
                    page.extras = page.extras.map((entry) => (entry.id === item.id
                        ? { ...entry, rows: [...entry.rows.map((row) => [...row]), [...body[0]]] } : entry));
                    next.extras = next.extras.map((entry) => (entry.id === cont.id
                        ? { ...entry, rows: Tbl.withHeader(item, body.slice(1)) } : entry));
                    flowRuns += 1;
                    change({ structural: true });
                    restoreFocus(focus);
                    return;
                }
            }
        }
    }
    flowRuns = 0;
}

function removeContinuation(page, cont) {
    page.extras = page.extras.filter((entry) => entry.id !== cont.id);
    if (page.src === BLANK_SRC && !page.extras.length && pages().length > 1) {
        const list = pages();
        list.splice(list.indexOf(page), 1);
        if (current === page.id) current = list[Math.max(0, list.findIndex((p) => p.id !== page.id))]?.id ?? list[0].id;
    }
}

/* ---------- Selection on the pages ---------- */

export function highlightSelection() {
    $$('.lt-editing .is-selected', host.preview).forEach((element) => element.classList.remove('is-selected'));
    $$('.lt-editing .is-current-page', host.preview).forEach((element) => element.classList.remove('is-current-page'));
    const pageElement = $(`.report-page[data-lt-page="${current}"]`, host.preview);
    pageElement?.parentElement?.classList.add('is-current-page');
    if (selected) $(`[data-el="${selected}"]`, pageElement ?? host.preview)?.classList.add('is-selected');
    if (pageElement) fitTexts(pageElement.closest('.preview-pages') ?? host.preview);
    drawFrame();
    scheduleFlow();
}

function scrollToPage(id) {
    const frame = $(`.report-page[data-lt-page="${id}"]`, host.preview)?.parentElement;
    const pane = $('#previewScroll');
    if (frame && pane) pane.scrollTo({ top: frame.offsetTop - 16, behavior: 'smooth' });
}

function open(id, { element = null, scroll = true } = {}) {
    current = id;
    selected = element;
    multi.clear();
    renderLayoutNav();
    renderLayoutEditor();
    highlightSelection();
    if (scroll) scrollToPage(id);
}

/* ---------- Changes ---------- */

function setText(page, text, value) {
    const sole = text.pattern ? soleField(text.pattern) : null;
    if (sole && !(page.texts && text.id in page.texts)) {
        setPath(store.data, sole.path, value);        // shared report value: every page follows
    } else {
        page.texts = { ...(page.texts ?? {}), [text.id]: value };
    }
    change();
}

async function uploadTo(page, elementId, fileList) {
    const file = Array.from(fileList ?? []).find((item) => item.type.startsWith('image/'));
    if (!file) {
        toast('That is not a picture. Use JPG, PNG or WebP.', { error: true });
        return;
    }
    uploading += 1;
    renderLayoutEditor();
    try {
        const prepared = await prepareImage(file);
        if (prepared.size > store.config.uploadMaxMb * 1024 * 1024) throw new Error(`“${file.name}” is larger than ${store.config.uploadMaxMb} MB.`);
        const form = new FormData();
        form.append('uid', store.uid);
        form.append('image', prepared, prepared.name);
        const result = await apiUpload('api/image-upload.php', form);
        store.images[String(result.id)] = { url: result.url, width: result.width, height: result.height };
        const previous = page.images?.[elementId];
        page.images = { ...(page.images ?? {}), [elementId]: { imageId: result.id, fit: previous?.fit ?? 'cover' } };
        change({ structural: true });
    } catch (error) {
        toast(error.message, { error: true, duration: 5000 });
    } finally {
        uploading -= 1;
        renderLayoutEditor();
    }
}

async function pageAction(action) {
    const list = pages();
    const index = list.findIndex((page) => page.id === current);
    const page = list[index];
    if (!page) return;
    if (action === 'up' && index > 0) {
        [list[index - 1], list[index]] = [list[index], list[index - 1]];
    } else if (action === 'down' && index < list.length - 1) {
        [list[index + 1], list[index]] = [list[index], list[index + 1]];
    } else if (action === 'duplicate') {
        const template = templateOf(page);
        // Same texts; pictures that change every month start empty on the copy.
        const images = Object.fromEntries(Object.entries(page.images ?? {})
            .filter(([id]) => template.images.find((image) => image.id === id)?.role !== 'slot'));
        const copy = {
            id: newPageId(), src: page.src, texts: { ...(page.texts ?? {}) }, images, links: { ...(page.links ?? {}) }, hidden: [...(page.hidden ?? [])],
            geo: { ...(page.geo ?? {}) }, styles: structuredClone(page.styles ?? {}),
            extras: (page.extras ?? []).map((item) => ({ ...structuredClone(item), cont: '' })),
        };
        list.splice(index + 1, 0, copy);
        current = copy.id;
        selected = null;
        toast('Page duplicated — add the new pictures to the copy.');
    } else if (action === 'remove') {
        if (isRequired(page)) {
            toast('This is a required page of the report, so it cannot be removed.', { error: true });
            return;
        }
        const sure = await confirmDialog({
            title: 'Remove this page?',
            message: `“${pageName(page, index)}” and its pictures will be removed from this report. The template is not changed.`,
            confirmLabel: 'Remove page', danger: true,
        });
        if (!sure) return;
        list.splice(index, 1);
        current = list[Math.min(index, list.length - 1)]?.id ?? null;
        selected = null;
    } else {
        return;
    }
    change({ structural: true });
    scrollToPage(current);
}

/* ---------- Wiring ---------- */

export function initLayoutEditor(parts) {
    host = parts;
    current = pages()[0]?.id ?? null;
    initArrange({
        preview: host.preview,
        isActive: () => isLayoutMode(),
        selected: () => selected,
        current: () => current,
        pageById,
        select: (pageId, elementId) => open(pageId, { element: elementId, scroll: false }),
        multi: () => multi,
        toggleMulti: (id) => {
            if (multi.has(id)) multi.delete(id); else multi.add(id);
            renderLayoutEditor();
            highlightSelection();
        },
    });

    host.nav.addEventListener('click', (event) => {
        const button = event.target.closest('[data-lt-open]');
        if (button) open(button.dataset.ltOpen);
        if (event.target.closest('[data-lt-nav-blank]')) addBlankPageAfterCurrent();
    });

    host.preview.addEventListener('click', (event) => {
        if (!isLayoutMode()) return;
        const link = event.target.closest('a[href]');
        if (link) event.preventDefault();
        const pageElement = event.target.closest('.report-page[data-lt-page]');
        if (!pageElement) return;
        const element = event.target.closest('[data-el]');
        if (element && (event.shiftKey || event.ctrlKey || event.metaKey) && selected && current === pageElement.dataset.ltPage) return;   // adds to the selection (see arrange.js)
        open(pageElement.dataset.ltPage, { element: element?.dataset.el ?? null, scroll: false });
        if (element?.matches('.lt-text')) $('[data-lt-text], [data-lt-extra-text]', host.editor)?.focus();
    });

    // Remember which table cell was clicked (the floating toolbar works on it).
    host.preview.addEventListener('pointerdown', (event) => {
        const cell = event.target.closest?.('.lt-table td[data-r], .lt-table th[data-r]');
        if (cell) activeCell = { id: cell.closest('.lt-table').dataset.el, r: Number(cell.dataset.r), c: Number(cell.dataset.c) };
    });

    // Double-click a table cell on the page: type right there.
    host.preview.addEventListener('dblclick', (event) => {
        if (!isLayoutMode()) return;
        const cell = event.target.closest('.lt-table td[data-r], .lt-table th[data-r]');
        const pageElement = event.target.closest('.report-page[data-lt-page]');
        if (!cell || !pageElement) return;
        const id = cell.closest('.lt-table').dataset.el;
        const pageId = pageElement.dataset.ltPage;
        if (selected !== id || current !== pageId) open(pageId, { element: id, scroll: false });
        openCellEditor(pageId, id, Number(cell.dataset.r), Number(cell.dataset.c));
    });

    // Buttons of the little toolbar above a selected table.
    host.preview.addEventListener('click', (event) => {
        const button = event.target.closest?.('[data-lt-float]');
        if (!button || !isLayoutMode()) return;
        const page = pageById(current);
        const item = page?.extras?.find((entry) => entry.id === selected);
        if (!item || item.kind !== 'table') return;
        const cell = activeCell?.id === item.id ? activeCell : { r: item.rows.length - 1, c: Tbl.columnCount(item) - 1 };
        const op = button.dataset.ltFloat;
        const at = op === 'row+' ? cell.r + 1 : op === 'col+' ? cell.c + 1 : op.startsWith('row') ? cell.r : cell.c;
        tableOperation(page, item, op, Math.min(at, op.endsWith('+') ? 99 : at));
    });

    // Drop a picture straight onto a picture box on the page.
    host.preview.addEventListener('dragover', (event) => {
        if (isLayoutMode() && event.target.closest('.lt-img')) event.preventDefault();
    });
    host.preview.addEventListener('drop', (event) => {
        const box = event.target.closest('.lt-img');
        const pageElement = event.target.closest('.report-page[data-lt-page]');
        if (!isLayoutMode() || !box || !pageElement) return;
        event.preventDefault();
        open(pageElement.dataset.ltPage, { element: box.dataset.el, scroll: false });
        uploadTo(pageById(pageElement.dataset.ltPage), box.dataset.el, event.dataTransfer.files);
    });

    host.editor.addEventListener('click', (event) => {
        if (!isLayoutMode()) return;
        const page = pageById(current);
        const target = event.target;
        const addKind = target.closest('[data-lt-add-extra]')?.dataset.ltAddExtra;
        if (addKind && page) {
            const id = addExtra(page, addKind, templateOf(page)?.height ?? 1123);
            if (id) { selected = id; refreshLayoutUi(); if (addKind === 'text') $('[data-lt-extra-text]', host.editor)?.select(); }
            return;
        }
        if (target.closest('[data-lt-undo]')) { undo(); return; }
        if (target.closest('[data-lt-redo]')) { redo(); return; }
        const ids = selected ? [selected, ...multi] : [];
        const alignMode = target.closest('[data-lt-align]')?.dataset.ltAlign;
        if (alignMode && page && ids.length) { alignItems(page, ids, alignMode); return; }
        const spread = target.closest('[data-lt-distribute]')?.dataset.ltDistribute;
        if (spread && page) { distributeItems(page, ids, spread); return; }
        if (target.closest('[data-lt-fullwidth]') && page && selected) { fullWidth(page, selected); return; }
        if (target.closest('[data-lt-lock]') && page && ids.length) { toggleLock(page, ids); return; }
        if (target.closest('[data-lt-multi-clear]')) { multi.clear(); refreshLayoutUi(); return; }
        if (target.closest('[data-lt-multi-delete]') && page) {
            const removable = ids.filter((id) => !isLocked(page, id));
            if (!removable.length) { toast('Those items are locked. Unlock them first.', { error: true }); return; }
            removeItems(page, removable);
            return;
        }
        if (target.closest('[data-lt-import-go]') && page && selected) {
            const item = page.extras?.find((entry) => entry.id === selected);
            const box = $('[data-lt-import]', host.editor);
            if (item?.kind === 'table' && box) {
                const blank = { ...item, rows: [['']], colW: [1] };
                const result = Tbl.pasteGrid(blank, Tbl.parseGrid(box.value), 0, 0);
                if (!result) { toast('Paste some cells from your spreadsheet first.', { error: true }); return; }
                updateExtra(page, item.id, { rows: result.patch.rows, colW: result.patch.colW ?? [1] }, { undoable: true });
                scheduleFlow();
                toast(result.cut ? 'Pasted. Some cells did not fit.' : 'Table filled.', { error: result.cut });
            }
            return;
        }
        const resetBoxButton = target.closest('[data-lt-reset-box]');
        if (resetBoxButton && page) { resetBox(page, resetBoxButton.dataset.ltResetBox); return; }
        if (target.closest('[data-lt-blank]') && page) {
            addBlankPageAfterCurrent();
            return;
        }
        const styleToggle = target.closest('[data-lt-style-toggle]')?.dataset.ltStyleToggle;
        const styleAlign = target.closest('[data-lt-style-align]')?.dataset.ltStyleAlign;
        const styleReset = target.closest('[data-lt-style-reset]')?.dataset.ltStyleReset;
        if ((styleToggle || styleAlign || styleReset) && page && selected) {
            const text = templateOf(page).texts.find((item) => item.id === selected);
            if (text) {
                const look = page.styles?.[text.id] ?? {};
                if (styleToggle === 'bold') setTextStyle(page, text.id, { weight: (look.weight ?? text.weight) >= 600 ? 400 : 700 }, { undoable: true });
                else if (styleToggle === 'italic') setTextStyle(page, text.id, { italic: !(look.italic ?? text.italic) }, { undoable: true });
                else if (styleAlign) setTextStyle(page, text.id, { align: styleAlign }, { undoable: true });
                else {
                    recordUndo(page);
                    const styles = { ...(page.styles ?? {}) };
                    delete styles[text.id];
                    page.styles = styles;
                    change({ structural: true });
                }
                return;
            }
        }
        const extraId = selected && page?.extras?.some((item) => item.id === selected) ? selected : null;
        if (extraId) {
            const tableButton = target.closest('[data-lt-tbl]');
            if (tableButton) {
                tableOperation(page, page.extras.find((entry) => entry.id === extraId), tableButton.dataset.ltTbl, Number(tableButton.dataset.at));
                return;
            }
            const toggle = target.closest('[data-lt-extra-toggle]')?.dataset.ltExtraToggle;
            const alignTo = target.closest('[data-lt-extra-align]')?.dataset.ltExtraAlign;
            const item = page.extras.find((entry) => entry.id === extraId);
            if (toggle === 'bold') { updateExtra(page, extraId, { weight: item.weight >= 600 ? 400 : 700 }, { undoable: true }); return; }
            if (toggle === 'italic') { updateExtra(page, extraId, { italic: !item.italic }, { undoable: true }); return; }
            if (alignTo) { updateExtra(page, extraId, { align: alignTo }, { undoable: true }); return; }
            if (target.closest('[data-lt-extra-duplicate]')) {
                const copy = duplicateExtra(page, extraId);
                if (copy) { selected = copy; refreshLayoutUi(); }
                return;
            }
            const order = target.closest('[data-lt-extra-order]')?.dataset.ltExtraOrder;
            if (order) { reorderExtra(page, extraId, order); return; }
            if (target.closest('[data-lt-extra-delete]')) { removeElement(page, extraId); selected = null; refreshLayoutUi(); return; }
        }
        const select = target.closest('[data-lt-select]');
        if (select) {
            open(current, { element: select.dataset.ltSelect || null, scroll: false });
            return;
        }
        const action = target.closest('[data-lt-page-action]');
        if (action) {
            pageAction(action.dataset.ltPageAction);
            return;
        }
        const drop = target.closest('[data-lt-drop]');
        if (drop) {
            $(`[data-lt-file="${drop.dataset.ltDrop}"]`, host.editor)?.click();
            return;
        }
        const hide = target.closest('[data-lt-hide]');
        if (hide && page) {
            const id = hide.dataset.ltHide;
            if (isRequired(page) && templateOf(page).texts.some((text) => text.id === id && text.pattern)) return;
            const hidden = new Set(page.hidden ?? []);
            if (hidden.has(id)) hidden.delete(id); else hidden.add(id);
            page.hidden = [...hidden];
            change({ structural: true });
            return;
        }
        const reset = target.closest('[data-lt-reset]');
        if (reset && page) {
            const texts = { ...(page.texts ?? {}) };
            delete texts[reset.dataset.ltReset];
            page.texts = texts;
            change({ structural: true });
            return;
        }
        const unset = target.closest('[data-lt-unset]');
        if (unset && page) {
            const images = { ...(page.images ?? {}) };
            delete images[unset.dataset.ltUnset];
            page.images = images;
            change({ structural: true });
        }
    });

    host.editor.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && event.target.matches?.('textarea, input')) {
            event.target.blur();   // back to the page: the arrow keys now move the selected item
            return;
        }
        const drop = event.target.closest?.('[data-lt-drop]');
        if (drop && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            $(`[data-lt-file="${drop.dataset.ltDrop}"]`, host.editor)?.click();
        }
    });

    host.editor.addEventListener('dragover', (event) => { if (event.target.closest('[data-lt-drop]')) event.preventDefault(); });
    host.editor.addEventListener('drop', (event) => {
        const drop = event.target.closest('[data-lt-drop]');
        if (!drop) return;
        event.preventDefault();
        uploadTo(pageById(current), drop.dataset.ltDrop, event.dataTransfer.files);
    });

    const typed = debounce(() => host.renderPreviewSoon(), 50);
    host.editor.addEventListener('input', (event) => {
        if (!isLayoutMode()) return;
        const page = pageById(current);
        if (!page) return;
        const template = templateOf(page);
        const box = event.target.closest?.('[data-lt-box]');
        if (box && selected) {
            const value = Number(box.value);
            const key = box.dataset.ltBox;
            if ((key === 'w' || key === 'h') && keepsRatio(page, selected)) return;   // applied when the field is left (see 'change')
            if (Number.isFinite(value)) setBox(page, selected, { [key]: value });
            return;
        }
        if (event.target.matches('[data-lt-extra-text]')) {
            updateExtra(page, selected, { text: event.target.value });
            return;
        }
        const cell = event.target.closest?.('[data-lt-cell]');
        if (cell && selected) {
            const item = page.extras?.find((entry) => entry.id === selected);
            const [r, c] = cell.dataset.ltCell.split(',').map(Number);
            const patch = item ? Tbl.setCell(item, r, c, cell.value) : null;
            if (patch) updateExtra(page, selected, patch);
            host.renderPreviewSoon?.();
            scheduleFlow();
            return;
        }
        const styleField = event.target.closest?.('[data-lt-style]');
        if (styleField && selected && template.texts.some((item) => item.id === selected)) {
            const key = styleField.dataset.ltStyle;
            if (key === 'size') {
                const size = Number(styleField.value);
                if (Number.isFinite(size) && size >= 6 && size <= 200) setTextStyle(page, selected, { size }, { undoable: false });
            } else if (key === 'font') {
                setTextStyle(page, selected, { font: styleField.value }, { undoable: true });
            } else if (key === 'color') {
                setTextStyle(page, selected, { color: styleField.value });
            }
            return;
        }
        const extraField = event.target.closest?.('[data-lt-extra]');
        if (extraField && selected) {
            const key = extraField.dataset.ltExtra;
            const numeric = ['size', 'borderW', 'radius', 'pad'].includes(key);
            updateExtra(page, selected, { [key]: numeric ? Math.max(0, Number(extraField.value) || 0) : extraField.value }, { undoable: key !== 'link' });
            return;
        }
        const colorField = event.target.closest?.('[data-lt-extra-color]');
        if (colorField && selected) {
            updateExtra(page, selected, { [colorField.dataset.ltExtraColor]: colorField.value });
            return;
        }
        if (event.target.matches('[data-lt-extra-none]') && selected) {
            const key = event.target.dataset.ltExtraNone;
            const item = page.extras?.find((entry) => entry.id === selected);
            updateExtra(page, selected, { [key]: event.target.checked ? '' : (key === 'border' ? '#111111' : '#e8ecff') }, { undoable: true });
            if (!event.target.checked && key === 'border' && item && !item.borderW) updateExtra(page, selected, { borderW: 2 });
            return;
        }
        if (event.target.matches('[data-lt-text]')) {
            const text = template.texts.find((item) => item.id === event.target.dataset.ltText);
            if (text) setText(page, text, event.target.value);
            typed();
        } else if (event.target.matches('[data-lt-link]')) {
            page.links = { ...(page.links ?? {}), [event.target.dataset.ltLink]: event.target.value.trim() };
            change();
        }
    });

    host.editor.addEventListener('change', (event) => {
        if (!isLayoutMode()) return;
        const page = pageById(current);
        if (event.target.matches?.('[data-lt-ratio]')) { ratioLock = event.target.checked; return; }
        const sized = event.target.closest?.('[data-lt-box]');
        if (sized && page && selected && ['w', 'h'].includes(sized.dataset.ltBox) && keepsRatio(page, selected)) {
            const value = Number(sized.value);
            const box = effectiveBox(page, selected);
            if (box && Number.isFinite(value) && value > 0) {
                const next = resizeKeepingRatio(box, sized.dataset.ltBox, value, true);
                setBox(page, selected, { w: next.w, h: next.h });
                const now = effectiveBox(page, selected);
                $$('[data-lt-box]', host.editor).forEach((input) => { input.value = Math.round(now[input.dataset.ltBox]); });
            }
            return;
        }
        const share = event.target.closest?.('[data-lt-colshare]');
        if (share && page && selected) {
            const item = page.extras?.find((entry) => entry.id === selected);
            const patch = item ? Tbl.setColumnShare(item, Number(share.dataset.ltColshare), Number(share.value) / 100) : null;
            if (patch) updateExtra(page, selected, patch, { undoable: true });
            return;
        }
        const option = event.target.closest?.('[data-lt-tbl-opt]');
        if (option && page && selected) {
            updateExtra(page, selected, { [option.dataset.ltTblOpt]: option.checked }, { undoable: true });
            return;
        }
        if (event.target.matches('[data-lt-file]') && page) {
            uploadTo(page, event.target.dataset.ltFile, event.target.files);
            event.target.value = '';
        } else if (event.target.matches('[data-lt-fit]') && page) {
            const id = event.target.dataset.ltFit;
            page.images = { ...(page.images ?? {}), [id]: { ...page.images[id], fit: event.target.value } };
            change({ structural: true });
        } else if (event.target.matches('[data-lt-add]') && event.target.value !== '') {
            const list = pages();
            const index = list.findIndex((item) => item.id === current);
            const added = { id: newPageId(), src: Number(event.target.value), texts: {}, images: {}, links: {}, hidden: [], geo: {}, styles: {}, extras: [] };
            list.splice(index + 1, 0, added);
            current = added.id;
            selected = null;
            change({ structural: true });
            scrollToPage(added.id);
        }
    });

    // Paste cells copied from Excel or Google Sheets into the selected table.
    document.addEventListener('paste', (event) => {
        if (!isLayoutMode() || !selected) return;
        const page = pageById(current);
        const item = page?.extras?.find((entry) => entry.id === selected);
        if (item?.kind !== 'table') return;
        const text = event.clipboardData?.getData('text/plain') ?? '';
        if (!/[\t\n]/.test(text.trim())) return;   // one value: the normal paste is fine
        const target = event.target;
        const panelCell = target.closest?.('[data-lt-cell]');
        const inEditor = target.closest?.('.cell-editor');
        if (!panelCell && !inEditor && target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
        let r = 0;
        let c = 0;
        if (panelCell) [r, c] = panelCell.dataset.ltCell.split(',').map(Number);
        else if (cellEdit) ({ r, c } = cellEdit);
        else if (activeCell?.id === item.id) ({ r, c } = activeCell);
        event.preventDefault();
        if (cellEdit) closeCellEditor();
        pasteCells(page, item, text, r, c);
    });

    // Paste a picture into the selected picture box.
    document.addEventListener('paste', (event) => {
        if (!isLayoutMode() || !selected || !event.clipboardData?.files?.length) return;
        const page = pageById(current);
        if (!templateOf(page)?.images.some((image) => image.id === selected)) return;
        event.preventDefault();
        uploadTo(page, selected, event.clipboardData.files);
    });
}

export function isLayoutMode() {
    return store.design?.kind === 'layout' && Boolean(store.design.layout) && Boolean(store.data?.layout);
}

/** Called after a full re-render (structure changed): keep the open page and selection valid. */
export function refreshLayoutUi() {
    if (!pageById(current)) current = pages()[0]?.id ?? null;
    const page = pageById(current);
    const template = page ? templateOf(page) : null;
    if (!selected) multi.clear();
    [...multi].forEach((id) => { if (!(template && ([...template.texts, ...template.images, ...template.links, ...(page?.extras ?? [])].some((item) => item.id === id)))) multi.delete(id); });
    if (selected && !(template && ([...template.texts, ...template.images, ...template.links, ...(page.extras ?? [])].some((item) => item.id === selected)))) selected = null;
    renderLayoutNav();
    renderLayoutEditor();
    highlightSelection();
}
