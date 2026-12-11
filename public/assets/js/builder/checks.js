/**
 * Things worth a look before the PDF is made. Each message is plain language.
 * Nothing here blocks the export: the person can always generate anyway.
 */
const PLACEHOLDER = 'Type your text';

export function reportChecks(data, { pageHeight = 1123, status = 'draft' } = {}) {
    const notes = [];
    const pages = data?.layout?.pages ?? [];
    pages.forEach((page, index) => {
        const where = `Page ${index + 1}`;
        const extras = page.extras ?? [];
        const sample = extras.filter((item) => item.kind === 'text' && (item.text ?? '').trim() === PLACEHOLDER).length;
        if (sample) notes.push(`${where}: ${sample === 1 ? 'a text box still says' : `${sample} text boxes still say`} "${PLACEHOLDER}".`);
        const outside = extras.filter((item) => item.x + item.w < 20 || item.x > 774 || item.y + item.h < 20 || item.y > pageHeight - 20).length;
        if (outside) notes.push(`${where}: ${outside === 1 ? 'an added item is' : `${outside} added items are`} outside the page, so ${outside === 1 ? 'it' : 'they'} will not print.`);
        extras.filter((item) => item.kind === 'table' && !item.cont).forEach((table) => {
            const body = table.header === false ? table.rows : table.rows.slice(1);
            if (!body.some((row) => row.some((cell) => String(cell).trim() !== ''))) notes.push(`${where}: a table has no data yet, only its header.`);
        });
    });
    if (status !== 'final') notes.push('The status is still Draft. Set it to Final when the report is done.');
    return notes;
}
