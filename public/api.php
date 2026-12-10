<?php
declare(strict_types=1);

require dirname(__DIR__) . '/src/library.php';
require dirname(__DIR__) . '/src/real-debrid.php';

ini_set('display_errors', '0');
loadServerConfig(dirname(__DIR__) . '/.orbita/config.json');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
ini_set('session.use_strict_mode', '1');
session_name(PHP_SAPI === 'cli-server' ? 'orbita_session_' . $_SERVER['SERVER_PORT'] : 'orbita_session');
session_set_cookie_params([
    'secure' => (!empty($_SERVER['HTTPS']) && strtolower($_SERVER['HTTPS']) !== 'off') || getenv('APP_SECURE_COOKIE') === '1',
    'httponly' => true,
    'samesite' => 'Strict',
    'path' => rtrim(dirname($_SERVER['SCRIPT_NAME']), '/\\') . '/',
]);
session_start();

function respond(array $data, int $status = 200): void
{
    http_response_code($status);
    echo json_encode($data, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
    exit;
}

function fail(string $message, int $status = 400): void
{
    respond(['error' => $message], $status);
}

function jsonBody(): array
{
    $body = json_decode((string) file_get_contents('php://input', false, null, 0, 32769), true);
    if (!is_array($body)) {
        fail('Dados inválidos.');
    }
    return $body;
}

function field(array $body, string $key): string
{
    return is_string($body[$key] ?? null) ? trim($body[$key]) : '';
}

function torrentId(): string
{
    $id = field($_GET, 'id');
    if (!preg_match('/^[a-zA-Z0-9_-]{1,80}$/D', $id)) {
        fail('Identificador inválido.');
    }
    return $id;
}

function downloadLink(array $result): ?array
{
    $url = $result['download'] ?? '';
    if (!is_string($url) || !filter_var($url, FILTER_VALIDATE_URL) || parse_url($url, PHP_URL_SCHEME) !== 'https') {
        return null;
    }
    return ['url' => $url, 'filename' => $result['filename'] ?? 'Baixar arquivo'];
}

try {
    $method = $_SERVER['REQUEST_METHOD'];
    $action = field($_GET, 'action') ?: 'session';
    $hash = (string) getenv('APP_PASSWORD_HASH');
    $user = getenv('APP_USERNAME') ?: 'admin';
    $configured = password_get_info($hash)['algo'] !== null;
    $authenticated = $configured && ($_SESSION['user'] ?? '') === $user
        && hash_equals(hash('sha256', $hash), $_SESSION['credential'] ?? '')
        && ($_SESSION['expires'] ?? 0) > time();
    $csrf = $_SESSION['csrf'] ??= bin2hex(random_bytes(32));

    if ($method === 'GET' && $action === 'session') {
        respond(['authenticated' => $authenticated, 'configured' => $configured, 'csrf' => $csrf, 'user' => $authenticated ? $user : null]);
    }
    if ($method === 'POST' && !hash_equals($csrf, $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '')) {
        fail('Sessão inválida. Recarregue a página.', 403);
    }
    if ($method === 'POST' && $action === 'login') {
        if (!$configured) {
            fail('Configure o acesso no servidor antes de entrar.', 503);
        }
        $body = jsonBody();
        $password = is_string($body['password'] ?? null) ? $body['password'] : '';
        $db = catalog();
        $client = hash('sha256', $_SERVER['REMOTE_ADDR']);
        $now = time();
        if (!registerLoginAttempt($db, $client, $now)) {
            fail('Muitas tentativas. Aguarde alguns minutos.', 429);
        }
        $validPassword = strlen($password) <= 1024 && password_verify($password, $hash);
        if (!$validPassword || !hash_equals($user, field($body, 'username'))) {
            fail('Usuário ou senha inválidos.', 401);
        }
        $db->prepare('DELETE FROM orbita_login_attempts WHERE client = ? OR expires_at <= ?')->execute([$client, $now]);
        session_regenerate_id(true);
        $_SESSION = ['user' => $user, 'credential' => hash('sha256', $hash), 'expires' => time() + 43200, 'csrf' => bin2hex(random_bytes(32))];
        respond(['authenticated' => true, 'user' => $user, 'csrf' => $_SESSION['csrf']]);
    }
    if (!$authenticated) {
        fail('Entre para acessar a biblioteca.', 401);
    }
    if ($method === 'POST' && $action === 'logout') {
        $_SESSION = [];
        session_regenerate_id(true);
        respond(['authenticated' => false, 'configured' => $configured, 'csrf' => $_SESSION['csrf'] = bin2hex(random_bytes(32))]);
    }
    session_write_close();

    switch ($method . ' ' . $action) {
        case 'GET list':
            $items = [];
            $limit = 500;
            $total = null;
            for ($page = 1; ; $page++) {
                $batch = Debrid\request('GET', "/torrents?page=$page&limit=$limit", total: $total);
                foreach ($batch as $item) {
                    if (is_array($item) && !empty($item['id'])) {
                        $items[$item['id']] = $item;
                    }
                }
                if (count($batch) < $limit || ($total !== null && $page * $limit >= $total)) {
                    break;
                }
                if ($page >= 40) {
                    fail('A biblioteca excede o limite de 20 mil itens do painel.', 422);
                }
            }
            $metadata = catalog()->query('SELECT torrent_id, title, category, tags FROM orbita_metadata')
                ->fetchAll(PDO::FETCH_UNIQUE | PDO::FETCH_ASSOC);
            respond(['items' => array_values(array_map(
                static fn ($item) => libraryItem($item, $metadata[$item['id']] ?? []),
                $items
            ))]);

        case 'POST magnet':
            $magnet = field(jsonBody(), 'magnet');
            if (!validMagnet($magnet)) {
                fail('Cole um link magnet BitTorrent válido.');
            }
            $result = Debrid\request('POST', '/torrents/addMagnet', ['magnet' => $magnet]);
            respond(['id' => $result['id']], 201);

        case 'POST upload':
            $file = $_FILES['torrent'] ?? null;
            if ($file === null) {
                if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 4194304) {
                    fail('O arquivo excede o limite de 4 MiB.', 413);
                }
                fail('Selecione um arquivo .torrent.');
            }
            if (in_array($file['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true) || $file['size'] > 4194304) {
                fail('O arquivo excede o limite de 4 MiB.', 413);
            }
            if ($file['error'] !== UPLOAD_ERR_OK || !is_uploaded_file($file['tmp_name'])
                || strtolower(pathinfo($file['name'], PATHINFO_EXTENSION)) !== 'torrent') {
                fail('Selecione um arquivo .torrent válido.');
            }
            $content = file_get_contents($file['tmp_name'], false, null, 0, 4194305);
            if ($content === false || !str_starts_with($content, 'd') || !str_ends_with($content, 'e')
                || !str_contains($content, '4:infod')) {
                fail('O arquivo não contém metadados BitTorrent válidos.');
            }
            $result = Debrid\request('PUT', '/torrents/addTorrent', $content);
            respond(['id' => $result['id']], 201);

        case 'GET hosters':
            $hosts = Debrid\request('GET', '/hosts');
            $domains = array_values(array_filter(array_keys($hosts), static fn ($domain) =>
                is_string($domain) && str_contains($domain, '.') && filter_var($domain, FILTER_VALIDATE_DOMAIN, FILTER_FLAG_HOSTNAME)));
            sort($domains, SORT_NATURAL | SORT_FLAG_CASE);
            respond(['domains' => $domains]);

        case 'POST unrestrict':
            $body = jsonBody();
            $link = field($body, 'link');
            $parts = strlen($link) <= 16384 && filter_var($link, FILTER_VALIDATE_URL) ? parse_url($link) : [];
            $host = $parts['host'] ?? '';
            if (!in_array(strtolower($parts['scheme'] ?? ''), ['http', 'https'], true)
                || isset($parts['user']) || !str_contains($host, '.')
                || !filter_var($host, FILTER_VALIDATE_DOMAIN, FILTER_FLAG_HOSTNAME) || filter_var($host, FILTER_VALIDATE_IP)) {
                fail('Cole um endereço HTTP ou HTTPS de um serviço de hospedagem.');
            }
            $params = ['link' => $link];
            if (is_string($body['password'] ?? null) && $body['password'] !== '') {
                if (strlen($body['password']) > 1024) {
                    fail('A senha do arquivo excede o tamanho aceito.');
                }
                $params['password'] = $body['password'];
            }
            $result = Debrid\request('POST', '/unrestrict/link', $params);
            $alternatives = is_array($result['alternative'] ?? null) ? $result['alternative'] : [];
            $entries = array_values($result) === $result ? $result : array_merge([$result], array_values($alternatives));
            $downloads = [];
            foreach ($entries as $entry) {
                if (is_array($entry) && ($download = downloadLink($entry)) !== null) {
                    $downloads[$download['url']] = $download;
                }
            }
            if (!$downloads) {
                fail('O Real-Debrid não forneceu um link HTTPS válido.', 502);
            }
            respond(['downloads' => array_values($downloads)]);

        case 'GET details':
            $item = Debrid\request('GET', '/torrents/info/' . torrentId());
            $files = array_map(static fn ($file) => [
                'id' => (int) $file['id'], 'path' => $file['path'],
                'bytes' => (int) $file['bytes'], 'selected' => (bool) $file['selected'],
            ], $item['files'] ?? []);
            respond(['item' => libraryItem($item), 'files' => $files, 'links' => count($item['links'] ?? [])]);

        case 'POST select':
            $id = torrentId();
            $files = jsonBody()['files'] ?? null;
            if ($files !== 'all' && (!is_array($files) || count($files) < 1 || count($files) > 4000
                || array_filter($files, static fn ($value) => !is_int($value) || $value < 0))) {
                fail('Selecione pelo menos um arquivo válido.');
            }
            Debrid\request('POST', '/torrents/selectFiles/' . $id, ['files' => $files === 'all' ? $files : implode(',', array_unique($files))]);
            respond(['ok' => true]);

        case 'POST edit':
            $id = torrentId();
            $body = jsonBody();
            $title = field($body, 'title');
            $category = field($body, 'category');
            $tags = array_values(array_unique(array_filter(array_map('trim', explode(',', field($body, 'tags'))), 'strlen')));
            if (mb_strlen($title) > 160 || !in_array($category, ['', ...CATEGORIES], true) || count($tags) > 10
                || array_filter($tags, static fn ($tag) => mb_strlen($tag) > 35)) {
                fail('Use até 160 caracteres no título e até 10 etiquetas de 35 caracteres cada.');
            }
            $db = catalog();
            if ($title === '' && $category === '' && $tags === []) {
                $db->prepare('DELETE FROM orbita_metadata WHERE torrent_id = ?')->execute([$id]);
            } else {
                $db->prepare('INSERT INTO orbita_metadata (torrent_id, title, category, tags) VALUES (?, ?, ?, ?)
                    ON DUPLICATE KEY UPDATE title = VALUES(title), category = VALUES(category), tags = VALUES(tags)')
                    ->execute([$id, $title, $category, json_encode($tags, JSON_THROW_ON_ERROR)]);
            }
            respond(['ok' => true, 'title' => $title, 'category' => $category, 'tags' => $tags]);

        case 'POST download':
            $item = Debrid\request('GET', '/torrents/info/' . torrentId());
            $index = jsonBody()['index'] ?? null;
            $link = is_int($index) ? ($item['links'][$index] ?? null) : null;
            if (!is_string($link) || ($item['status'] ?? '') !== 'downloaded') {
                fail('O link ainda não está disponível.', 404);
            }
            $download = downloadLink(Debrid\request('POST', '/unrestrict/link', ['link' => $link]));
            if ($download === null) {
                fail('O Real-Debrid não forneceu um link HTTPS válido.', 502);
            }
            respond($download);

        default:
            fail('Operação desconhecida.', 404);
    }
} catch (Debrid\ApiError $error) {
    fail($error->getMessage(), $error->getCode());
} catch (Throwable $error) {
    error_log('Orbita: ' . get_class($error) . ' em ' . basename($error->getFile()) . ':' . $error->getLine());
    fail('Falha interna. Verifique a configuração do painel.', 500);
}
