// On phones and small tablets the report editor shows ONE thing at a time:
// the editing panel or the live preview. The Edit / Preview switch picks which.
export function initViewSwitch() {
    const bar = document.getElementById('viewSwitch');
    const shell = document.getElementById('main');
    if (!bar || !shell) return;
    const show = (view) => {
        shell.dataset.view = view;
        for (const button of bar.querySelectorAll('[data-view]')) {
            button.setAttribute('aria-selected', String(button.dataset.view === view));
        }
        if (view === 'preview') window.scrollTo({ top: 0 });
    };
    bar.addEventListener('click', (event) => {
        const button = event.target.closest('[data-view]');
        if (button) show(button.dataset.view);
    });
    // Picking something on a page in the preview jumps back to its editor on small screens.
    document.getElementById('previewPages')?.addEventListener('dblclick', () => {
        if (window.matchMedia('(max-width: 960px)').matches) show('edit');
    });
}
