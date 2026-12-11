/**
 * Canva-style arranging for exact-copy pages: select a text, picture or shape on
 * the page, drag it, resize it with the handles, nudge it with the arrow keys,
 * add text boxes and shapes, undo and redo.
 *
 * What is stored, per report page (see app/layouts.php, normalize_report_layout):
 *   geo     { elementId: {x, y, w, h} }   template elements the person moved or resized
 *   extras  [ {id, kind, x, y, w, h, …} ] text boxes and shapes the person added
 * The template itself is never changed. layout-render.js draws both, in the
 * preview and in the PDF.
 *
 * This module only knows about the page being dragged. The selection, the
 * side panels and the page list stay in layout-editor.js, which passes in a
 * small api (see initArrange).
 */
import { $$ } from '../lib/dom.js';
import { toast } from '../lib/ui.js';
import { change } from './store.js';
import { alignBoxes, boundsOf, distributeBoxes } from './align.js';
import * as Tbl from './table-ops.js';

export const PAGE_W = 794;
const MIN_SIZE = 8;
const SNAP_SCREEN_PX = 6;          // how close (on screen) an edge must be to snap
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

let api = null;
let drag = null;
const undoStack = [];
const redoStack = [];

const round1 = (value) => Math.round(value * 10) / 10;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/* ---------- Reading the page ---------- */

export const isLocked = (page, id) => Boolean(page?.locked?.includes(id));
const multiIds = () => (api?.multi ? [...api.multi()] : []);
const LOCK_MESSAGE = 'That item is locked. Unlock it first to move or resize it.';

const pageElement = (pageId) => api.preview.querySelector(`.report-page[data-lt-page="${CSS.escape(pageId)}"]`);
const zoomOf = (element) => (element.getBoundingClientRect().width / PAGE_W) || 1;
const elementIn = (pageEl, id) => pageEl?.querySelector(`[data-el="${CSS.escape(id)}"]`) ?? null;
const boxOf = (element) => ({ x: element.offsetLeft, y: element.offsetTop, w: element.offsetWidth, h: element.offsetHeight });

/** Where an element is now: the saved box, or what the browser drew. */
export function effectiveBox(page, id) {
    const extra = page.extras?.find((item) => item.id === id);
    if (extra) return { x: extra.x, y: extra.y, w: extra.w, h: extra.h };
    if (page.geo?.[id]) return { ...page.geo[id] };
    const element = elementIn(pageElement(page.id), id);
    return element ? boxOf(element) : null;
}

/** Edges and centres other elements and the page offer for snapping. */
function snapTargets(pageEl, moving) {
    const xs = [0, PAGE_W / 2, PAGE_W];
    const ys = [0, pageEl.offsetHeight / 2, pageEl.offsetHeight];
    pageEl.querySelectorAll('[data-el]').forEach((element) => {
        if (element === moving || element.classList.contains('lt-link')) return;
        const b = boxOf(element);
        if (b.w < 2 || b.h < 2) return;
        xs.push(b.x, b.x + b.w / 2, b.x + b.w);
        ys.push(b.y, b.y + b.h / 2, b.y + b.h);
    });
    return { xs, ys };
}

function nearest(values, targets, tolerance) {
    let best = null;
    values.forEach((value) => targets.forEach((target) => {
        const gap = target - value;
        if (Math.abs(gap) <= tolerance && (best === null || Math.abs(gap) < Math.abs(best.gap))) best = { gap, at: target };
    }));
    return best;
}

/* ---------- The selection frame (handles) ---------- */

/** (Re)draws the frame around the selected element. Called after every render and every drag step. */
/** Small toolbar that floats above a selected table (buttons are handled in layout-editor.js). */
function tableToolbar() {
    const button = (op, label, title) => `<button type="button" data-lt-float="${op}" title="${title}" aria-label="${title}">${label}</button>`;
    return `<div class="tbl-float">`
        + button('row+', '＋ Row', 'Add a row below the selected cell') + button('row-', '− Row', 'Delete the selected cell’s row')
        + button('row-up', '▲ Row', 'Move the selected cell’s row up') + button('row-down', '▼ Row', 'Move the selected cell’s row down')
        + button('col+', '＋ Col', 'Add a column after the selected cell') + button('col-', '− Col', 'Delete the selected cell’s column') + '</div>';
}

