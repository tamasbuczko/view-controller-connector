import { VccClientError } from "./errors.js";
import type { RecordOpts, ReplayQuery, ReplaySession } from "./types.js";

interface Archive {
  blob: Blob;
  from: number;
  to: number;
}

/**
 * Continuous local MediaRecorder with an archive ring.
 * Segments are complete WebMs; replay seeks across them as one timeline.
 */
export class LocalRecorder {
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private parts: Blob[] = [];
  private archives: Archive[] = [];
  private active = false;
  private mimeType = "";
  private startedAt = 0;
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private rollTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly maxWindowMs: number;
  private onActiveChange?: (active: boolean) => void;
  private onError?: (e: unknown) => void;

  constructor(opts?: {
    maxWindowSeconds?: number;
    onActiveChange?: (active: boolean) => void;
    onError?: (e: unknown) => void;
  }) {
    this.maxWindowMs = (opts?.maxWindowSeconds ?? 1800) * 1000;
    this.onActiveChange = opts?.onActiveChange;
    this.onError = opts?.onError;
  }

  get isActive(): boolean {
    return this.active;
  }

  get bufferedMs(): number {
    this.trimArchives();
    const now = Date.now();
    if (this.archives.length) {
      const end = this.active ? now : this.archives[this.archives.length - 1].to;
      return Math.max(0, end - this.archives[0].from);
    }
    if (this.active || this.parts.length) {
      return Math.max(0, now - this.startedAt);
    }
    return 0;
  }

  /** Wall-clock span of current archives (ms). */
  archiveSpanMs(): number {
    this.trimArchives();
    if (!this.archives.length) return 0;
    return Math.max(
      0,
      this.archives[this.archives.length - 1].to - this.archives[0].from,
    );
  }

  start(stream: MediaStream, _opts?: RecordOpts): void {
    if (this.active) return;
    this.archives = [];
    this.beginSegment(stream);
  }

  /** Continue same bout — do not clear archives. */
  resume(stream: MediaStream): void {
    if (this.active) return;
    this.beginSegment(stream, true);
  }

  async stop(): Promise<void> {
    await this.finalizeIntoArchive();
    this.stream = null;
    if (this.active) {
      this.active = false;
      this.onActiveChange?.(false);
    }
  }

  /**
   * Flush current segment into archives and immediately continue recording
   * on the same stream (small gap). Used for live review without ending the bout.
   */
  async checkpoint(): Promise<void> {
    const stream = this.stream;
    const wasActive = this.active;
    await this.finalizeIntoArchive();
    this.recorder = null;
    if (wasActive && stream?.getTracks().some((t) => t.readyState === "live")) {
      this.beginSegment(stream, true);
    } else if (wasActive) {
      this.active = false;
      this.onActiveChange?.(false);
    }
  }

