<?php
declare(strict_types=1);

$host = $_SERVER['HTTP_HOST'] ?? '127.0.0.1:8092';
$hostOnly = explode(':', $host, 2)[0];
$https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || (isset($_SERVER['SERVER_PORT']) && (string) $_SERVER['SERVER_PORT'] === '8443');
$signalingUrl = $https
    ? 'wss://' . $hostOnly . ':8443'
    : (getenv('VCC_SIGNALING_URL') ?: 'ws://127.0.0.1:8787');

$config = [
    'signaling' => ['adapter' => 'websocket', 'url' => $signalingUrl],
    'media' => ['transport' => 'p2p'],
    'allowedModes' => ['1-1', '1-n', 'n-1', 'n-n'],
    'defaultMode' => '1-n',
    'disconnectPolicy' => 'observer+view+self-leave',
    'groupTemplates' => [['id' => 'main', 'maxMembers' => 8]],
    'catalog' => [
        ['name' => 'score.updated', 'type' => 'state', 'delivery' => 'reliable'],
    ],
    'featureConflict' => ['score.updated' => 'last-write-wins'],
];
?><!DOCTYPE html>
<html lang="hu">
<head>
  <meta charset="utf-8" />
  <title>VCC PHP embed példa</title>
</head>
<body>
  <h1>VCC PHP host</h1>
  <p>Signaling: <code><?= htmlspecialchars($signalingUrl, ENT_QUOTES) ?></code></p>
  <div id="app"></div>
  <script>window.__VCC_CONFIG__ = <?= json_encode($config, JSON_UNESCAPED_UNICODE) ?>;</script>
  <script type="module">
    const { createSession } = await import("./assets/core/index.js");
    const session = createSession(window.__VCC_CONFIG__);
    await session.prepare();
    const { sessionCode } = await session.createAndActivate({ mode: "1-n" });
  document.getElementById("app").innerHTML =
    `<p>Observer fut. Session kód: <strong>${sessionCode}</strong></p>`;
  </script>
</body>
</html>