<?php
declare(strict_types=1);

namespace Debrid;

final class ApiError extends \RuntimeException {}

function request(string $method, string $path, array|string|null $data = null, ?int &$total = null): array
{
    $token = trim((string) getenv('REAL_DEBRID_TOKEN'));
    if ($token === '' || preg_match('/\s/', $token)) {
        throw new ApiError('Configure REAL_DEBRID_TOKEN no servidor.', 503);
    }
    $curl = curl_init('https://api.real-debrid.com/rest/1.0' . $path);
    $headers = ['Authorization: Bearer ' . $token, 'Accept: application/json'];
    if ($data !== null) {
        $headers[] = is_array($data)
            ? 'Content-Type: application/x-www-form-urlencoded'
            : 'Content-Type: application/octet-stream';
        curl_setopt($curl, CURLOPT_POSTFIELDS, is_array($data) ? http_build_query($data) : $data);
    }
    curl_setopt_array($curl, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_HEADERFUNCTION => static function ($curl, string $header) use (&$total): int {
            if (preg_match('/^X-Total-Count:\s*(\d+)/i', $header, $match)) {
                $total = (int) $match[1];
            }
            return strlen($header);
        },
    ]);
    if (PHP_OS_FAMILY === 'Windows' && defined('CURLSSLOPT_NATIVE_CA')) {
        curl_setopt($curl, CURLOPT_SSL_OPTIONS, CURLSSLOPT_NATIVE_CA);
    }
    $body = curl_exec($curl);
    $status = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    curl_close($curl);
    if ($body === false) {
        throw new ApiError('Falha na conexão com o Real-Debrid. Verifique a rede e os certificados do servidor.', 502);
    }
    if ($status < 200 || $status >= 300) {
        throw new ApiError(match ($status) {
            400, 422 => 'O Real-Debrid recusou os dados enviados.',
            401 => 'Token do Real-Debrid inválido ou expirado.',
            403 => 'A conta do Real-Debrid não tem permissão para esta operação.',
            404 => 'O item não foi encontrado no Real-Debrid.',
            429 => 'O Real-Debrid limitou as requisições. Aguarde e tente novamente.',
            default => 'O Real-Debrid está indisponível para esta operação.',
        }, in_array($status, [400, 404, 422, 429], true) ? $status : 502);
    }
    if ($body === '') {
        return [];
    }
    $result = json_decode($body, true);
    if (!is_array($result)) {
        throw new ApiError('O Real-Debrid retornou uma resposta inválida.', 502);
    }
    return $result;
}
