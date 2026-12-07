import { $, $$, esc, formData } from '../lib/dom.js';
import { apiPost, apiUpload } from '../lib/api.js';
import { toast, setBusy, showFormError, confirmDialog } from '../lib/ui.js';
import { prepareImage } from '../builder/image-prep.js';

const form = $('#settingsForm');

form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('[type="submit"]', form);
    setBusy(button, true);
    showFormError(form, null);
    try {
        await apiPost('api/settings.php', formData(form));
        toast('Settings saved. New reports will use them.');
    } catch (error) {
        showFormError(form, error.message);
    } finally {
        setBusy(button, false);
    }
});

$$('[data-photo-input]').forEach((input) => input.addEventListener('change', async () => {
    const kind = input.dataset.photoInput;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
        const prepared = await prepareImage(file);
        const upload = new FormData();
        upload.append('kind', kind);
        upload.append('image', prepared, prepared.name);
        toast('Uploading…');
        const result = await apiUpload('api/settings.php', upload);
        const img = $(`[data-photo-preview="${kind}"]`);
        img.src = result.url;
        img.hidden = false;
        $(`[data-photo-empty="${kind}"]`).hidden = true;
        toast('Photo saved. New reports will use it.');
    } catch (error) {
        toast(error.message, { error: true });
    }
}));

$('#btnMailTest')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    setBusy(button, true);
    try {
        const result = await apiPost('api/mail-test.php', {});
        toast(`Test email sent to ${result.sentTo}. Check the inbox (and Spam).`, { duration: 6000 });
    } catch (error) {
        toast(error.message, { error: true, duration: 9000 });
    } finally {
        setBusy(button, false);
    }
});

/* ---------- Branding ---------- */

const brandForm = $('#brandForm');
const logoImg = $('#brandLogoImg');
let logoUrl = logoImg && !logoImg.hidden ? logoImg.getAttribute('src') : null;

function drawBrandPreview() {
    const data = formData(brandForm);
    $('#bpHero').style.background = data.brand_primary;
    $('#bpArc').style.borderColor = data.brand_accent;
    $('#bpLime').style.color = data.brand_accent;
    $('#bpBtn').style.background = data.brand_primary;
    $('#bpName').innerHTML = esc(data.brand_name).replace(/\n/g, '<br>');
    $('#bpTag').textContent = data.brand_tagline;
    $('#bpChip').innerHTML = logoUrl ? `<img alt="" src="${esc(logoUrl)}">` : '';
    $('#bpChip').hidden = !logoUrl;
    $$('[data-hex-for]').forEach((code) => { code.textContent = data[code.dataset.hexFor]; });
}

function applyBrand(brand) {
    logoUrl = brand.logoUrl;
    logoImg.hidden = !brand.logoUrl;
    if (brand.logoUrl) logoImg.src = brand.logoUrl;
    $('#brandLogoEmpty').hidden = Boolean(brand.logoUrl);
    $('#brandLogoRemove').hidden = !brand.logoUrl;
    brandForm.elements.brand_primary.value = brand.primary;
    brandForm.elements.brand_accent.value = brand.accent;
    brandForm.elements.brand_name.value = brand.name;
    brandForm.elements.brand_tagline.value = brand.tagline;
    drawBrandPreview();
    // Recolour this page too, so the Admin sees the result straight away.
    const root = document.documentElement.style;
    root.setProperty('--jt-blue', brand.primary);
    root.setProperty('--jt-blue-dark', mixHex(brand.primary, '#000000', 0.18));
    root.setProperty('--jt-blue-tint', mixHex(brand.primary, '#ffffff', 0.92));
    root.setProperty('--jt-lime', brand.accent);
}

/** Mixes a colour toward another by amount 0..1. Same maths as brand_shade / brand_tint in app/branding.php. */
function mixHex(hex, toward, amount) {
    const channel = (value, index) => parseInt(value.slice(1 + index * 2, 3 + index * 2), 16);
    return `#${[0, 1, 2].map((i) => Math.round(channel(hex, i) + (channel(toward, i) - channel(hex, i)) * amount)
        .toString(16).padStart(2, '0')).join('')}`;
}

brandForm.addEventListener('input', drawBrandPreview);
drawBrandPreview();

brandForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('[type="submit"]', brandForm);
    setBusy(button, true);
    showFormError(brandForm, null);
    try {
        applyBrand(await apiPost('api/branding.php', { action: 'save', ...formData(brandForm) }));
        toast('Branding saved. Reload to see it in the top bar and sign-in page.', { duration: 5000 });
    } catch (error) {
        showFormError(brandForm, error.message);
    } finally {
        setBusy(button, false);
    }
});

$('#brandLogoInput').addEventListener('change', async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
        const prepared = await prepareImage(file);
        const upload = new FormData();
        upload.append('logo', prepared, prepared.name);
        toast('Uploading…');
        applyBrand(await apiUpload('api/branding.php', upload));
        toast('Logo saved.');
    } catch (error) {
        toast(error.message, { error: true });
    }
});

$('#brandLogoRemove').addEventListener('click', async () => {
    try {
        applyBrand(await apiPost('api/branding.php', { action: 'remove_logo' }));
        toast('Logo removed.');
    } catch (error) {
        toast(error.message, { error: true });
    }
});

$('#brandReset').addEventListener('click', async () => {
    const ok = await confirmDialog({
        title: 'Back to the original look?',
        message: 'This removes your logo and colours and brings back the JT Digital Marketing Services sign-in page.',
        confirmLabel: 'Reset branding',
    });
    if (!ok) return;
    try {
        applyBrand(await apiPost('api/branding.php', { action: 'reset' }));
        toast('Original look restored.');
    } catch (error) {
        toast(error.message, { error: true });
    }
});
