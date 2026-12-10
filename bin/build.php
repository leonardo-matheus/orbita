<?php
declare(strict_types=1);

$root = dirname(__DIR__);
$target = $root . '/dist';

function phpBody(string $file): string
{
    $contents = file_get_contents($file);
    if ($contents === false || !preg_match('/^<\?php\s+declare\(strict_types=1\);\s*/', $contents, $header)) {
        throw new RuntimeException('Cabeçalho PHP inesperado em ' . basename($file));
    }
    return substr($contents, strlen($header[0]));
}

if (!is_dir($target . '/images') && !mkdir($target . '/images', 0755, true)) {
    throw new RuntimeException('Não foi possível criar dist/.');
}
$client = phpBody($root . '/src/real-debrid.php');
$namespace = 'namespace Debrid;';
if (!str_starts_with($client, $namespace)) {
    throw new RuntimeException('Namespace inesperado no cliente Real-Debrid.');
}
$api = preg_replace('~^require dirname\(__DIR__\) \. \'/src/[^\']+\';\s*~m', '', phpBody($root . '/public/api.php'), -1, $removed);
if ($removed !== 2 || $api === null) {
    throw new RuntimeException('Importações inesperadas na API.');
}
$bundle = "<?php\ndeclare(strict_types=1);\nnamespace Debrid {\n"
    . substr($client, strlen($namespace)) . "\n}\nnamespace {\n"
    . phpBody($root . '/src/library.php') . "\n" . $api . "\n}\n";
file_put_contents($target . '/api.php', $bundle);

foreach (['app.js', 'styles.css', 'images/capas.webp'] as $file) {
    if (!copy($root . '/public/' . $file, $target . '/' . $file)) {
        throw new RuntimeException('Não foi possível copiar ' . $file);
    }
}
$html = file_get_contents($root . '/public/index.html');
if ($html === false) {
    throw new RuntimeException('Não foi possível ler index.html.');
}
foreach (['styles.css', 'app.js'] as $file) {
    $version = substr(hash_file('sha256', $target . '/' . $file), 0, 12);
    $html = str_replace('"' . $file . '"', '"' . $file . '?v=' . $version . '"', $html);
}
file_put_contents($target . '/index.html', $html);
echo "Build pronto em dist/.\n";
