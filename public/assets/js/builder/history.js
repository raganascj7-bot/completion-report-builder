/**
 * Earlier versions of a report, kept in this browser (not on the server).
 * A copy is stored after a save, at most one every few minutes, and the last 10 are kept.
 * Restoring puts an earlier copy back as the report (the current one is kept as a version first).
 */
import { store } from './store.js';

const MAX_VERSIONS = 10;
const GAP_MS = 5 * 60 * 1000;

const keyOf = () => `crbh:${store.config.userId}:${store.uid}`;

export function listVersions() {
    try {
        const list = JSON.parse(localStorage.getItem(keyOf()) ?? '[]');
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

function write(list) {
    let items = list;
    for (;;) {
        try {
            localStorage.setItem(keyOf(), JSON.stringify(items));
            return true;
        } catch {
            if (items.length <= 1) return false;   // storage is full: drop the oldest and try again
            items = items.slice(0, -1);
        }
    }
}

/** Keeps a copy of the report as it is now. `force` skips the time gap (used before a restore). */
export function recordVersion(label = 'Saved', { force = false } = {}) {
    if (!store.data) return;
    const list = listVersions();
    const json = JSON.stringify(store.data);
    if (list[0] && list[0].json === json) return;
    if (!force && list[0] && Date.now() - list[0].at < GAP_MS) return;
    list.unshift({ at: Date.now(), label, status: store.status, json });
    write(list.slice(0, MAX_VERSIONS));
}

export function versionAt(index) {
    const entry = listVersions()[index];
    if (!entry) return null;
    try {
        return { data: JSON.parse(entry.json), status: entry.status ?? 'draft', at: entry.at };
    } catch {
        return null;
    }
}