  buildBlob(query: ReplayQuery): Blob {
    const selected = this.selectArchives(query);
    if (!selected.length) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "no recorded media yet — wait a few seconds after REC",
      );
    }
    if (selected.length === 1) return selected[0].blob;
    return selected[selected.length - 1].blob;
  }

  /** All archive blobs (for bout export). */
  exportArchives(): Archive[] {
    this.trimArchives();
    return [...this.archives];
  }

  async openReplay(
    query: ReplayQuery,
    opts?: { skipCheckpoint?: boolean },
  ): Promise<ReplaySession> {
    if (!this.stream && !this.archives.length && !this.parts.length && !this.recorder) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "no recorded media yet — wait a few seconds after REC",
      );
    }

    if (!opts?.skipCheckpoint) {
      if (this.active) {
        await this.checkpoint();
      } else {
        await this.finalizeIntoArchive();
      }
    }

    const selected = this.selectArchives(query);
    if (!selected.length) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "no recorded media yet — wait a few seconds after REC",
      );
    }

    const lastSeconds = query.lastSeconds;
    const playAll =
      lastSeconds == null ||
      lastSeconds <= 0 ||
      lastSeconds >= this.maxWindowMs / 1000;

    const wallMs = Math.max(
      0,
      selected[selected.length - 1].to - selected[0].from,
    );

    return createPlaylistSession(selected, {
      lastSeconds: playAll ? null : lastSeconds,
      fallbackDurationMs: wallMs,
    });
  }

  private selectArchives(query: ReplayQuery): Archive[] {
    this.trimArchives();
    if (!this.archives.length) return [];

    const now = Date.now();
    let from = query.fromTs;
    if (query.lastSeconds != null && query.lastSeconds > 0) {
      from = now - query.lastSeconds * 1000;
    }
    if (from == null) {
      return [...this.archives];
    }

    const out: Archive[] = [];
    for (let i = this.archives.length - 1; i >= 0; i--) {
      out.unshift(this.archives[i]);
      if (this.archives[i].from <= from) break;
    }
    return out.length ? out : this.archives.slice(-1);
  }

  private async finalizeIntoArchive(): Promise<void> {
    const from = this.startedAt || Date.now();
    await this.finalizeSegment();
    if (!this.parts.length) return;
    const type = this.parts[0]?.type || this.mimeType || "video/webm";
    const blob = new Blob(this.parts, { type });
    this.parts = [];
    if (blob.size < 64) return;
    this.archives.push({ blob, from, to: Date.now() });
    this.trimArchives();
  }

  private trimArchives(): void {
    const cutoff = Date.now() - this.maxWindowMs;
    while (this.archives.length > 1 && this.archives[0].to < cutoff) {
      this.archives.shift();
    }
  }

  private beginSegment(stream: MediaStream, resume = false): void {
    if (typeof MediaRecorder === "undefined") {
      throw new VccClientError(
        "RECORDING_FAILED",
        "MediaRecorder not available",
      );
    }
    if (!stream.getTracks().length) {
      throw new VccClientError("RECORDING_FAILED", "no tracks to record");
    }
    if (!stream.getTracks().some((t) => t.readyState === "live")) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "media tracks are not live",
      );
    }

    this.stream = stream;
    this.parts = [];
    this.mimeType = pickMime(stream);
    this.startedAt = Date.now();

    try {
      const rec = this.createRecorder(stream);
      this.recorder = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) this.parts.push(ev.data);
      };
      rec.onerror = () => {
        this.onError?.(
          new VccClientError("RECORDING_FAILED", "MediaRecorder error"),
        );
        void this.stop();
      };
      rec.start();
      this.active = true;
      if (!resume) this.onActiveChange?.(true);
      this.startWatchdog();
      this.scheduleRoll();
    } catch (e) {
      this.clearWatchdog();
      throw new VccClientError(
        "RECORDING_FAILED",
        e instanceof Error ? e.message : "failed to start recorder",
        { cause: e },
      );
    }
  }

  /** Only roll when hitting max window — one file per bout in normal use. */
  private scheduleRoll(): void {
    if (this.rollTimer) clearTimeout(this.rollTimer);
    this.rollTimer = setTimeout(() => {
      void this.rollSegment();
    }, this.maxWindowMs);
  }

  private async rollSegment(): Promise<void> {
    if (!this.active || !this.stream) return;
    const stream = this.stream;
    await this.finalizeIntoArchive();
    if (stream.getTracks().some((t) => t.readyState === "live")) {
      this.beginSegment(stream, true);
    }
  }

  private async finalizeSegment(): Promise<void> {
    this.clearWatchdog();
    if (this.rollTimer) {
      clearTimeout(this.rollTimer);
      this.rollTimer = null;
    }
    const rec = this.recorder;
    this.recorder = null;
    if (!rec || rec.state === "inactive") return;
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      rec.addEventListener("stop", done, { once: true });
      try {
        rec.requestData();
      } catch {
        /* ignore */
      }
      try {
        rec.stop();
      } catch {
        resolve();
      }
      setTimeout(resolve, 1500);
    });
  }

  private createRecorder(stream: MediaStream): MediaRecorder {
    const tryMime = (mime: string) => {
      const opts: MediaRecorderOptions = {};
      if (mime) opts.mimeType = mime;
      return new MediaRecorder(stream, opts);
    };
    try {
      return tryMime(this.mimeType);
    } catch {
      this.mimeType = "";
      return tryMime("");
    }
  }

  private startWatchdog(): void {
    this.clearWatchdog();
    this.watchdogTimer = setTimeout(() => {
      if (!this.active || this.parts.length) return;
      const stream = this.stream;
      if (!stream || !this.recorder) return;
      try {
        const old = this.recorder;
        old.ondataavailable = null;
        if (old.state !== "inactive") old.stop();
      } catch {
        /* ignore */
      }
      this.mimeType = pickMime(stream, true);
      try {
        const rec = this.createRecorder(stream);
        this.recorder = rec;
        this.parts = [];
        this.startedAt = Date.now();
        rec.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) this.parts.push(ev.data);
        };
        rec.onerror = () => {
          this.onError?.(
            new VccClientError("RECORDING_FAILED", "MediaRecorder error"),
          );
          void this.stop();
        };
        rec.start();
        this.scheduleRoll();
      } catch (e) {
        this.onError?.(
          new VccClientError(
            "RECORDING_FAILED",
            e instanceof Error ? e.message : "recorder restart failed",
            { cause: e },
          ),
        );
      }
    }, 2000);
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }
}