/** Thin handles on the borders between table columns: drag one to change the column widths. */
function columnGrips(page, id, box) {
    const item = page?.extras?.find((entry) => entry.id === id);
    if (!item || item.kind !== 'table' || isLocked(page, id)) return '';
    const cols = Tbl.columnCount(item);
    if (cols < 2) return '';
    const shares = item.colW?.length === cols ? item.colW : Array(cols).fill(1 / cols);
    let used = 0;
    return shares.slice(0, -1).map((share, index) => {
        used += share;
        return `<span class="tbl-grip" data-grip="${index}" style="left:${used * 100}%" title="Drag to change the column width"></span>`;
    }).join('');
}

export function drawFrame(guides = [], override = null) {
    if (!api) return;
    $$('.arr-layer', api.preview).forEach((node) => node.remove());
    if (!api.isActive()) return;
    const id = api.selected();
    const pageEl = id ? pageElement(api.current()) : null;
    const element = pageEl ? elementIn(pageEl, id) : null;
    if (!element) return;
    const zoom = zoomOf(pageEl);
    const b = override ?? boxOf(element);
    const others = multiIds().map((otherId) => elementIn(pageEl, otherId)).filter(Boolean).map((el) => boxOf(el));
    const grips = element.classList.contains('lt-table') ? columnGrips(api.pageById(api.current()), id, b) : '';
    const layer = document.createElement('div');
    layer.className = 'arr-layer';
    layer.style.cssText = `width:${PAGE_W}px;height:${pageEl.offsetHeight}px;transform:scale(${zoom});--arr-px:${1 / zoom}px`;
    layer.innerHTML = others.map((o) => `<div class="arr-frame arr-multi" style="left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px"></div>`).join('')
        + `<div class="arr-frame${isLocked(api.pageById(api.current()), id) ? ' is-locked' : ''}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px">`
        + (isLocked(api.pageById(api.current()), id) ? '<span class="arr-lock" title="Locked">🔒</span>'
            : multiIds().length ? '' : HANDLES.map((dir) => `<span class="arr-handle arr-${dir}" data-dir="${dir}" style="cursor:${CURSORS[dir]}"></span>`).join(''))
        + (element.classList.contains('lt-table') && !multiIds().length ? tableToolbar() : '')
        + grips
        + '</div>'
        + guides.map((guide) => (guide.axis === 'x'
            ? `<div class="arr-guide" style="left:${guide.at}px;top:0;width:var(--arr-px);height:100%"></div>`
            : `<div class="arr-guide" style="top:${guide.at}px;left:0;height:var(--arr-px);width:100%"></div>`)).join('');
    pageEl.parentElement.append(layer);
}

/* ---------- Dragging ---------- */

function onPointerDown(event) {
    if (!api.isActive() || event.button !== 0) return;
    const handle = event.target.closest('.arr-handle');
    const frameEl = event.target.closest('.preview-frame');
    const pageEl = frameEl?.querySelector('.report-page[data-lt-page]');
    if (!pageEl) return;
    const target = handle ? elementIn(pageEl, api.selected()) : event.target.closest('[data-el]');
    if (!target || !pageEl.contains(target)) return;

    const id = target.dataset.el;
    const pageId = pageEl.dataset.ltPage;
    if (!handle && (event.shiftKey || event.ctrlKey || event.metaKey) && api.current() === pageId && api.selected() && api.selected() !== id) {
        event.preventDefault();   // Shift or Ctrl + click adds the item to the selection
        api.toggleMulti(id);
        return;
    }
    const inGroup = multiIds().length > 0 && (id === api.selected() || multiIds().includes(id)) && api.current() === pageId;
    if (!handle && !inGroup && (api.selected() !== id || api.current() !== pageId)) api.select(pageId, id);
    const page = api.pageById(pageId);
    if (!page) return;
    event.preventDefault();   // no text selection, no native picture drag
    if (isLocked(page, id) && !inGroup) return;   // locked: selectable, but it stays where it is
    if (handle && multiIds().length) return;

    drag = {
        mode: handle ? 'resize' : 'move', dir: handle?.dataset.dir ?? '', id, pageId, pageEl, target, page,
        startX: event.clientX, startY: event.clientY, zoom: zoomOf(pageEl),
        box0: boxOf(target), box: boxOf(target), moved: false, before: snapshotOf(page),
        keepRatio: target.classList.contains('lt-img'), targets: snapTargets(pageEl, target),
        group: inGroup
            ? [api.selected(), ...multiIds()].filter((gid) => gid !== id && !isLocked(page, gid))
                .map((gid) => ({ id: gid, target: elementIn(pageEl, gid) })).filter((entry) => entry.target)
                .map((entry) => ({ ...entry, box0: boxOf(entry.target) }))
            : [],
    };
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerCancel);
}

