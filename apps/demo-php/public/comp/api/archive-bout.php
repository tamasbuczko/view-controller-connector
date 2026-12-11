<?php
declare(strict_types=1);

require dirname(__DIR__) . '/lib/store.php';

/**
 * Save bout recordings (multipart: meta JSON + cam0..cam3 webm).
 * Links paths onto the bout in competition.json.
 */
try {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        comp_json_response(['error' => 'POST required'], 405);
    }

    $tatamiId = (string) ($_POST['tatamiId'] ?? '');
    $boutId = (string) ($_POST['boutId'] ?? '');
    if ($tatamiId === '' || $boutId === '') {
        comp_json_response(['error' => 'tatamiId and boutId required'], 400);
    }

    $data = comp_load();
    $idx = comp_find_bout($data, $boutId);
    if ($idx === null) {
        comp_json_response(['error' => 'bout not found'], 404);
    }

    $p = comp_paths();
    $recDir = $p['dataDir'] . DIRECTORY_SEPARATOR . 'recordings';
    if (!is_dir($recDir)) {
        mkdir($recDir, 0775, true);
    }

    $saved = [];
    for ($i = 0; $i < 4; $i++) {
        $key = 'cam' . $i;
        if (empty($_FILES[$key]) || !is_uploaded_file($_FILES[$key]['tmp_name'])) {
            continue;
        }
        if ((int) ($_FILES[$key]['size'] ?? 0) < 64) {
            continue;
        }
        $name = preg_replace('/[^a-zA-Z0-9_-]/', '', $boutId) . '-cam' . ($i + 1) . '.webm';
        $dest = $recDir . DIRECTORY_SEPARATOR . $name;
        if (!move_uploaded_file($_FILES[$key]['tmp_name'], $dest)) {
            comp_json_response(['error' => 'failed to store ' . $key], 500);
        }
        $saved[] = 'recordings/' . $name;
    }

    if (!$saved) {
        comp_json_response(['error' => 'no camera files uploaded'], 400);
    }

    $data['bouts'][$idx]['recordings'] = $saved;
    $data['bouts'][$idx]['archivedAt'] = gmdate('c');
    comp_save($data);

    comp_json_response([
        'ok' => true,
        'boutId' => $boutId,
        'recordings' => $saved,
        'aka' => $data['bouts'][$idx]['aka'] ?? null,
        'ao' => $data['bouts'][$idx]['ao'] ?? null,
    ]);
} catch (Throwable $e) {
    comp_json_response(['error' => $e->getMessage()], 500);
}
