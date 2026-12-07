<?php

declare(strict_types=1);

/*
 * The Admin's own look for the sign-in page and the app: logo, two colours,
 * a name beside the logo and a tagline. Stored in agency_settings.
 *
 * While brand_customized = 0 the original JT Digital Marketing Services look
 * is used, so an existing install does not change until the Admin edits it.
 * Report pages are never touched: they take their colours from the report design.
 */

const BRAND_DEFAULT_PRIMARY = '#3500ff';
const BRAND_DEFAULT_ACCENT = '#cdfe64';
const BRAND_DEFAULT_NAME = "DIGITAL\nMARKETING\nSERVICES";
const BRAND_DEFAULT_TAGLINE = 'Monthly client completion reports for JT Digital Marketing Services.';
const BRAND_MAX_LOGO_BYTES = 2 * 1024 * 1024;

/* ---------- Colour maths ---------- */

function brand_valid_hex(mixed $value): bool
{
    return is_string($value) && preg_match('/^#[0-9a-f]{6}$/i', $value) === 1;
}

/** @return array{0:int,1:int,2:int} */
function brand_rgb(string $hex): array
{
    return [hexdec(substr($hex, 1, 2)), hexdec(substr($hex, 3, 2)), hexdec(substr($hex, 5, 2))];
}