function computeBox(event) {
    const { box0, zoom, dir, mode } = drag;
    const dx = (event.clientX - drag.startX) / zoom;
    const dy = (event.clientY - drag.startY) / zoom;
    const tolerance = event.altKey ? 0 : SNAP_SCREEN_PX / zoom;
    const guides = [];
    const pageH = drag.pageEl.offsetHeight;
    let { x, y, w, h } = box0;

    if (mode === 'move') {
        x = box0.x + dx;
        y = box0.y + dy;
        if (tolerance) {
            const sx = nearest([x, x + w / 2, x + w], drag.targets.xs, tolerance);
            const sy = nearest([y, y + h / 2, y + h], drag.targets.ys, tolerance);
            if (sx) { x += sx.gap; guides.push({ axis: 'x', at: sx.at }); }
            if (sy) { y += sy.gap; guides.push({ axis: 'y', at: sy.at }); }
        }
        x = clamp(x, -w + 20, PAGE_W - 20);
        y = clamp(y, -h + 20, pageH - 20);
        return { box: { x, y, w, h }, guides };
    }

    // Resize: the edges named in dir move, the others stay.
    let left = box0.x;
    let top = box0.y;
    let right = box0.x + box0.w;
    let bottom = box0.y + box0.h;
    if (dir.includes('w')) left += dx;
    if (dir.includes('e')) right += dx;
    if (dir.includes('n')) top += dy;
    if (dir.includes('s')) bottom += dy;
    if (tolerance) {
        if (dir.includes('w')) { const s = nearest([left], drag.targets.xs, tolerance); if (s) { left = s.at; guides.push({ axis: 'x', at: s.at }); } }
        if (dir.includes('e')) { const s = nearest([right], drag.targets.xs, tolerance); if (s) { right = s.at; guides.push({ axis: 'x', at: s.at }); } }
        if (dir.includes('n')) { const s = nearest([top], drag.targets.ys, tolerance); if (s) { top = s.at; guides.push({ axis: 'y', at: s.at }); } }
        if (dir.includes('s')) { const s = nearest([bottom], drag.targets.ys, tolerance); if (s) { bottom = s.at; guides.push({ axis: 'y', at: s.at }); } }
    }
    if (right - left < MIN_SIZE) { if (dir.includes('w')) left = right - MIN_SIZE; else right = left + MIN_SIZE; }
    if (bottom - top < MIN_SIZE) { if (dir.includes('n')) top = bottom - MIN_SIZE; else bottom = top + MIN_SIZE; }
    w = right - left;
    h = bottom - top;

    const corner = dir.length === 2;
    if (corner && (drag.keepRatio !== event.shiftKey) && box0.h > 0) {
        // Corner handle on a picture (or Shift on anything): keep the proportions.
        const ratio = box0.w / box0.h;
        const byWidth = Math.abs(w - box0.w) / box0.w >= Math.abs(h - box0.h) / box0.h;
        if (byWidth) h = w / ratio; else w = h * ratio;
        if (dir.includes('w')) left = right - w;
        if (dir.includes('n')) top = bottom - h;
        guides.length = 0;
    }
    return { box: { x: left, y: top, w, h }, guides };
}

