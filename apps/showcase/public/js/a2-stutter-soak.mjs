/**
 * A2 §0.1 stutter soak — sample Session health and score media stability.
 *
 * Usage (D1 View):
 *   view.html?code=XXXX&soak=1
 *   view.html?code=XXXX&soak=1&minutes=5   (default 5; use 30 for full soak)
 *
 * Pass criteria (autopilot-master-plan §0.1):
 *   - estimated p95 frame gap < 200 ms (from framesDelta / probe window)
 *   - no blackCam streak longer than 2 s
 *   - session still active at end
 */

const DEFAULT_MINUTES = 5;
const PROBE_MS = 2_000;
const P95_GAP_MS = 200;
const MAX_BLACK_MS = 2_000;

function percentile(sortedAsc, p) {
  if (!sortedAsc.length) return null;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1),
  );
  return sortedAsc[idx];
}

/**
 * @param {import('@vcc/core').Session} session
 * @param {{ minutes?: number, onTick?: (s: object) => void }} [opts]
 */
export function startA2StutterSoak(session, opts = {}) {
  const minutes = Number(opts.minutes) > 0 ? Number(opts.minutes) : DEFAULT_MINUTES;
  const durationMs = minutes * 60_000;
  const startedAt = Date.now();
  const endsAt = startedAt + durationMs;

  /** @type {number[]} */
  const gapSamplesMs = [];
  let blackStreakMs = 0;
  let maxBlackStreakMs = 0;
  let samples = 0;
  let maxBackpressureStep = 0;
  let lastLevel = "ok";

  const panel = document.createElement("div");
  panel.className = "vcc-panel";
  panel.style.cssText =
    "position:fixed;right:1rem;bottom:1rem;z-index:50;max-width:22rem;font:0.85rem/1.4 var(--font-mono,monospace);opacity:0.95";
  panel.innerHTML = `<div class="vcc-live">A2 STUTTER SOAK</div>
    <pre data-soak-out style="white-space:pre-wrap;margin:.5rem 0 0">starting…</pre>`;
  document.body.append(panel);
  const out = panel.querySelector("[data-soak-out]");

  function paint(extra = "") {
    const left = Math.max(0, endsAt - Date.now());
    const p95 = percentile([...gapSamplesMs].sort((a, b) => a - b), 95);
    if (out) {
      out.textContent = [
        `left ${Math.ceil(left / 1000)}s · samples ${samples}`,
        `p95 gap ~${p95 == null ? "—" : Math.round(p95)} ms (limit ${P95_GAP_MS})`,
        `max black streak ${maxBlackStreakMs} ms (limit ${MAX_BLACK_MS})`,
        `max backpressure step ${maxBackpressureStep}`,
        `health ${lastLevel}`,
        extra,
      ].join("\n");
    }
  }

  const offHealth = session.on("health", (h) => {
    samples += 1;
    lastLevel = h.level;
    let anyBlack = false;
    let bestDelta = null;
    for (const p of h.peers || []) {
      if (typeof p.backpressureStep === "number") {
        maxBackpressureStep = Math.max(maxBackpressureStep, p.backpressureStep);
      }
      if (p.blackCam) anyBlack = true;
      if (typeof p.framesDelta === "number" && p.framesDelta > 0) {
        bestDelta =
          bestDelta == null ? p.framesDelta : Math.max(bestDelta, p.framesDelta);
      }
    }
    if (anyBlack) {
      blackStreakMs += PROBE_MS;
      maxBlackStreakMs = Math.max(maxBlackStreakMs, blackStreakMs);
    } else {
      blackStreakMs = 0;
    }
    if (bestDelta != null && bestDelta > 0) {
      // frames over ~2s health window → mean inter-frame gap
      gapSamplesMs.push(PROBE_MS / bestDelta);
    }
    paint();
    opts.onTick?.({
      samples,
      maxBlackStreakMs,
      maxBackpressureStep,
      lastLevel,
    });
  });

  const done = new Promise((resolve) => {
    const timer = setInterval(() => {
      paint();
      if (Date.now() < endsAt) return;
      clearInterval(timer);
      offHealth();
      const p95 = percentile([...gapSamplesMs].sort((a, b) => a - b), 95);
      const passGap = p95 != null && p95 < P95_GAP_MS;
      const passBlack = maxBlackStreakMs <= MAX_BLACK_MS;
      const passActive = session.status === "active";
      const pass = passGap && passBlack && passActive;
      const report = {
        pass,
        minutes,
        samples,
        p95FrameGapMs: p95,
        maxBlackStreakMs,
        maxBackpressureStep,
        passGap,
        passBlack,
        passActive,
        endedAt: new Date().toISOString(),
      };
      paint(
        `\nRESULT ${pass ? "PASS" : "FAIL"}\n` + JSON.stringify(report, null, 2),
      );
      console.info("[a2-stutter-soak]", report);
      try {
        localStorage.setItem("vcc.a2.stutterSoak.last", JSON.stringify(report));
      } catch {
        /* ignore */
      }
      resolve(report);
    }, 500);
  });

  paint(`target ${minutes} min · criteria p95<${P95_GAP_MS}ms black≤${MAX_BLACK_MS}ms`);
  return { panel, done };
}
