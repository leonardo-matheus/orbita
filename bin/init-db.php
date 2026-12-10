<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require dirname(__DIR__) . '/src/library.php';

try {
    $db = catalog();
    $db->exec('CREATE TABLE IF NOT EXISTS orbita_metadata (
        torrent_id VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
        title VARCHAR(160) NOT NULL,
        category VARCHAR(12) CHARACTER SET ascii NOT NULL,
        tags JSON NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
    $db->exec('CREATE TABLE IF NOT EXISTS orbita_login_attempts (
        client CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
        attempts TINYINT UNSIGNED NOT NULL,
        expires_at BIGINT UNSIGNED NOT NULL,
        INDEX (expires_at)
    ) ENGINE=InnoDB');
    echo "Tabelas do Órbita prontas.\n";
} catch (Throwable $error) {
    fwrite(STDERR, "Falha ao inicializar o MariaDB. Verifique a conexão e a permissão CREATE.\n");
    exit(1);
}
