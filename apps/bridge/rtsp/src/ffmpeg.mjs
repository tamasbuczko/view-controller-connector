import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

/** Resolve ffmpeg binary (PATH, FFMPEG_PATH, or common Windows paths). */
export function findFfmpegSync() {
  const fromEnv = process.env.FFMPEG_PATH?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  const which = process.platform === "win32" ? "where" : "which";
  const probe = spawnSync(which, ["ffmpeg"], {
    encoding: "utf8",
    shell: true,
  });
  if (probe.status === 0) {
    const line = String(probe.stdout)
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    if (line) return line;
  }
  if (process.platform === "win32") {
    for (const c of [
      "C:\\ffmpeg\\bin\\ffmpeg.exe",
      "C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe",
    ]) {
      if (existsSync(c)) return c;
    }
  }
  return null;
}

/**
 * Quick RTSP reachability via ffmpeg (few seconds).
 * Fails closed on timeout / auth / unreachable.
 */
export function probeRtsp(
  ffmpegBin,
  rtspUrl,
  transport = "tcp",
  timeoutMs = 8_000,
) {
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-rtsp_transport",
    transport,
    "-i",
    rtspUrl,
    "-t",
    "1",
    "-f",
    "null",
    "-",
  ];
  const r = spawnSync(ffmpegBin, args, {
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
  });
  if (r.error?.code === "ETIMEDOUT") {
    return { ok: false, detail: "RTSP probe timeout" };
  }
  if (r.status === 0) return { ok: true, detail: "reachable" };
  const err = String(r.stderr || r.stdout || "")
    .trim()
    .slice(0, 400);
  return {
    ok: false,
    detail: err || `ffmpeg exit ${r.status}`,
  };
}

/**
 * Spawn long-running ffmpeg: RTSP → HLS.
 * Segments deleted by ffmpeg flags; caller owns outDir lifecycle.
 */
export function startHlsPipeline(ffmpegBin, opts) {
  const { rtspUrl, transport = "tcp", outDir, onLog, onExit } = opts;
  const playlist = `${outDir}/stream.m3u8`;
  const segment = `${outDir}/seg_%03d.ts`;

  const args = [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-rtsp_transport",
    transport,
    "-i",
    rtspUrl,
    "-an",
    "-c:v",
    "copy",
    "-f",
    "hls",
    "-hls_time",
    "1",
    "-hls_list_size",
    "4",
    "-hls_flags",
    "delete_segments+append_list",
    "-hls_segment_filename",
    segment,
    playlist,
  ];

  const child = spawn(ffmpegBin, args, {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const bump = (buf) => {
    const s = String(buf).trim();
    if (s) onLog?.(s.slice(0, 500));
  };
  child.stdout?.on("data", bump);
  child.stderr?.on("data", bump);
  child.on("exit", (code, signal) => onExit?.(code, signal));

  return { child, playlist };
}