function applyBox(element, box, resize) {
    element.style.left = `${box.x}px`;
    element.style.top = `${box.y}px`;
    if (resize) {
        element.style.width = `${box.w}px`;
        element.style.height = `${box.h}px`;
        if (element.dataset.maxh) element.dataset.maxh = String(Math.round(box.h));
    }
}

function onPointerMove(event) {
    if (!drag) return;
    const travelled = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    if (!drag.moved && travelled < 3) return;
    drag.moved = true;
    const { box, guides } = computeBox(event);
    drag.box = box;
    applyBox(drag.target, box, drag.mode === 'resize');
    drag.group.forEach((member) => applyBox(member.target, { x: member.box0.x + box.x - drag.box0.x, y: member.box0.y + box.y - drag.box0.y }, false));
    drawFrame(guides, box);
}

function finishDrag() {
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('pointercancel', onPointerCancel);
    const finished = drag;
    drag = null;
    return finished;
}

function onPointerUp() {
    const finished = finishDrag();
    if (!finished?.moved) return;
    const box = { x: round1(finished.box.x), y: round1(finished.box.y), w: round1(finished.box.w), h: round1(finished.box.h) };
    if (finished.group.length) {
        const dx = box.x - finished.box0.x;
        const dy = box.y - finished.box0.y;
        const boxes = { [finished.id]: box };
        finished.group.forEach((member) => { boxes[member.id] = { ...member.box0, x: round1(member.box0.x + dx), y: round1(member.box0.y + dy) }; });
        writeBoxes(finished.page, boxes, finished.before);
        return;
    }
    writeBox(finished.page, finished.id, box, finished.before);
}

function onPointerCancel() {
    const finished = finishDrag();
    if (finished?.moved) change({ structural: true });   // draw the saved positions again
}

/* ---------- Writing changes ---------- */

const snapshotOf = (page) => JSON.stringify({ geo: page.geo ?? {}, extras: page.extras ?? [], hidden: page.hidden ?? [], styles: page.styles ?? {}, locked: page.locked ?? [] });

/** Remembers the page as it is now, so the next change can be undone. */
export const recordUndo = (page) => pushUndo(page);

function pushUndo(page, snap = snapshotOf(page)) {
    undoStack.push({ pageId: page.id, snap });
    if (undoStack.length > 80) undoStack.shift();
    redoStack.length = 0;
}

function writeBox(page, id, box, before, { structural = true } = {}) {
    pushUndo(page, before);
    const extraIndex = page.extras?.findIndex((item) => item.id === id) ?? -1;
    if (extraIndex >= 0) {
        page.extras = page.extras.map((item, index) => (index === extraIndex ? { ...item, ...box } : item));
    } else {
        page.geo = { ...(page.geo ?? {}), [id]: box };
    }
    change({ structural });
}

/** Saves several boxes as one undo step. */
function writeBoxes(page, boxes, before = snapshotOf(page)) {
    pushUndo(page, before);
    const extraIds = new Set((page.extras ?? []).map((item) => item.id));
    page.extras = (page.extras ?? []).map((item) => (boxes[item.id] ? { ...item, ...boxes[item.id] } : item));
    const geo = { ...(page.geo ?? {}) };
    Object.entries(boxes).forEach(([id, box]) => { if (!extraIds.has(id)) geo[id] = box; });
    page.geo = geo;
    change({ structural: true });
}

/** Where each of these items is now (items that are locked are left out). */
function boxesOf(page, ids) {
    const out = {};
    ids.forEach((id) => {
        if (isLocked(page, id)) return;
        const box = effectiveBox(page, id);
        if (box) out[id] = box;
    });
    return out;
}

/** Aligns the items to the page (one item) or to each other (several). */
export function alignItems(page, ids, mode) {
    const boxes = boxesOf(page, ids);
    if (!Object.keys(boxes).length) { toast(LOCK_MESSAGE, { error: true }); return; }
    const pageH = pageElement(page.id)?.offsetHeight ?? 1123;
    const area = Object.keys(boxes).length > 1 && ids.length > 1 ? boundsOf(boxes) : { x: 0, y: 0, w: PAGE_W, h: pageH };
    const moves = alignBoxes(boxes, mode, area);
    writeBoxes(page, Object.fromEntries(Object.entries(moves).map(([id, patch]) => [id, { ...boxes[id], ...patch }])));
}

