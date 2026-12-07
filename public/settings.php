<?php

declare(strict_types=1);

require __DIR__ . '/../app/bootstrap.php';

require_admin();
$settings = agency_settings();
$brand = brand();
$aiThisMonth = db_one(
    'SELECT COUNT(*) AS requests, COALESCE(SUM(input_tokens), 0) AS input_tokens, COALESCE(SUM(output_tokens), 0) AS output_tokens
     FROM ai_usage WHERE created_at >= ?',
    [date('Y-m-01 00:00:00')]
);

$fields = [
    'Contractor (page 2)' => [
        'contractor_name' => ['Company name', 'text', 150],
        'contractor_address' => ['Address', 'textarea', 300],
        'closing_note' => ['Closing note', 'textarea', 500],
    ],
    'Prepared by (cover and sign-off)' => [
        'prepared_by_name' => ['Name', 'text', 150],
        'prepared_by_company' => ['Company', 'text', 150],
    ],
    'Contact Us page' => [
        'viber_name' => ['Viber name', 'text', 100],
        'viber_number' => ['Viber number', 'text', 50],
        'email' => ['Email', 'email', 150],
        'website' => ['Website', 'text', 150],
        'location' => ['Location', 'textarea', 200],
    ],
];

page_top('Agency settings', 'settings');
?>
<main class="page narrow" id="main">
    <h1>Agency settings</h1>
    <p class="muted">These details are copied into every <em>new</em> report. Existing reports keep what they had, so old PDFs never change.</p>

    <form id="settingsForm" class="stack" novalidate>
        <?php foreach ($fields as $legend => $group): ?>
            <fieldset class="card fieldset">
                <legend><?= e($legend) ?></legend>
                <div class="stack">
                <?php foreach ($group as $name => [$label, $type, $max]): ?>
                    <label><?= e($label) ?>
                        <?php if ($type === 'textarea'): ?>
                            <textarea name="<?= e($name) ?>" rows="2" maxlength="<?= $max ?>"><?= e($settings[$name]) ?></textarea>
                        <?php else: ?>
                            <input type="<?= e($type) ?>" name="<?= e($name) ?>" maxlength="<?= $max ?>" value="<?= e($settings[$name]) ?>">
                        <?php endif; ?>
                    </label>
                <?php endforeach; ?>
                </div>
            </fieldset>
        <?php endforeach; ?>
        <p class="form-error" data-form-error hidden></p>
        <div><button type="submit" class="btn btn-primary">Save settings</button></div>
    </form>

    <section class="card" id="brandCard">
        <h2>Sign-in page and app branding</h2>
        <p class="muted small">Your logo, colours and wording for the sign-in page and the app. Report pages are not affected: they use the report design.</p>
        <div class="brand-grid">
            <div class="stack">
                <div>
                    <strong class="small">Logo</strong>
                    <div class="brand-logo-row">
                        <div class="brand-logo-frame">
                            <img id="brandLogoImg" alt="Your logo" src="<?= $brand['logo'] !== null ? e(brand_logo_url()) : '' ?>"<?= $brand['logo'] !== null ? '' : ' hidden' ?>>
                            <span class="muted small" id="brandLogoEmpty"<?= $brand['logo'] !== null ? ' hidden' : '' ?>>Original</span>
                        </div>
                        <label class="btn btn-secondary btn-sm file-button">Choose logo
                            <input type="file" accept="image/jpeg,image/png,image/webp" id="brandLogoInput">
                        </label>
                        <button type="button" class="btn btn-ghost btn-sm" id="brandLogoRemove"<?= $brand['logo'] !== null ? '' : ' hidden' ?>>Remove logo</button>
                    </div>
                    <p class="muted small">PNG, JPG or WebP, under 2 MB. A transparent PNG works best.</p>
                </div>
                <form id="brandForm" class="stack" novalidate>
                    <div class="brand-colors">
                        <label class="brand-color">Main colour
                            <input type="color" name="brand_primary" value="<?= e($brand['primary']) ?>">
                            <code data-hex-for="brand_primary"><?= e($brand['primary']) ?></code>
                        </label>
                        <label class="brand-color">Accent colour
                            <input type="color" name="brand_accent" value="<?= e($brand['accent']) ?>">
                            <code data-hex-for="brand_accent"><?= e($brand['accent']) ?></code>
                        </label>
                    </div>
                    <label>Name beside the logo <span class="hint">up to 3 lines, leave empty for none</span>
                        <textarea name="brand_name" rows="3" maxlength="100"><?= e($brand['name']) ?></textarea>
                    </label>
                    <label>Tagline under the title
                        <input type="text" name="brand_tagline" maxlength="200" value="<?= e($brand['tagline']) ?>">
                    </label>
                    <p class="form-error" data-form-error hidden></p>
                    <div class="card-row">
                        <button type="submit" class="btn btn-primary">Save branding</button>
                        <button type="button" class="btn btn-ghost" id="brandReset">Back to the original look</button>
                    </div>
                </form>
            </div>
            <div class="brand-preview" aria-label="Preview of the sign-in page">
                <div class="brand-preview-hero" id="bpHero">
                    <div class="bp-logo"><span class="bp-chip" id="bpChip"></span><span id="bpName"></span></div>
                    <div class="bp-title">Completion<br>Report <span id="bpLime">Builder</span></div>
                    <div class="bp-tag" id="bpTag"></div>
                    <div class="bp-arc" id="bpArc"></div>
                </div>
                <div class="brand-preview-foot"><span class="bp-btn" id="bpBtn">Sign in</span><span class="muted">Preview</span></div>
            </div>
        </div>
    </section>

    <section class="card">
        <h2>Default photos</h2>
        <p class="muted small">Copied into each new report. You can still change them per report.</p>
        <div class="photo-settings">
            <?php foreach (['cover' => 'Cover photo', 'office' => 'Office photo (Contact Us page)'] as $kind => $label): ?>
                <?php $hasFile = !empty($settings[$kind . '_image_file']); ?>
                <figure class="photo-setting">
                    <div class="photo-frame">
                        <img data-photo-preview="<?= $kind ?>" alt="<?= e($label) ?>"
                             src="<?= $hasFile ? 'api/image.php?agency=' . $kind . '&amp;v=' . e((string) strtotime((string) $settings['updated_at'])) : '' ?>"<?= $hasFile ? '' : ' hidden' ?>>
                        <span class="muted small" data-photo-empty="<?= $kind ?>"<?= $hasFile ? ' hidden' : '' ?>>No photo yet</span>
                    </div>
                    <figcaption><?= e($label) ?></figcaption>
                    <label class="btn btn-secondary btn-sm file-button">Choose image
                        <input type="file" accept="image/jpeg,image/png,image/webp" data-photo-input="<?= $kind ?>">
                    </label>
                </figure>
            <?php endforeach; ?>
        </div>
    </section>

    <section class="card">
        <h2>Email</h2>
        <?php if (!mail_enabled()): ?>
            <p class="muted">Email is off, so invitations show a link to copy instead. To send emails from a Gmail account, fill in the
                <code>MAIL_</code> settings in <code>.env</code> (README, section 6), then come back and send a test.</p>
        <?php else: ?>
            <p>Emails are sent from <strong><?= e((string) config('MAIL_FROM', config('MAIL_USERNAME', ''))) ?></strong>
                <?= mail_driver() === 'log' ? '(test mode: saved in storage/logs/mail/, not sent)' : 'through ' . e((string) config('MAIL_HOST')) ?>.</p>
            <button type="button" class="btn btn-secondary btn-sm" id="btnMailTest">Send a test email to me</button>
        <?php endif; ?>
    </section>

    <section class="card">
        <h2>AI usage this month</h2>
        <?php if (!ai_enabled()): ?>
            <p class="muted">AI drafting is off. Add OPENAI_API_KEY to the .env file to turn it on.</p>
        <?php else: ?>
            <p><?= (int) $aiThisMonth['requests'] ?> drafts · <?= number_format((int) $aiThisMonth['input_tokens']) ?> input tokens · <?= number_format((int) $aiThisMonth['output_tokens']) ?> output tokens · model <code><?= e(ai_model()) ?></code></p>
            <p class="muted small">Check the exact cost in your OpenAI dashboard, and keep a monthly budget limit there.</p>
        <?php endif; ?>
    </section>

    <section class="card">
        <h2>Backup</h2>
        <p class="muted small">Downloads a .zip with the whole database (as SQL) and every uploaded image. Do this at least once a month and keep the file somewhere safe.</p>
        <a class="btn btn-secondary" href="api/backup.php">Download backup</a>
    </section>
</main>
<?php
page_bottom(['js/pages/settings.js']);
