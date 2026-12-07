<?php

declare(strict_types=1);

/*
 * The Admin's logo for the sign-in page and the browser tab. It is public on
 * purpose (nobody is signed in on the sign-in page), so it serves only that one
 * file, chosen by the database and never by the request.
 */

const IS_API = true;
require __DIR__ . '/../../app/bootstrap.php';

require_method('GET');
session_write_close();

$file = brand()['logo'];
$path = $file ? agency_upload_dir() . '/' . basename($file) : null;
if (!$path || !is_file($path)) {
    http_response_code(404);
    exit;
}

$mime = (new finfo(FILEINFO_MIME_TYPE))->file($path) ?: '';
if (!isset(IMAGE_TYPES[$mime])) {
    http_response_code(404);
    exit;
}

$etag = '"' . md5($path . filemtime($path) . filesize($path)) . '"';
header('Cache-Control: public, max-age=3600');
header('ETag: ' . $etag);
if (trim((string) ($_SERVER['HTTP_IF_NONE_MATCH'] ?? '')) === $etag) {
    http_response_code(304);
    exit;
}

header('Content-Type: ' . $mime);
header('Content-Length: ' . filesize($path));
header('Content-Disposition: inline');
readfile($path);
