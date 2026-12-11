import { CanvasRecordMixer } from "./canvas-record-mixer.js";
import { VccClientError } from "./errors.js";
import { LocalRecorder } from "./recording.js";
import type { RecordOpts, ReplayQuery, ReplaySession } from "./types.js";

const MAX_LANES = 4;

function captureFromPreview(video: HTMLVideoElement): MediaStream {
  // Prefer element.captureStream — produces reliable, oriented WebM for replay
  const anyV = video as HTMLVideoElement & {
    captureStream?: (fps?: number) => MediaStream;
    mozCaptureStream?: (fps?: number) => MediaStream;
  };
  const cap = anyV.captureStream || anyV.mozCaptureStream;
  if (typeof cap === "function") {
    const stream = cap.call(video, 25);
    if (stream.getTracks().length) return stream;
  }
  const mixer = new CanvasRecordMixer({
    width: 960,
    height: 540,
    rotateQuarterTurns: 0,
  });
  return mixer.startFromVideos([video], 0);
}

/**
 * One LocalRecorder per camera. Review stops REC; continueBout resumes same archives.
 */
export class MultiCamRecorder {
  private readonly lanes: {
    mixer: CanvasRecordMixer | null;
    recorder: LocalRecorder;
    capture: MediaStream | null;
  }[] = [];
  private active = false;
  private onActiveChange?: (active: boolean) => void;
  private onError?: (e: unknown) => void;
  private readonly maxWindowSeconds: number;
  constructor(opts?: {
    maxWindowSeconds?: number;
    rotateQuarterTurns?: number;
    onActiveChange?: (active: boolean) => void;
    onError?: (e: unknown) => void;
  }) {
    this.maxWindowSeconds = opts?.maxWindowSeconds ?? 1800;
    void opts?.rotateQuarterTurns;
    this.onActiveChange = opts?.onActiveChange;
    this.onError = opts?.onError;
  }

  get isActive(): boolean {
    return this.active;
  }

  get laneCount(): number {
    return this.lanes.length;
  }

  async start(videos: HTMLVideoElement[], opts?: RecordOpts): Promise<void> {
    const list = videos.filter(Boolean).slice(0, MAX_LANES);
    if (!list.length) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "no preview videos to record",
      );
    }

    if (opts?.continueBout && this.lanes.length) {
      await this.resume(list);
      return;
    }

    await this.disposeLanes();

    for (const video of list) {
      await video.play().catch(() => undefined);
      const capture = captureFromPreview(video);
      // Hold mixer only if captureStream fell back to canvas (track ownership)
      let mixer: CanvasRecordMixer | null = null;
      const recorder = new LocalRecorder({
        maxWindowSeconds: this.maxWindowSeconds,
        onError: (e) => this.onError?.(e),
      });
      this.lanes.push({ mixer, recorder, capture });
      // brief settle for captureStream frames
      await new Promise((r) => setTimeout(r, 150));
      recorder.start(capture);
    }

    this.active = true;
    this.onActiveChange?.(true);
  }

  /** Stop REC for review — keep archives on each LocalRecorder. */
  async stop(): Promise<void> {
    for (const lane of this.lanes) {
      try {
        await lane.recorder.stop();
      } catch {
        /* ignore */
      }
      this.releaseCapture(lane);
    }
    if (this.active) {
      this.active = false;
      this.onActiveChange?.(false);
    }
  }

  async openReplay(query: ReplayQuery): Promise<ReplaySession> {
    if (!this.lanes.length) {
      throw new VccClientError(
        "RECORDING_FAILED",
        "recording was never started",
      );
    }

    // Always stop REC for review (user resumes after)
    if (this.active) {
      await this.stop();
    }

    const sessions = await Promise.all(
      this.lanes.map((l) =>
        l.recorder.openReplay(query, { skipCheckpoint: true }),
      ),
    );

    const videos = sessions
      .map((s) => s.getElement())
      .filter((el): el is HTMLVideoElement =>
        !!el && el instanceof HTMLVideoElement,
      );

    if (!videos.length) {
      for (const s of sessions) s.close();
      throw new VccClientError("RECORDING_FAILED", "empty multi-cam replay");
    }

    for (const v of videos) {
      v.controls = true;
      v.muted = true;
      v.playsInline = true;
      v.setAttribute("playsinline", "");
      v.style.cssText =
        "width:100%;height:100%;object-fit:contain;display:block;background:#12140f";
    }

    let closed = false;

    const session: ReplaySession = {
      async play() {
        if (closed) return;
        const results = await Promise.all(
          videos.map((v) =>
            v.play().then(
              () => null as string | null,
              (e) => (e instanceof Error ? e.message : String(e)),
            ),
          ),
        );
        const err = results.find((x) => x);
        if (err) throw new VccClientError("RECORDING_FAILED", `play: ${err}`);
      },
      pause() {
        for (const v of videos) v.pause();
      },
      setRate(rate: number) {
        const r = Math.min(2, Math.max(0.25, rate));
        for (const v of videos) v.playbackRate = r;
      },
      async seek(offsetMs: number) {
        await Promise.all(sessions.map((s) => s.seek(offsetMs)));
      },
      getElement() {
        return closed ? null : videos[0] ?? null;
      },
      getVideos() {
        return closed ? [] : [...videos];
      },
      getDurationMs() {
        let max = 0;
        for (const s of sessions) max = Math.max(max, s.getDurationMs());
        // Prefer real media duration when finite
        for (const v of videos) {
          if (
            Number.isFinite(v.duration) &&
            v.duration !== Infinity &&
            v.duration > 0
          ) {
            max = Math.max(max, Math.round(v.duration * 1000));
          }
        }
        return max;
      },
      close() {
        if (closed) return;
        closed = true;
        for (const s of sessions) s.close();
      },
    };
    return session;
  }

  exportLaneBlobs(): Blob[] {
    return this.lanes.map((l) => {
      const archives = l.recorder.exportArchives();
      if (!archives.length) return new Blob([], { type: "video/webm" });
      if (archives.length === 1) return archives[0].blob;
      return archives[archives.length - 1].blob;
    });
  }

  private async resume(videos: HTMLVideoElement[]): Promise<void> {
    for (let i = 0; i < this.lanes.length; i++) {
      const video = videos[i];
      const lane = this.lanes[i];
      if (!video || !lane) continue;
      this.releaseCapture(lane);
      await video.play().catch(() => undefined);
      lane.capture = captureFromPreview(video);
      await new Promise((r) => setTimeout(r, 150));
      lane.recorder.resume(lane.capture);
    }
    this.active = true;
    this.onActiveChange?.(true);
  }

  private releaseCapture(lane: {
    mixer: CanvasRecordMixer | null;
    capture: MediaStream | null;
  }): void {
    try {
      lane.mixer?.stop();
    } catch {
      /* ignore */
    }
    lane.mixer = null;
    if (lane.capture) {
      for (const t of lane.capture.getTracks()) {
        // Don't stop tracks that belong to the live preview element stream
        // captureStream tracks are clones — safe to stop
        try {
          t.stop();
        } catch {
          /* ignore */
        }
      }
      lane.capture = null;
    }
  }

  private async disposeLanes(): Promise<void> {
    const wasActive = this.active;
    for (const lane of this.lanes) {
      try {
        await lane.recorder.stop();
      } catch {
        /* ignore */
      }
      this.releaseCapture(lane);
    }
    this.lanes.length = 0;
    this.active = false;
    if (wasActive) this.onActiveChange?.(false);
  }
}
