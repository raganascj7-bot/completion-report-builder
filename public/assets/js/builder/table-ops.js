/**
 * Pure helpers for the tables people add to exact-copy pages (kind 'table').
 * No page, no DOM: every function takes a table item and returns the fields that changed,
 * so the same code is easy to test and the editor only has to apply the result.
 *
 * A table item holds rows × columns of text (rows[r][c]), column widths as shares of 1
 * (colW, one per column, sum 1) and header (first row is a header row).
 * The server applies the same limits (app/layouts.php, normalize_table_fields).
 */
export const MAX_ROWS = 80;
export const MAX_COLS = 10;
const MIN_SHARE = 0.05;

export const columnCount = (table) => Math.max(1, ...(table.rows ?? []).map((row) => row.length));

const blankRow = (cols) => Array.from({ length: cols }, () => '');
const equalShares = (cols) => Array.from({ length: cols }, () => 1 / cols);

/** Scales shares so they add up to exactly 1 again (never below the minimum). */
export function normalizeShares(shares) {
    const safe = shares.map((value) => Math.max(MIN_SHARE, Number(value) || MIN_SHARE));
    const sum = safe.reduce((total, value) => total + value, 0);
    return safe.map((value) => Math.round((value / sum) * 10000) / 10000);
}

const clampIndex = (value, max) => Math.min(Math.max(0, value), max);

/** Adds an empty row so it ends up at position `at` (0 = first). Returns null at the limit. */
export function addRow(table, at = table.rows.length) {
    if (table.rows.length >= MAX_ROWS) return null;
    const rows = table.rows.map((row) => [...row]);
    rows.splice(clampIndex(at, rows.length), 0, blankRow(columnCount(table)));
    return { rows };
}

/** Removes row `at`. The last remaining row cannot be removed. */
export function deleteRow(table, at) {
    if (table.rows.length <= 1 || at < 0 || at >= table.rows.length) return null;
    const rows = table.rows.filter((_, index) => index !== at).map((row) => [...row]);
    return { rows };
}

/** Adds an empty column at position `at`; the others make room for it. Returns null at the limit. */
export function addColumn(table, at = columnCount(table)) {
    const cols = columnCount(table);
    if (cols >= MAX_COLS) return null;
    const index = clampIndex(at, cols);
    const rows = table.rows.map((row) => {
        const copy = [...row];
        while (copy.length < cols) copy.push('');
        copy.splice(index, 0, '');
        return copy;
    });
    const widths = (table.colW?.length === cols ? [...table.colW] : equalShares(cols)).map((value) => value * cols / (cols + 1));
    widths.splice(index, 0, 1 / (cols + 1));
    return { rows, colW: normalizeShares(widths) };
}

/** Removes column `at`. The last remaining column cannot be removed. */
export function deleteColumn(table, at) {
    const cols = columnCount(table);
    if (cols <= 1 || at < 0 || at >= cols) return null;
    const rows = table.rows.map((row) => row.filter((_, index) => index !== at));
    const widths = (table.colW?.length === cols ? table.colW : equalShares(cols)).filter((_, index) => index !== at);
    return { rows, colW: normalizeShares(widths) };
}

/** Gives column `at` the share (0.05 to 0.9) and scales the others to fill the rest. */
export function setColumnShare(table, at, share) {
    const cols = columnCount(table);
    if (cols < 2 || at < 0 || at >= cols) return null;
    const widths = table.colW?.length === cols ? [...table.colW] : equalShares(cols);
    const wanted = Math.min(0.9, Math.max(MIN_SHARE, share));
    const others = widths.reduce((total, value, index) => (index === at ? total : total + value), 0);
    const next = widths.map((value, index) => (index === at ? wanted : (value / others) * (1 - wanted)));
    return { colW: normalizeShares(next) };
}

/** Sets one cell's text. */
export function setCell(table, r, c, value) {
    if (r < 0 || r >= table.rows.length || c < 0) return null;
    const rows = table.rows.map((row) => [...row]);
    while (rows[r].length <= c) rows[r].push('');
    rows[r][c] = String(value);
    return { rows };
}

/**
 * Splits a table that is too tall: rows from `from` on move to a continuation.
 * The continuation repeats the header row when the table has one.
 * Returns { head, tail } = the field changes for the first part and the rows for the next page,
 * or null when nothing can move (at least one body row always stays).
 */
export function splitRows(table, from) {
    const keep = table.header !== false ? 2 : 1;   // the header plus one body row, or one row
    if (from < keep || from >= table.rows.length) return null;
    const moved = table.rows.slice(from).map((row) => [...row]);
    return { head: { rows: table.rows.slice(0, from).map((row) => [...row]) }, moved };
}

/** Rows of a continuation without its repeated header. */
export function bodyRows(table) {
    return table.header !== false ? table.rows.slice(1) : table.rows;
}

/** A continuation's rows with the source table's header row put in front (when it has one). */
export function withHeader(source, rows) {
    return source.header !== false ? [[...source.rows[0]], ...rows.map((row) => [...row])] : rows.map((row) => [...row]);
}

/** Index of the first body row in a table's rows (1 when it has a header row, else 0). */
export const headerOffset = (table) => (table.header !== false ? 1 : 0);