export function distributeItems(page, ids, axis) {
    const boxes = boxesOf(page, ids);
    const moves = distributeBoxes(boxes, axis);
    if (!Object.keys(moves).length) { toast('Pick at least three items that are not locked.', { error: true }); return; }
    writeBoxes(page, Object.fromEntries(Object.entries(moves).map(([id, patch]) => [id, { ...boxes[id], ...patch }])));
}

/** Makes the item as wide as the page (with a side margin). */
export function fullWidth(page, id, margin = 60) {
    const box = effectiveBox(page, id);
    if (!box || isLocked(page, id)) return;
    writeBoxes(page, { [id]: { ...box, x: margin, w: PAGE_W - margin * 2 } });
}

export function toggleLock(page, ids) {
    const all = ids.every((id) => isLocked(page, id));
    pushUndo(page);
    const set = new Set(page.locked ?? []);
    ids.forEach((id) => { if (all) set.delete(id); else set.add(id); });
    page.locked = [...set];
    change({ structural: true });
}

let group = { pageId: null, until: 0 };

/** Sets an element's box from the keyboard or numbers typed in the panel; a burst of changes is one undo step. */
export function setBox(page, id, patch) {
    const current = effectiveBox(page, id);
    if (!current) return;
    if (isLocked(page, id)) { toast(LOCK_MESSAGE, { error: true }); return; }
    const next = { ...current, ...patch };
    next.w = Math.max(MIN_SIZE, next.w);
    next.h = Math.max(MIN_SIZE, next.h);
    const now = Date.now();
    if (!(group.pageId === page.id && now < group.until)) pushUndo(page);
    group = { pageId: page.id, until: now + 700 };
    const extraIndex = page.extras?.findIndex((item) => item.id === id) ?? -1;
    if (extraIndex >= 0) page.extras = page.extras.map((item, index) => (index === extraIndex ? { ...item, ...next } : item));
    else page.geo = { ...(page.geo ?? {}), [id]: next };
    change();
}

export function resetBox(page, id) {
    if (!page.geo?.[id]) return;
    pushUndo(page);
    const geo = { ...page.geo };
    delete geo[id];
    page.geo = geo;
    change({ structural: true });
}

export function hasMoved(page, id) {
    return Boolean(page.geo?.[id]);
}

let extraSeq = 0;
export const newExtraId = () => `x${Date.now().toString(36)}${(extraSeq += 1).toString(36)}`;

const EXTRA_DEFAULTS = {
    text: { w: 280, h: 64, text: 'Type your text', font: 'sans', size: 24, weight: 400, italic: false, color: '#111111', align: 'left', fill: '', border: '', borderW: 0, radius: 0 },
    rect: { w: 220, h: 130, text: '', font: 'sans', size: 16, weight: 400, italic: false, color: '#111111', align: 'left', fill: '#e8ecff', border: '', borderW: 0, radius: 8 },
    ellipse: { w: 160, h: 160, text: '', font: 'sans', size: 16, weight: 400, italic: false, color: '#111111', align: 'left', fill: '#e8ecff', border: '', borderW: 0, radius: 0 },
    table: {
        w: 674, h: 120, text: '', font: 'sans', size: 14, weight: 400, italic: false, color: '#111111', align: 'left',
        fill: '', border: '#cbd5e1', borderW: 1, radius: 0,
        rows: [['Column 1', 'Column 2', 'Column 3'], ['', '', ''], ['', '', '']], colW: [1 / 3, 1 / 3, 1 / 3],
        header: true, headerFill: '#1f2937', headerColor: '#ffffff', stripe: '#f1f5f9', pad: 8, flow: true, cont: '',
    },
};

