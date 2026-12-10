<?php
declare(strict_types=1);

const CATEGORIES = ['movie', 'series', 'game', 'other'];

function loadServerConfig(string $path): void
{
    if (!is_file($path) || !is_readable($path)) {
        return;
    }
    $config = json_decode((string) file_get_contents($path), true);
    foreach (['APP_DB_DSN', 'APP_DB_USER', 'APP_DB_PASSWORD', 'APP_DB_SSL_CA', 'APP_USERNAME',
        'APP_PASSWORD_HASH', 'APP_SECURE_COOKIE', 'REAL_DEBRID_TOKEN'] as $key) {
        if (getenv($key) === false && is_string($config[$key] ?? null)) {
            putenv($key . '=' . $config[$key]);
        }
    }
}

function validMagnet(string $magnet): bool
{
    if (strlen($magnet) > 16384 || preg_match('/[\x00-\x20\x7f]/', $magnet) || !preg_match('/^magnet:\?/i', $magnet)) {
        return false;
    }
    foreach (explode('&', substr($magnet, 8)) as $parameter) {
        [$name, $value] = array_pad(explode('=', $parameter, 2), 2, '');
        if (rawurldecode($name) === 'xt'
            && preg_match('/^urn:(?:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})|btmh:1220[a-f0-9]{64})$/iD', rawurldecode($value))) {
            return true;
        }
    }
    return false;
}

function classify(string $name): string
{
    if (preg_match('/\b(?:s\d{1,2}(?:[ ._-]*e\d{1,3})?|\d{1,2}x\d{2,3}|season|temporada|complete[ ._-]+series)\b/i', $name)) {
        return 'series';
    }
    if (preg_match('/\b(?:pc[ ._-]*game|fitgirl|dodi|gog|steam[ ._-]*rip|xbox|ps[345]|nintendo[ ._-]*switch|codex|reloaded)\b|\.(?:nsp|xci|xex)$/i', $name)) {
        return 'game';
    }
    if (preg_match('/\b(?:2160p|1080p|720p|bluray|blu[ ._-]*ray|bdrip|remux|web[ ._-]*(?:dl|rip)|hdtv)\b|\.(?:mkv|mp4|avi|mov|m4v|webm)$/i', $name)) {
        return 'movie';
    }
    return 'other';
}

function catalog(): PDO
{
    $dsn = (string) getenv('APP_DB_DSN');
    if (!str_starts_with($dsn, 'mysql:')) {
        throw new RuntimeException('MariaDB DSN is missing');
    }
    $options = [PDO::ATTR_EMULATE_PREPARES => false];
    if ($ca = getenv('APP_DB_SSL_CA')) {
        $options[PDO::MYSQL_ATTR_SSL_CA] = $ca;
        $options[PDO::MYSQL_ATTR_SSL_VERIFY_SERVER_CERT] = true;
    }
    return new PDO($dsn, (string) getenv('APP_DB_USER'), (string) getenv('APP_DB_PASSWORD'), $options);
}

function registerLoginAttempt(PDO $db, string $client, int $now): bool
{
    $db->beginTransaction();
    $db->prepare('INSERT INTO orbita_login_attempts (client, attempts, expires_at) VALUES (?, 1, ?)
        ON DUPLICATE KEY UPDATE attempts = IF(expires_at <= ?, 1, LEAST(attempts + 1, 9)),
        expires_at = IF(expires_at <= ?, VALUES(expires_at), expires_at)')
        ->execute([$client, $now + 600, $now, $now]);
    $statement = $db->prepare('SELECT attempts FROM orbita_login_attempts WHERE client = ?');
    $statement->execute([$client]);
    $allowed = (int) $statement->fetchColumn() <= 8;
    $statement->closeCursor();
    $db->commit();
    return $allowed;
}

function libraryItem(array $item, array $metadata = []): array
{
    $filename = (string) ($item['filename'] ?? '');
    $category = classify((string) ($item['original_filename'] ?? $filename));
    $manual = $metadata['category'] ?? '';
    return [
        'id' => (string) ($item['id'] ?? ''),
        'filename' => $filename,
        'title' => ($metadata['title'] ?? '') ?: $filename,
        'customTitle' => $metadata['title'] ?? '',
        'category' => $manual ?: $category,
        'autoCategory' => $category,
        'manualCategory' => $manual,
        'tags' => json_decode($metadata['tags'] ?? '[]', true),
        'bytes' => (int) ($item['bytes'] ?? 0),
        'progress' => max(0, min(100, (float) ($item['progress'] ?? 0))),
        'status' => (string) ($item['status'] ?? ''),
        'added' => (string) ($item['added'] ?? ''),
        'speed' => (int) ($item['speed'] ?? 0),
    ];
}
