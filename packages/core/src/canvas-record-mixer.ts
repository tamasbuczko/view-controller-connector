export interface CanvasMixerOpts {
  width?: number;
  height?: number;
  /**
   * Clockwise quarter-turns applied when sampling the preview into the
   * record canvas. Phone WebRTC frames are often 90° CCW vs the live
   * <video> paint — default `1` (= 90° CW) corrects that.
   */
  rotateQuarterTurns?: number;
}

/**
 * Build a local MediaStream for MediaRecorder from already-playing preview
 * <video> elements. Always goes through canvas so we can fix orientation.
 */
export class CanvasRecordMixer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly videos: HTMLVideoElement[] = [];
  private readonly rotateQuarterTurns: number;
  private raf = 0;
  private stream: MediaStream | null = null;
  private stopped = false;
  private hasDrawnFrame = false;

  constructor(opts?: CanvasMixerOpts) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = opts?.width ?? 1280;
    this.canvas.height = opts?.height ?? 720;
    this.rotateQuarterTurns = ((opts?.rotateQuarterTurns ?? 0) % 4 + 4) % 4;
    const ctx = this.canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      throw new Error("2d canvas unavailable");
    }
    this.ctx = ctx;
  }

  /**
   * Composite playing preview videos into canvas.captureStream.
   * Does not take ownership of the video elements.
   */
  startFromVideos(videos: HTMLVideoElement[], fps = 0): MediaStream {
    this.stopCapture();
    this.stopped = false;
    this.hasDrawnFrame = false;
    this.videos.length = 0;

    for (const v of videos) {
      if (v) this.videos.push(v);
    }
    if (!this.videos.length) {
      throw new Error("no preview videos for canvas mixer");
    }

    // Fixed 2×2 board when we have multiple cams (max 4)
    if (this.videos.length > 1) {
      this.canvas.width = 1280;
      this.canvas.height = 720;
    }

    this.ctx.fillStyle = "#12140f";
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    const draw = () => {
      if (this.stopped) return;
      const n = Math.min(this.videos.length, 4);
      const cols = n <= 1 ? 1 : 2;
      const rows = n <= 2 ? 1 : 2;
      const cw = this.canvas.width;
      const ch = this.canvas.height;
      const tw = cw / cols;
      const th = ch / rows;
      this.ctx.fillStyle = "#12140f";
      this.ctx.fillRect(0, 0, cw, ch);
      // Empty slots stay dark (2×2 board)
      if (n > 1) {
        for (let i = 0; i < cols * rows; i++) {
          const col = i % cols;
          const row = Math.floor(i / cols);
          this.ctx.strokeStyle = "rgba(255,255,255,0.08)";
          this.ctx.strokeRect(col * tw + 0.5, row * th + 0.5, tw - 1, th - 1);
        }
      }
      for (let i = 0; i < n; i++) {
        const v = this.videos[i];
        const col = i % cols;
        const row = Math.floor(i / cols);
        try {
          if (v.readyState >= 2 && v.videoWidth > 0) {
            drawVideoInTile(
              this.ctx,
              v,
              col * tw,
              row * th,
              tw,
              th,
              this.rotateQuarterTurns,
            );
            this.hasDrawnFrame = true;
          }
        } catch {
          /* ignore */
        }
      }
      this.raf = requestAnimationFrame(draw);
    };
    draw();
    this.stream = this.canvas.captureStream(fps);
    for (const t of this.stream.getVideoTracks()) t.enabled = true;
    return this.stream;
  }

  /** @deprecated Prefer startFromVideos — track sinks often stay black. */
  start(tracks: MediaStreamTrack[], fps = 0): MediaStream {
    const temps: HTMLVideoElement[] = [];
    const host = document.createElement("div");
    host.style.cssText =
      "position:fixed;left:-9999px;width:4px;height:4px;overflow:hidden;opacity:0";
    document.body.appendChild(host);
    for (const track of tracks) {
      if (track.kind !== "video" || track.readyState !== "live") continue;
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.autoplay = true;
      v.srcObject = new MediaStream([track]);
      host.appendChild(v);
      void v.play().catch(() => undefined);
      temps.push(v);
    }
    if (!temps.length) throw new Error("no live video tracks for canvas mixer");
    const stream = this.startFromVideos(temps, fps);
    (this as unknown as { _host?: HTMLDivElement })._host = host;
    return stream;
  }

  waitForFrame(timeoutMs = 1500): Promise<boolean> {
    if (this.hasDrawnFrame) return Promise.resolve(true);
    return new Promise((resolve) => {
      const start = Date.now();
      const tick = () => {
        if (
          this.hasDrawnFrame ||
          this.videos.some((v) => v.readyState >= 2 && v.videoWidth > 0)
        ) {
          this.hasDrawnFrame = true;
          resolve(true);
          return;
        }
        if (Date.now() - start >= timeoutMs) {
          resolve(false);
          return;
        }
        requestAnimationFrame(tick);
      };
      tick();
    });
  }

  stop(): void {
    this.stopped = true;
    this.stopCapture();
    const host = (this as unknown as { _host?: HTMLDivElement })._host;
    if (host) {
      host.remove();
      (this as unknown as { _host?: HTMLDivElement })._host = undefined;
    }
    this.videos.length = 0;
  }

  private stopCapture(): void {
    this.stopped = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.stream) {
      for (const t of this.stream.getTracks()) {
        try {
          t.stop();
        } catch {
          /* ignore */
        }
      }
      this.stream = null;
    }
    this.stopped = false;
  }
}

/** Draw a video into a destination tile with optional clockwise quarter-turns. */
export function drawVideoInTile(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  quarterTurns: number,
): void {
  const turns = ((quarterTurns % 4) + 4) % 4;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;

  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  ctx.translate(dx + dw / 2, dy + dh / 2);
  if (turns) ctx.rotate((turns * Math.PI) / 2);

  // Bounding box of the frame after rotation
  const bw = turns % 2 === 1 ? vh : vw;
  const bh = turns % 2 === 1 ? vw : vh;
  const scale = Math.max(dw / bw, dh / bh);
  ctx.scale(scale, scale);
  ctx.drawImage(video, -vw / 2, -vh / 2);
  ctx.restore();
}
