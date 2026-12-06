/**
 * Arranging the built-in (TOLE) pages.
 *
 * These pages are made from the report's content, so they keep their sections, their
 * order and their data. What can change is where each block sits and how big it is:
 * the title, a photo, a table, the signature block, the contact list...
 * A block is moved with a CSS translate and resized with a uniform scale (top-left
 * origin), so nothing is cut out, nothing reflows, and the PDF matches the preview.
 *
 * Stored in report data (see app/reports.php, normalize_report_arrange):
 *   arrange: { section: { "rp-title.0": { dx, dy, s } } }
 * The key is the block's class and its position among blocks of that class on the page.
 * It applies to every page of that section (a table that continues keeps its title where
 * you put it).
 *
 * Exact-copy designs do not use this: they have their own free arranging (arrange.js).
 */
import { $, $$ } from '../lib/dom.js';
import { toast, confirmDialog } from '../lib/ui.js';
import { store, change } from './store.js';

const PAGE_W = 794;
const MIN_SCALE = 0.2;
const MAX_SCALE = 3;
const SNAP_SCREEN_PX = 6;
const CORNERS = ['nw', 'ne', 'se', 'sw'];
const CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' };

const IMAGE_PAGE = ['rp-title', 'rp-subtitle', 'rp-links', 'rp-images', 'rp-empty'];
const SECTION_BLOCKS = {
    cover: ['rp-cover-logo', 'rp-headline', 'rp-cover-photo', 'rp-prepared-for', 'rp-prepared-by'],
    summary: ['rp-band-logo', 'rp-hline-logo', 'rp-date', 'rp-doc-title', 'rp-block', 'rp-closing', 'rp-sign', 'rp-approved'],
    calendar: IMAGE_PAGE,
    content: IMAGE_PAGE,
    posted: IMAGE_PAGE,
    creatives: IMAGE_PAGE,
    shoots: ['rp-title', 'rp-table-wrap'],
    breakdown: ['rp-title', 'rp-table-wrap'],
    contact: ['rp-c-head', 'rp-c-list', 'rp-c-photo', 'rp-title', 'rp-cs-intro', 'rp-cs-list', 'rp-cs-photo'],
};

let api = null;                 // { preview, isAvailable(), rerender(), onModeChange() }
let active = false;
let selection = null;           // { frame: preview-frame number, section, key }
let drag = null;
let group = { until: 0 };
const undoStack = [];
const redoStack = [];

const round1 = (value) => Math.round(value * 10) / 10;
const round2 = (value) => Math.round(value * 100) / 100;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export const isArranging = () => active;

/* ---------- Applying the arrangement to page HTML ---------- */

const transformOf = (v) => `translate(${v.dx}px, ${v.dy}px) scale(${v.s})`;

/**
 * Takes the HTML of one built-in page and returns it with the saved arrangement applied.
 * While arranging, every block also gets a class and a key so the page can select it.
 */
export function arrangePage(html, arrange, { editing = false } = {}) {
    const hasSaved = arrange && Object.keys(arrange).length > 0;
    if (!hasSaved && !editing) return html;
    const holder = document.createElement('template');
    holder.innerHTML = html.trim();
    const root = holder.content.firstElementChild;
    const section = root?.dataset?.section;
    const classes = SECTION_BLOCKS[section];
    if (!root || !classes) return html;
    classes.forEach((cls) => {
        root.querySelectorAll(`.${cls}`).forEach((element, index) => {
            const key = `${cls}.${index}`;
            const saved = arrange?.[section]?.[key];
            if (saved) {
                element.style.transformOrigin = '0 0';
                element.style.transform = transformOf(saved);
            }
            if (editing) {
                element.classList.add('arr-block');
                element.dataset.blk = key;
            }
        });
    });
    return root.outerHTML;
}

/* ---------- Reading and writing the data ---------- */

const arrangeData = () => store.data?.arrange ?? {};
const valueOf = (section, key) => ({ dx: 0, dy: 0, s: 1, ...(arrangeData()[section]?.[key] ?? {}) });
const snapshot = () => JSON.stringify(arrangeData());