/** Adds a text box or shape in the middle of the page. Returns its id. */
export function addExtra(page, kind, pageHeight) {
    if ((page.extras?.length ?? 0) >= 60) {
        toast('That page already has 60 added items.', { error: true });
        return null;
    }
    const base = EXTRA_DEFAULTS[kind] ?? EXTRA_DEFAULTS.text;
    const offset = ((page.extras?.length ?? 0) % 6) * 14;
    const item = {
        id: newExtraId(), kind, ...structuredClone(base), link: '',
        x: round1((PAGE_W - base.w) / 2 + offset), y: round1((pageHeight - base.h) / 2 + offset),
    };
    pushUndo(page);
    page.extras = [...(page.extras ?? []), item];
    change({ structural: true });
    return item.id;
}

export function updateExtra(page, id, patch, { undoable = false } = {}) {
    if (undoable) pushUndo(page);
    page.extras = (page.extras ?? []).map((item) => (item.id === id ? { ...item, ...patch } : item));
    change(undoable ? { structural: true } : {});
}

export function duplicateExtra(page, id) {
    const source = page.extras?.find((item) => item.id === id);
    if (!source || page.extras.length >= 60) return null;
    pushUndo(page);
    const copy = { ...structuredClone(source), id: newExtraId(), x: round1(source.x + 16), y: round1(source.y + 16), cont: '' };
    page.extras = [...page.extras, copy];
    change({ structural: true });
    return copy.id;
}

/** Order on the page: 'front' or 'back' among the added items. */
export function reorderExtra(page, id, where) {
    const list = [...(page.extras ?? [])];
    const index = list.findIndex((item) => item.id === id);
    if (index < 0) return;
    pushUndo(page);
    const [item] = list.splice(index, 1);
    if (where === 'front') list.push(item);
    else if (where === 'forward') list.splice(Math.min(list.length, index + 1), 0, item);
    else if (where === 'backward') list.splice(Math.max(0, index - 1), 0, item);
    else list.unshift(item);
    page.extras = list;
    change({ structural: true });
}

/** Removes several items as one undo step. */
export function removeItems(page, ids) {
    pushUndo(page);
    const extraIds = new Set(ids.filter((id) => page.extras?.some((item) => item.id === id)));
    page.extras = (page.extras ?? []).filter((item) => !extraIds.has(item.id));
    page.hidden = [...new Set([...(page.hidden ?? []), ...ids.filter((id) => !extraIds.has(id))])];
    change({ structural: true });
    api.select(page.id, null);
}

/** Removes an added item, or hides a template element (the template is never changed). */
export function removeElement(page, id) {
    if (isLocked(page, id)) { toast(LOCK_MESSAGE, { error: true }); return; }
    pushUndo(page);
    if (page.extras?.some((item) => item.id === id)) {
        page.extras = page.extras.filter((item) => item.id !== id);
    } else {
        page.hidden = [...new Set([...(page.hidden ?? []), id])];
    }
    change({ structural: true });
}

/* ---------- Undo and redo ---------- */

function restore(page, snap) {
    const state = JSON.parse(snap);
    page.geo = state.geo;
    page.extras = state.extras;
    page.hidden = state.hidden;
    page.styles = state.styles ?? {};
    page.locked = state.locked ?? [];
    change({ structural: true });
}

export function undo() {
    let step = undoStack.pop();
    while (step && !api.pageById(step.pageId)) step = undoStack.pop();
    if (!step) { toast('Nothing to undo.'); return; }
    const page = api.pageById(step.pageId);
    redoStack.push({ pageId: page.id, snap: snapshotOf(page) });
    restore(page, step.snap);
}

export function redo() {
    let step = redoStack.pop();
    while (step && !api.pageById(step.pageId)) step = redoStack.pop();
    if (!step) { toast('Nothing to redo.'); return; }
    const page = api.pageById(step.pageId);
    undoStack.push({ pageId: page.id, snap: snapshotOf(page) });
    restore(page, step.snap);
}

export const canUndo = () => undoStack.some((step) => api.pageById(step.pageId));
export const canRedo = () => redoStack.some((step) => api.pageById(step.pageId));

/* ---------- Keyboard ---------- */

