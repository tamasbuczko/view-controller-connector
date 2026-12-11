<?php
declare(strict_types=1);
/**
 * No external webfonts — Google Fonts hang for minutes on hotspot phones
 * without upstream internet. theme.css already falls back to system-ui.
 */
?>
<style>
  /* Venue / offline stack — matches --font-* token intent without network */
  :root {
    --font-display: "Segoe UI", system-ui, sans-serif;
    --font-ui: "Segoe UI", system-ui, sans-serif;
    --font-mono: "Cascadia Mono", "Consolas", ui-monospace, monospace;
  }
</style>