function pushUndo(before = snapshot()) {
    undoStack.push(before);
    if (undoStack.length > 80) undoStack.shift();
    redoStack.length = 0;
    syncButtons();
}

function write(section, key, v) {
    const next = JSON.parse(snapshot());
    const clean = { dx: round1(v.dx), dy: round1(v.dy), s: round2(clamp(v.s, MIN_SCALE, MAX_SCALE)) };
    const original = Math.abs(clean.dx) < 0.5 && Math.abs(clean.dy) < 0.5 && Math.abs(clean.s - 1) < 0.005;
    next[section] ??= {};
    if (original) delete next[section][key]; else next[section][key] = clean;
    if (!Object.keys(next[section]).length) delete next[section];
    if (Object.keys(next).length) store.data.arrange = next; else delete store.data.arrange;
}

/* ---------- Geometry ---------- */

const pageOf = (frame) => frame?.querySelector('.report-page[data-section]');
const zoomOf = (pageEl) => (pageEl.getBoundingClientRect().width / PAGE_W) || 1;

/** A block's rectangle in page pixels, as drawn now (transforms included). */
function rectIn(pageEl, element) {
    const zoom = zoomOf(pageEl);
    const p = pageEl.getBoundingClientRect();
    const r = element.getBoundingClientRect();
    return { x: (r.left - p.left) / zoom, y: (r.top - p.top) / zoom, w: r.width / zoom, h: r.height / zoom };
}

const frameByNumber = (number) => api.preview.querySelector(`.preview-frame[data-page-number="${number}"]`);
const blockIn = (pageEl, key) => pageEl?.querySelector(`[data-blk="${CSS.escape(key)}"]`) ?? null;

