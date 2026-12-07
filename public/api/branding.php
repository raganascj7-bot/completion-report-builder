<?php

declare(strict_types=1);

/*
 * Admin only. Saves the sign-in and app branding.
 *   multipart (field "logo")                      → upload a logo
 *   JSON { action: "save", brand_primary, … }     → colours, name, tagline
 *   JSON { action: "remove_logo" }                → delete the logo
 *   JSON { action: "reset" }                      → back to the original look
 */

const IS_API = true;
require __DIR__ . '/../../app/bootstrap.php';

require_method('POST');
$admin = require_admin();
verify_csrf();

/** What the settings page needs to redraw itself. */
function brand_payload(): array
{
    $brand = brand(true);
    return [
        'customized' => $brand['customized'],
        'primary' => $brand['primary'],
        'accent' => $brand['accent'],
        'name' => $brand['name'],
        'tagline' => $brand['tagline'],
        'logoUrl' => $brand['logo'] !== null ? brand_logo_url() : null,
    ];
}

try {
    if (!empty($_FILES)) {
        $image = validate_image_upload($_FILES['logo'] ?? null);
        brand_store_logo($image, (int) $admin['id']);
        json_ok(brand_payload());
    }

    $body = read_json_body();
    switch ($body['action'] ?? '') {
        case 'save':
            brand_save(brand_clean_input($body), (int) $admin['id']);
            break;
        case 'remove_logo':
            brand_remove_logo((int) $admin['id']);
            break;
        case 'reset':
            brand_reset((int) $admin['id']);
            break;
        default:
            json_error('Unknown action.', 400);
    }
    json_ok(brand_payload());
} catch (InvalidArgumentException $error) {
    json_error($error->getMessage(), 422);
} catch (PDOException $error) {
    log_error('Branding could not be saved: ' . $error->getMessage());
    json_error('Branding could not be saved. If you updated the app, import database/migrations/003-branding.sql first.', 500);
}