function createPlaylistSession(
  archives: Archive[],
  opts: { lastSeconds: number | null; fallbackDurationMs?: number },
): Promise<ReplaySession> {
  const video = document.createElement("video");
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.controls = false;
  video.muted = true;
  video.preload = "auto";

  let closed = false;
  let url: string | null = null;
  let index = 0;
  const spans = archives.map((a) => Math.max(1, a.to - a.from));
  const totalWall = spans.reduce((a, b) => a + b, 0);
  const fallbackMs = Math.max(opts.fallbackDurationMs ?? 0, totalWall);

  const revoke = () => {
    if (url) {
      URL.revokeObjectURL(url);
      url = null;
    }
  };

  const loadIndex = (i: number): Promise<void> =>
    new Promise((resolve, reject) => {
      if (closed || i < 0 || i >= archives.length) {
        resolve();
        return;
      }
      index = i;
      revoke();
      url = URL.createObjectURL(archives[i].blob);
      const onReady = () => {
        video.removeEventListener("loadeddata", onReady);
        video.removeEventListener("error", onErr);
        resolve();
      };
      const onErr = () => {
        video.removeEventListener("loadeddata", onReady);
        video.removeEventListener("error", onErr);
        reject(new Error("webm load failed"));
      };
      video.addEventListener("loadeddata", onReady, { once: true });
      video.addEventListener("error", onErr, { once: true });
      video.src = url;
      video.load();
      setTimeout(onReady, 2000);
    });

  const mediaDur = () => {
    if (Number.isFinite(video.duration) && video.duration !== Infinity && video.duration > 0) {
      return video.duration;
    }
    return spans[index] / 1000;
  };

  const seekWall = async (offsetMs: number) => {
    let t = Math.max(0, offsetMs);
    let i = 0;
    while (i < spans.length - 1 && t >= spans[i]) {
      t -= spans[i];
      i++;
    }
    if (i !== index) {
      await loadIndex(i);
    }
    const localSec = Math.min(t / 1000, Math.max(0, mediaDur() - 0.05));
    try {
      video.currentTime = localSec;
    } catch {
      /* ignore */
    }
  };

  video.addEventListener("ended", () => {
    if (closed) return;
    if (index + 1 < archives.length) {
      void loadIndex(index + 1).then(() => {
        video.currentTime = 0;
        void video.play().catch(() => undefined);
      });
    }
  });

  return (async () => {
    let startMs = 0;
    if (opts.lastSeconds != null && opts.lastSeconds > 0) {
      startMs = Math.max(0, fallbackMs - opts.lastSeconds * 1000);
    }
    await loadIndex(0);
    await forceWebmDuration(video);
    await seekWall(startMs);
    // Don't autoplay here — UI calls play() after videos are in the DOM

    const session: ReplaySession = {
      async play() {
        if (closed) return;
        if (video.ended) {
          await seekWall(0);
        }
        try {
          await video.play();
        } catch (e) {
          throw new VccClientError(
            "RECORDING_FAILED",
            e instanceof Error ? e.message : "video.play failed",
            { cause: e },
          );
        }
      },
      pause() {
        video.pause();
      },
      setRate(rate: number) {
        video.playbackRate = Math.min(2, Math.max(0.25, rate));
      },
      async seek(offsetMs: number) {
        await seekWall(offsetMs);
      },
      getElement() {
        return closed ? null : video;
      },
      getVideos() {
        return closed ? [] : [video];
      },
      getDurationMs() {
        if (closed) return 0;
        if (
          Number.isFinite(video.duration) &&
          video.duration !== Infinity &&
          video.duration > 0
        ) {
          return Math.round(video.duration * 1000);
        }
        return fallbackMs;
      },
      close() {
        if (closed) return;
        closed = true;
        video.pause();
        video.removeAttribute("src");
        video.load();
        revoke();
      },
    };
    return session;
  })();
}

function forceWebmDuration(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    if (
      Number.isFinite(video.duration) &&
      video.duration !== Infinity &&
      video.duration > 0
    ) {
      resolve();
      return;
    }
    const done = () => resolve();
    const onSeeked = () => {
      video.removeEventListener("seeked", onSeeked);
      try {
        video.currentTime = 0;
      } catch {
        /* ignore */
      }
      done();
    };
    video.addEventListener("seeked", onSeeked);
    try {
      video.currentTime = 1e101;
    } catch {
      done();
      return;
    }
    setTimeout(done, 1200);
  });
}

function pickMime(stream?: MediaStream, videoOnlyForce = false): string {
  if (typeof MediaRecorder === "undefined") return "";
  const hasAudio =
    !videoOnlyForce &&
    !!stream?.getAudioTracks().some((t) => t.readyState === "live");
  const withAudio = [
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  const videoOnly = [
    "video/webm;codecs=vp8",
    "video/webm;codecs=vp9",
    "video/webm",
    "video/mp4",
  ];
  for (const m of hasAudio ? withAudio : videoOnly) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return "";
}
