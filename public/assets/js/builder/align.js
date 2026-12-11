/**
 * Pure helpers for placing items on a page: align, distribute, keep a ratio.
 * A box is { x, y, w, h } in page pixels. Every function returns only what changes,
 * as { id: { x } } or { id: { y } }, so the editor just applies it.
 */
const round1 = (value) => Math.round(value * 10) / 10;

export const ALIGN_MODES = ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'];

/** The box that surrounds all the given boxes. */
export function boundsOf(boxes) {
    const list = Object.values(boxes);
    if (!list.length) return null;
    const left = Math.min(...list.map((b) => b.x));
    const top = Math.min(...list.map((b) => b.y));
    const right = Math.max(...list.map((b) => b.x + b.w));
    const bottom = Math.max(...list.map((b) => b.y + b.h));
    return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Moves every box to one edge or centre of `area` (the page, or the box around the selection). */
export function alignBoxes(boxes, mode, area) {
    const out = {};
    Object.entries(boxes).forEach(([id, b]) => {
        if (mode === 'left') out[id] = { x: round1(area.x) };
        else if (mode === 'hcenter') out[id] = { x: round1(area.x + (area.w - b.w) / 2) };
        else if (mode === 'right') out[id] = { x: round1(area.x + area.w - b.w) };
        else if (mode === 'top') out[id] = { y: round1(area.y) };
        else if (mode === 'vcenter') out[id] = { y: round1(area.y + (area.h - b.h) / 2) };
        else if (mode === 'bottom') out[id] = { y: round1(area.y + area.h - b.h) };
    });
    return out;
}

/** Spreads three or more boxes so the gaps between them are equal; the two outer boxes stay. */
export function distributeBoxes(boxes, axis) {
    const entries = Object.entries(boxes);
    if (entries.length < 3) return {};
    const pos = axis === 'x' ? 'x' : 'y';
    const size = axis === 'x' ? 'w' : 'h';
    entries.sort((a, b) => a[1][pos] - b[1][pos]);
    const first = entries[0][1];
    const last = entries.at(-1)[1];
    const span = last[pos] + last[size] - first[pos];
    const used = entries.reduce((total, [, b]) => total + b[size], 0);
    const gap = (span - used) / (entries.length - 1);
    const out = {};
    let cursor = first[pos] + first[size] + gap;
    entries.slice(1, -1).forEach(([id, b]) => {
        out[id] = { [pos]: round1(cursor) };
        cursor += b[size] + gap;
    });
    return out;
}

/** Sets one side of a box and, when the ratio is locked, the other side to match. */
export function resizeKeepingRatio(box, key, value, locked) {
    const next = { ...box, [key]: value };
    if (locked && box.w > 0 && box.h > 0) {
        if (key === 'w') next.h = round1(value * box.h / box.w);
        if (key === 'h') next.w = round1(value * box.w / box.h);
    }
    return next;
}