function brand_hex(int $r, int $g, int $b): string
{
    return sprintf('#%02x%02x%02x', max(0, min(255, $r)), max(0, min(255, $g)), max(0, min(255, $b)));
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
function brand_luminance(string $hex): float
{
    $channels = array_map(static function (int $value): float {
        $c = $value / 255;
        return $c <= 0.03928 ? $c / 12.92 : (($c + 0.055) / 1.055) ** 2.4;
    }, brand_rgb($hex));
    return 0.2126 * $channels[0] + 0.7152 * $channels[1] + 0.0722 * $channels[2];
}

/** WCAG contrast ratio between two colours, 1 to 21. */
function brand_contrast(string $a, string $b): float
{
    $la = brand_luminance($a);
    $lb = brand_luminance($b);
    return (max($la, $lb) + 0.05) / (min($la, $lb) + 0.05);
}

/** Mixes a colour toward white (amount 0..1) for tints. */
function brand_tint(string $hex, float $amount): string
{
    [$r, $g, $b] = brand_rgb($hex);
    return brand_hex((int) round($r + (255 - $r) * $amount), (int) round($g + (255 - $g) * $amount), (int) round($b + (255 - $b) * $amount));
}

/** Mixes a colour toward black (amount 0..1) for hover shades. */
function brand_shade(string $hex, float $amount): string
{
    [$r, $g, $b] = brand_rgb($hex);
    return brand_hex((int) round($r * (1 - $amount)), (int) round($g * (1 - $amount)), (int) round($b * (1 - $amount)));
}

/**
 * Returns a message the Admin can act on, or null when both colours are fine.
 * The main colour carries white text and is used for links on white, so it needs
 * 4.5:1 against white. The accent sits on the main colour, so it needs 3:1 against it.
 */
function brand_colour_problem(string $primary, string $accent): ?string
{
    if (!brand_valid_hex($primary) || !brand_valid_hex($accent)) {
        return 'Choose both colours with the colour picker.';
    }
    if (brand_contrast($primary, '#ffffff') < 4.5) {
        return 'The main colour is too light: white text on it would be hard to read. Choose a darker colour.';
    }
    if (brand_contrast($accent, $primary) < 3.0) {
        return 'The accent colour is too close to the main colour. Choose one that stands out more against it.';
    }
    return null;
}

/* ---------- Reading the brand ---------- */

/**
 * The brand in use right now. Never throws: the setup page calls this before
 * the database may exist, and then the original look is used.
 *
 * @return array{customized:bool, primary:string, accent:string, name:string, tagline:string, logo:?string, version:string}
 */
function brand(bool $refresh = false): array
{
    static $cache = null;
    if ($cache !== null && !$refresh) {
        return $cache;
    }

    $brand = [
        'customized' => false, 'primary' => BRAND_DEFAULT_PRIMARY, 'accent' => BRAND_DEFAULT_ACCENT,
        'name' => BRAND_DEFAULT_NAME, 'tagline' => BRAND_DEFAULT_TAGLINE, 'logo' => null, 'version' => '0',
    ];
    try {
        $row = agency_settings();
        if ((int) ($row['brand_customized'] ?? 0) === 1) {
            $brand['customized'] = true;
            if (brand_valid_hex($row['brand_primary'] ?? null) && brand_valid_hex($row['brand_accent'] ?? null)
                && brand_colour_problem((string) $row['brand_primary'], (string) $row['brand_accent']) === null) {
                $brand['primary'] = strtolower((string) $row['brand_primary']);
                $brand['accent'] = strtolower((string) $row['brand_accent']);
            }
            // A saved name or tagline is used as written, even when empty.
            $brand['name'] = (string) ($row['brand_name'] ?? '');
            $brand['tagline'] = (string) ($row['brand_tagline'] ?? '');
            $file = (string) ($row['brand_logo_file'] ?? '');
            if ($file !== '' && is_file(agency_upload_dir() . '/' . basename($file))) {
                $brand['logo'] = basename($file);
                $brand['version'] = (string) (filemtime(agency_upload_dir() . '/' . basename($file)) ?: 1);
            }
        }
    } catch (Throwable $error) {
        // No database yet (first-time setup) or migration 003 not run: keep the original look.
    }

    return $cache = $brand;
}

/** CSS that recolours the app chrome. Empty while the original look is in use. */
function brand_style_tag(): string
{
    $brand = brand();
    if (!$brand['customized']) {
        return '';
    }
    $css = sprintf(
        ':root{--jt-blue:%s;--jt-blue-dark:%s;--jt-blue-tint:%s;--jt-lime:%s}',
        $brand['primary'],
        brand_shade($brand['primary'], 0.18),
        brand_tint($brand['primary'], 0.92),
        $brand['accent']
    );
    return '<style id="brand-style">' . $css . '</style>';
}

/** The logo for the sign-in page, top bar and favicon. */
function brand_logo_html(string $class): string
{
    $brand = brand();
    if ($brand['logo'] !== null) {
        return '<span class="brand-logo-chip ' . e($class) . '"><img src="' . e(brand_logo_url()) . '" alt=""></span>';
    }
    return logo_mark_svg($class);
}

function brand_logo_url(): string
{
    $brand = brand();
    return 'api/brand-logo.php?v=' . rawurlencode($brand['version']);
}

/** The link tag for the browser tab icon. */
function brand_favicon_tag(): string
{
    $brand = brand();
    if ($brand['logo'] !== null) {
        $ext = strtolower(pathinfo($brand['logo'], PATHINFO_EXTENSION));
        $type = $ext === 'png' ? 'image/png' : ($ext === 'webp' ? 'image/webp' : 'image/jpeg');
        return '<link rel="icon" href="' . e(brand_logo_url()) . '" type="' . $type . '">';
    }
    return '<link rel="icon" href="assets/img/favicon.svg" type="image/svg+xml">';
}

/* ---------- Saving the brand ---------- */

/**
 * Checks form input. Returns the cleaned values, or throws an InvalidArgumentException
 * with a message the Admin can read.
 *
 * @return array{primary:string, accent:string, name:string, tagline:string}
 */
function brand_clean_input(array $input): array
{
    $primary = strtolower(trim((string) ($input['brand_primary'] ?? '')));
    $accent = strtolower(trim((string) ($input['brand_accent'] ?? '')));
    if ($problem = brand_colour_problem($primary, $accent)) {
        throw new InvalidArgumentException($problem);
    }
    $lines = array_slice(preg_split('/\R/', trim((string) ($input['brand_name'] ?? ''))) ?: [], 0, 3);
    $name = implode("\n", array_map(static fn($line) => clean_line($line, 30), $lines));

    return [
        'primary' => $primary,
        'accent' => $accent,
        'name' => trim($name),
        'tagline' => clean_line($input['brand_tagline'] ?? '', 200),
    ];
}

/** Writes colours, name and tagline. Keeps the logo as it is. */
function brand_save(array $clean, ?int $userId): void
{
    db_run(
        'UPDATE agency_settings SET brand_customized = 1, brand_primary = ?, brand_accent = ?, brand_name = ?, brand_tagline = ?,
                updated_by = COALESCE(?, updated_by), updated_at = ? WHERE id = 1',
        [$clean['primary'], $clean['accent'], $clean['name'], $clean['tagline'], $userId, now()]
    );
    brand(true);
}

/**
 * Stores an uploaded logo (already checked by validate_image_upload) and removes the old file.
 * Marks the brand as customised, keeping the original colours if none were saved yet.
 */
function brand_store_logo(array $image, ?int $userId): string
{
    if ($image['bytes'] > BRAND_MAX_LOGO_BYTES) {
        throw new InvalidArgumentException('Use a logo under 2 MB.');
    }
    ensure_dir(agency_upload_dir());
    $fileName = 'brand-' . random_token(8) . '.' . $image['ext'];
    if (!move_uploaded_file($image['tmp'], agency_upload_dir() . '/' . $fileName)) {
        throw new RuntimeException('Could not save the logo.');
    }
    $old = agency_settings()['brand_logo_file'] ?? null;
    $current = brand();
    db_run(
        'UPDATE agency_settings SET brand_logo_file = ?, brand_customized = 1,
                brand_primary = COALESCE(brand_primary, ?), brand_accent = COALESCE(brand_accent, ?),
                brand_name = COALESCE(brand_name, ?), brand_tagline = COALESCE(brand_tagline, ?),
                updated_by = COALESCE(?, updated_by), updated_at = ? WHERE id = 1',
        [$fileName, $current['primary'], $current['accent'], $current['name'], $current['tagline'], $userId, now()]
    );
    if ($old) {
        @unlink(agency_upload_dir() . '/' . basename((string) $old));
    }
    brand(true);
    return $fileName;
}

function brand_remove_logo(?int $userId): void
{
    $old = agency_settings()['brand_logo_file'] ?? null;
    db_run('UPDATE agency_settings SET brand_logo_file = NULL, updated_by = COALESCE(?, updated_by), updated_at = ? WHERE id = 1', [$userId, now()]);
    if ($old) {
        @unlink(agency_upload_dir() . '/' . basename((string) $old));
    }
    brand(true);
}

/** Back to the original JT look. Deletes the logo file. */
function brand_reset(?int $userId): void
{
    $old = agency_settings()['brand_logo_file'] ?? null;
    db_run(
        'UPDATE agency_settings SET brand_customized = 0, brand_primary = NULL, brand_accent = NULL, brand_name = NULL,
                brand_tagline = NULL, brand_logo_file = NULL, updated_by = COALESCE(?, updated_by), updated_at = ? WHERE id = 1',
        [$userId, now()]
    );
    if ($old) {
        @unlink(agency_upload_dir() . '/' . basename((string) $old));
    }
    brand(true);
}