function snapTargets(pageEl, moving) {
    const xs = [0, PAGE_W / 2, PAGE_W];
    const ys = [0, pageEl.offsetHeight / 2, pageEl.offsetHeight];
    pageEl.querySelectorAll('.arr-block').forEach((element) => {
        if (element === moving || moving.contains(element) || element.contains(moving)) return;
        const r = rectIn(pageEl, element);
        if (r.w < 2 || r.h < 2) return;
        xs.push(r.x, r.x + r.w / 2, r.x + r.w);
        ys.push(r.y, r.y + r.h / 2, r.y + r.h);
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

/* ---------- The selection frame ---------- */

export function drawBlockFrame(guides = [], override = null) {
    if (!api) return;
    $$('.arr-layer', api.preview).forEach((node) => node.remove());
    if (!active || !selection) return;
    const frame = frameByNumber(selection.frame);
    const pageEl = pageOf(frame);
    const element = blockIn(pageEl, selection.key);
    if (!element) return;
    const zoom = zoomOf(pageEl);
    const r = override ?? rectIn(pageEl, element);
    const layer = document.createElement('div');
    layer.className = 'arr-layer';
    layer.style.cssText = `width:${PAGE_W}px;height:${pageEl.offsetHeight}px;transform:scale(${zoom});--arr-px:${1 / zoom}px`;
    layer.innerHTML = `<div class="arr-frame" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px">`
        + CORNERS.map((dir) => `<span class="arr-handle arr-${dir}" data-dir="${dir}" style="cursor:${CURSORS[dir]}"></span>`).join('')
        + '</div>'
        + guides.map((g) => (g.axis === 'x'
            ? `<div class="arr-guide" style="left:${g.at}px;top:0;width:var(--arr-px);height:100%"></div>`
            : `<div class="arr-guide" style="top:${g.at}px;left:0;height:var(--arr-px);width:100%"></div>`)).join('');
    frame.append(layer);
}

/* ---------- Dragging ---------- */

function onPointerDown(event) {
    if (!active || event.button !== 0) return;
    const handle = event.target.closest('.arr-handle');
    const frame = event.target.closest('.preview-frame');
    const pageEl = pageOf(frame);
    if (!pageEl) return;
    const target = handle ? blockIn(pageEl, selection?.key) : event.target.closest('.arr-block');
    if (!target || !pageEl.contains(target)) return;
    event.preventDefault();

    const section = pageEl.dataset.section;
    const key = target.dataset.blk;
    const number = Number(frame.dataset.pageNumber);
    selection = { frame: number, section, key };
    drawBlockFrame();

    const v0 = valueOf(section, key);
    const rect0 = rectIn(pageEl, target);
    const anchors = { se: [rect0.x, rect0.y], sw: [rect0.x + rect0.w, rect0.y], ne: [rect0.x, rect0.y + rect0.h], nw: [rect0.x + rect0.w, rect0.y + rect0.h] };
    const corner = handle?.dataset.dir ?? '';
    drag = {
        mode: handle ? 'scale' : 'move', corner, section, key, pageEl, target, v0, rect0, v: v0, before: snapshot(),
        startX: event.clientX, startY: event.clientY, zoom: zoomOf(pageEl), moved: false,
        anchor: handle ? anchors[corner] : null, targets: snapTargets(pageEl, target),
    };
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerCancel);
}

function onPointerMove(event) {
    if (!drag) return;
    const travelled = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    if (!drag.moved && travelled < 3) return;
    drag.moved = true;
    const { zoom, rect0, v0 } = drag;
    const tolerance = event.altKey ? 0 : SNAP_SCREEN_PX / zoom;
    const guides = [];
    let v;
    let rect;

    if (drag.mode === 'move') {
        let ddx = (event.clientX - drag.startX) / zoom;
        let ddy = (event.clientY - drag.startY) / zoom;
        if (tolerance) {
            const sx = nearest([rect0.x + ddx, rect0.x + ddx + rect0.w / 2, rect0.x + ddx + rect0.w], drag.targets.xs, tolerance);
            const sy = nearest([rect0.y + ddy, rect0.y + ddy + rect0.h / 2, rect0.y + ddy + rect0.h], drag.targets.ys, tolerance);
            if (sx) { ddx += sx.gap; guides.push({ axis: 'x', at: sx.at }); }
            if (sy) { ddy += sy.gap; guides.push({ axis: 'y', at: sy.at }); }
        }
        v = { dx: v0.dx + ddx, dy: v0.dy + ddy, s: v0.s };
        rect = { ...rect0, x: rect0.x + ddx, y: rect0.y + ddy };
    } else {
        // The corner you hold follows the pointer along the diagonal; the opposite corner stays put.
        const p = drag.pageEl.getBoundingClientRect();
        const px = (event.clientX - p.left) / zoom;
        const py = (event.clientY - p.top) / zoom;
        const [ax, ay] = drag.anchor;
        const held = { nw: [rect0.x, rect0.y], ne: [rect0.x + rect0.w, rect0.y], se: [rect0.x + rect0.w, rect0.y + rect0.h], sw: [rect0.x, rect0.y + rect0.h] }[drag.corner];
        const start = Math.hypot(held[0] - ax, held[1] - ay) || 1;
        let ratio = Math.hypot(px - ax, py - ay) / start;
        ratio = clamp(v0.s * ratio, MIN_SCALE, MAX_SCALE) / v0.s;
        v = { dx: v0.dx + (rect0.x - ax) * (ratio - 1), dy: v0.dy + (rect0.y - ay) * (ratio - 1), s: v0.s * ratio };
        rect = { x: ax + (rect0.x - ax) * ratio, y: ay + (rect0.y - ay) * ratio, w: rect0.w * ratio, h: rect0.h * ratio };
    }
    drag.v = v;
    drag.target.style.transformOrigin = '0 0';
    drag.target.style.transform = transformOf({ dx: round1(v.dx), dy: round1(v.dy), s: round2(v.s) });
    drawBlockFrame(guides, rect);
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
    pushUndo(finished.before);
    write(finished.section, finished.key, finished.v);
    change({ structural: true });
}

function onPointerCancel() {
    const finished = finishDrag();
    if (finished?.moved) api.rerender();
}

/* ---------- Undo, redo, reset, keyboard ---------- */

function restore(json) {
    const data = JSON.parse(json);
    if (Object.keys(data).length) store.data.arrange = data; else delete store.data.arrange;
    change({ structural: true });
}

export function undo() {
    const step = undoStack.pop();
    if (step === undefined) { toast('Nothing to undo.'); return; }
    redoStack.push(snapshot());
    restore(step);
    syncButtons();
}

export function redo() {
    const step = redoStack.pop();
    if (step === undefined) { toast('Nothing to redo.'); return; }
    undoStack.push(snapshot());
    restore(step);
    syncButtons();
}

/** Puts one block (or, with no key, every block) back where the TOLE design has it. */
export function resetBlocks(section = null, key = null) {
    if (!Object.keys(arrangeData()).length) return false;
    pushUndo();
    if (section && key) {
        write(section, key, { dx: 0, dy: 0, s: 1 });
    } else {
        delete store.data.arrange;
    }
    change({ structural: true });
    return true;
}

function nudge(dx, dy) {
    if (!selection) return;
    const v = valueOf(selection.section, selection.key);
    const now = Date.now();
    if (now >= group.until) pushUndo();
    group = { until: now + 700 };
    write(selection.section, selection.key, { ...v, dx: v.dx + dx, dy: v.dy + dy });
    change();
}

function onKeyDown(event) {
    if (!active || drag) return;
    if (event.target.closest?.('input, textarea, select, button, [contenteditable="true"], dialog[open]')) return;
    const key = event.key.toLowerCase();
    const mod = event.ctrlKey || event.metaKey;
    if (mod && key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
    if (mod && key === 'y') { event.preventDefault(); redo(); return; }
    if (!selection) return;
    if (key === 'escape') { selection = null; drawBlockFrame(); return; }
    if (key === 'delete' || key === 'backspace') { event.preventDefault(); resetBlocks(selection.section, selection.key); return; }
    const step = event.shiftKey ? 10 : 1;
    const move = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[key];
    if (move) { event.preventDefault(); nudge(move[0], move[1]); }
}

/* ---------- Mode and buttons ---------- */

function syncButtons() {
    const on = $('#btnArrange');
    if (!on) return;
    on.setAttribute('aria-pressed', String(active));
    on.classList.toggle('btn-primary', active);
    on.classList.toggle('btn-secondary', !active);
    $('#arrangeExtra').hidden = !active;
    $('#arrangeHint').hidden = !active;
    $('#btnArrUndo').disabled = undoStack.length === 0;
    $('#btnArrRedo').disabled = redoStack.length === 0;
}

export function setArranging(value) {
    active = Boolean(value) && api.isAvailable();
    selection = null;
    document.body.classList.toggle('is-arranging', active);
    syncButtons();
    api.rerender();
}

/** Show the Arrange controls only for built-in pages (exact copies have their own). */
export function refreshArrangeTools() {
    if (!api) return;
    const available = api.isAvailable();
    $('#arrangeTools').hidden = !available;
    if (!available && active) {
        active = false;
        document.body.classList.remove('is-arranging');
    }
    syncButtons();
}

/**
 * api = { preview, isAvailable() → true for built-in pages, rerender() }
 */
export function initToleArrange(options) {
    api = options;
    api.preview.addEventListener('pointerdown', onPointerDown);
    api.preview.addEventListener('dragstart', (event) => { if (active) event.preventDefault(); });
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', () => drawBlockFrame());

    $('#btnArrange').addEventListener('click', () => {
        setArranging(!active);
        if (active) toast('Drag a block to move it, drag a corner to resize it. It applies to every page of that section.', { duration: 5000 });
    });
    $('#btnArrUndo').addEventListener('click', undo);
    $('#btnArrRedo').addEventListener('click', redo);
    $('#btnArrReset').addEventListener('click', async () => {
        if (!Object.keys(arrangeData()).length) { toast('Everything is already in its original place.'); return; }
        const sure = await confirmDialog({
            title: 'Put every block back?',
            message: 'All moved and resized blocks go back to the TOLE positions. Your content is not changed.',
            confirmLabel: 'Put back', danger: true,
        });
        if (sure) resetBlocks();
    });
    refreshArrangeTools();
}
