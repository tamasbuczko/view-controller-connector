<?php
declare(strict_types=1);

/** Demo VccConfig — no secrets. Signaling follows the page host when possible. */
$envSig = getenv('VCC_SIGNALING_URL');
$lanIp = getenv('VCC_LAN_IP');
if (!is_string($lanIp) || $lanIp === '') {
    $lanIp = '192.168.137.1';
}

if (is_string($envSig) && $envSig !== '') {
    $signalingUrl = $envSig;
} else {
    $httpHost = $_SERVER['HTTP_X_FORWARDED_HOST']
        ?? $_SERVER['HTTP_HOST']
        ?? '127.0.0.1:8080';
    // May be a comma-separated list if multiple proxies
    $httpHost = trim(explode(',', $httpHost, 2)[0]);
    $hostOnly = explode(':', $httpHost, 2)[0];
    if ($hostOnly === '' || $hostOnly === 'localhost') {
        $hostOnly = '127.0.0.1';
    }
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https')
        || (isset($_SERVER['SERVER_PORT']) && (string) $_SERVER['SERVER_PORT'] === '8443');
    if ($https) {
        // Same-origin WSS via LAN HTTPS gateway — phone/Safari needs one cert origin.
        $port = $_SERVER['HTTP_X_FORWARDED_PORT'] ?? '8443';
        $signalingUrl = 'wss://' . $hostOnly . ':' . $port;
    } else {
        $signalingUrl = 'ws://' . $hostOnly . ':8787';
    }
}

// Prefer page host for LAN STUN when phone opens https://192.168.137.1:8443
$pageHost = $_SERVER['HTTP_X_FORWARDED_HOST'] ?? $_SERVER['HTTP_HOST'] ?? $lanIp;
$pageHost = trim(explode(',', (string) $pageHost, 2)[0]);
$stunHost = explode(':', $pageHost, 2)[0];
if ($stunHost === '' || $stunHost === 'localhost' || $stunHost === '127.0.0.1') {
    $stunHost = $lanIp;
}
$stunPort = getenv('VCC_STUN_PORT') ?: '3478';

// iceHostFilter: "192.168.137." from LAN IP — drops Wi-Fi + mDNS candidates
$parts = explode('.', $stunHost);
$iceHostFilter = count($parts) === 4
    ? ($parts[0] . '.' . $parts[1] . '.' . $parts[2] . '.')
    : '';

$iceServers = [
    ['urls' => 'stun:' . $stunHost . ':' . $stunPort],
];
if (getenv('VCC_ICE_STUN') === '1') {
    $iceServers[] = ['urls' => 'stun:stun.l.google.com:19302'];
}

return [
    'signaling' => [
        'adapter' => 'websocket',
        'url' => $signalingUrl,
    ],
    'media' => [
        'transport' => 'p2p',
        'iceServers' => $iceServers,
        'iceHostFilter' => $iceHostFilter,
    ],
    'allowedModes' => ['1-1', '1-n', 'n-1', 'n-n'],
    'defaultMode' => 'n-n',
    'disconnectPolicy' => 'observer+view+self-leave',
    'groupTemplates' => [
        ['id' => 'cameras', 'label' => 'Cameras', 'maxMembers' => 4],
        ['id' => 'scoreboard', 'label' => 'Scoreboard', 'maxMembers' => 1],
    ],
    'catalog' => [
        ['name' => 'score.updated', 'type' => 'state', 'delivery' => 'reliable'],
        ['name' => 'match.competitors', 'type' => 'state', 'delivery' => 'reliable'],
        ['name' => 'match.clock', 'type' => 'state', 'delivery' => 'reliable'],
        ['name' => 'bout.state', 'type' => 'state', 'delivery' => 'reliable'],
        ['name' => 'camera.live', 'type' => 'event', 'delivery' => 'reliable'],
    ],
    // Multi-cam tatami: several phones may publish camera at once.
    // media-exclusive would allow only one — use last-write-wins for venue tests.
    'featureConflict' => [
        'camera.live' => 'last-write-wins',
        'score.updated' => 'last-write-wins',
        'match.competitors' => 'last-write-wins',
        'match.clock' => 'last-write-wins',
        'bout.state' => 'last-write-wins',
    ],
];