function onKeyDown(event) {
    if (!api?.isActive() || drag) return;
    const field = event.target.closest?.('input, textarea, select, button, [contenteditable="true"], dialog[open]');
    if (field) return;
    const key = event.key.toLowerCase();
    const mod = event.ctrlKey || event.metaKey;
    if (mod && key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
    if (mod && key === 'y') { event.preventDefault(); redo(); return; }
    const id = api.selected();
    const page = api.pageById(api.current());
    if (!id || !page) return;

    if (key === 'escape') { api.select(page.id, null); return; }
    if (key === 'delete' || key === 'backspace') {
        event.preventDefault();
        const ids = [id, ...multiIds()].filter((one) => !isLocked(page, one));
        if (!ids.length) { toast(LOCK_MESSAGE, { error: true }); return; }
        removeItems(page, ids);
        return;
    }
    if (mod && key === 'd') {
        event.preventDefault();
        const copy = duplicateExtra(page, id);
        if (copy) api.select(page.id, copy);
        return;
    }
    const step = event.shiftKey ? 10 : 1;
    const move = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[key];
    if (!move) return;
    event.preventDefault();
    const ids = [id, ...multiIds()];
    const boxes = boxesOf(page, ids);
    if (!Object.keys(boxes).length) { toast(LOCK_MESSAGE, { error: true }); return; }
    const now = Date.now();
    const moved = Object.fromEntries(Object.entries(boxes).map(([one, box]) => [one, { ...box, x: round1(box.x + move[0]), y: round1(box.y + move[1]) }]));
    if (!(group.pageId === page.id && now < group.until)) pushUndo(page);   // a burst of key presses is one undo step
    group = { pageId: page.id, until: now + 700 };
    page.extras = (page.extras ?? []).map((item) => (moved[item.id] ? { ...item, ...moved[item.id] } : item));
    page.geo = { ...(page.geo ?? {}), ...Object.fromEntries(Object.entries(moved).filter(([one]) => !page.extras.some((item) => item.id === one))) };
    change();
    Object.entries(moved).forEach(([one, box]) => {
        const element = elementIn(pageElement(page.id), one);
        if (element) { element.style.left = `${box.x}px`; element.style.top = `${box.y}px`; }
    });
    drawFrame();
}

/* ---------- Dragging a column border ---------- */

let gripDrag = null;

function onGripDown(event) {
    const grip = event.target.closest?.('.tbl-grip');
    if (!grip || !api.isActive() || event.button !== 0) return;
    const page = api.pageById(api.current());
    const item = page?.extras?.find((entry) => entry.id === api.selected());
    const pageEl = pageElement(api.current());
    if (!item || !pageEl) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    gripDrag = { page, id: item.id, at: Number(grip.dataset.grip), startX: event.clientX, zoom: zoomOf(pageEl), table: item, colW0: item.colW ? [...item.colW] : null, width: item.w, moved: false };
    gripDrag.before = snapshotOf(page);
    document.addEventListener('pointermove', onGripMove);
    document.addEventListener('pointerup', onGripUp);
    document.addEventListener('pointercancel', onGripUp);
}

function onGripMove(event) {
    if (!gripDrag) return;
    const delta = (event.clientX - gripDrag.startX) / gripDrag.zoom / gripDrag.width;
    const base = { ...gripDrag.table, colW: gripDrag.colW0 };
    const patch = Tbl.dragBorder(base, gripDrag.at, delta);
    if (!patch) return;
    gripDrag.moved = true;
    gripDrag.page.extras = gripDrag.page.extras.map((item) => (item.id === gripDrag.id ? { ...item, ...patch } : item));
    change({ structural: true });
}

function onGripUp() {
    document.removeEventListener('pointermove', onGripMove);
    document.removeEventListener('pointerup', onGripUp);
    document.removeEventListener('pointercancel', onGripUp);
    if (gripDrag?.moved) pushUndo(gripDrag.page, gripDrag.before);
    gripDrag = null;
}

/* ---------- Wiring ---------- */

/**
 * api = {
 *   preview, isActive(), selected(), current(),
 *   pageById(id), select(pageId, elementId | null)
 * }
 */
export function initArrange(options) {
    api = options;
    api.preview.addEventListener('pointerdown', onGripDown);
    api.preview.addEventListener('pointerdown', onPointerDown);
    api.preview.addEventListener('dragstart', (event) => { if (api.isActive()) event.preventDefault(); });
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', () => drawFrame());
}
