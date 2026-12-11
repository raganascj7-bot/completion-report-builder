// Phone menu: the "Menu" button opens and closes the main navigation.
const toggle = document.getElementById('navToggle');
const nav = document.getElementById('mainNav');

if (toggle && nav) {
    const setOpen = (open) => {
        document.querySelector('.topbar')?.classList.toggle('nav-open', open);
        toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setOpen(false); });
    nav.addEventListener('click', (event) => { if (event.target.closest('a')) setOpen(false); });
}
