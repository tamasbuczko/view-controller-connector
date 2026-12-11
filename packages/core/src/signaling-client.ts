import { Backoff } from "./backoff.js";
import { VccClientError } from "./errors.js";

export type SignalHandler = (msg: Record<string, unknown>) => void;

export interface SignalingClientOpts {
  onMessage: SignalHandler;
  /** Fired on unexpected close while auto-reconnect is enabled. */
  onDisconnect?: (reason: string) => void;
  /** Fired after a successful reconnect (socket open again). */
  onReconnect?: () => void | Promise<void>;
  /**
   * Auto-reconnect with exponential backoff while session wants to stay up.
   * Default true.
   */
  autoReconnect?: boolean;
  /** Give up after this many reconnect attempts. Default 12 (~≤15–30s typical). */
  maxAttempts?: number;
}

/**
 * Browser WebSocket client for VCC signaling.
 * Production: wss:// — local demó: ws:// allowed.
 * A2: exponential backoff reconnect without requiring a new session code.
 */
export class SignalingClient {
  private ws: WebSocket | null = null;
  private readonly url: string;
  private readonly opts: SignalingClientOpts;
  private opened = false;
  private intentionalClose = false;
  private reconnecting = false;
  private readonly backoff = new Backoff({ baseMs: 250, maxMs: 4_000 });
  private readonly maxAttempts: number;
  private sleepCancel: (() => void) | null = null;
  /** Shared so concurrent connect()/openSocket callers await one handshake. */
  private connectPromise: Promise<void> | null = null;

  constructor(
    url: string,
    opts: SignalingClientOpts | SignalHandler,
    onClose?: (reason: string) => void,
  ) {
    this.url = url;
    // Back-compat: (url, onMessage, onClose)
    if (typeof opts === "function") {
      this.opts = {
        onMessage: opts,
        onDisconnect: onClose,
        autoReconnect: false,
      };
      this.maxAttempts = 0;
    } else {
      this.opts = opts;
      // A2 ≤15s: allow enough attempts within the resume grace window.
      this.maxAttempts = opts.maxAttempts ?? 20;
    }
  }

  get isOpen(): boolean {
    return Boolean(
      this.ws && this.opened && this.ws.readyState === WebSocket.OPEN,
    );
  }

  get isReconnecting(): boolean {
    return this.reconnecting;
  }

  async connect(): Promise<void> {
    this.intentionalClose = false;
    if (this.isOpen) return;
    await this.openSocket();
  }

  /**
   * Wi‑Fi returned: cancel backoff sleep and reconnect ASAP so session.resume
   * can land inside the server soft-detach grace window.
   */
  wakeReconnect(): void {
    this.intentionalClose = false;
    this.backoff.reset();
    this.sleepCancel?.();
    this.sleepCancel = null;
    if (this.isOpen) return;
    if (!this.reconnecting) {
      void this.reconnectLoop();
    }
  }

  private sleepInterruptible(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.sleepCancel = null;
        resolve();
      }, ms);
      this.sleepCancel = () => {
        clearTimeout(timer);
        this.sleepCancel = null;
        resolve();
      };
    });
  }

  private openSocket(): Promise<void> {
    if (this.isOpen) return Promise.resolve();
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;

      const timer = setTimeout(() => {
        ws.close();
        reject(
          new VccClientError("SIGNALING_DISCONNECT", "signaling connect timeout", {
            retryable: true,
          }),
        );
      }, 8_000);

      ws.onopen = () => {
        clearTimeout(timer);
        this.opened = true;
        resolve();
      };

      ws.onerror = () => {
        clearTimeout(timer);
        if (!this.opened) {
          reject(
            new VccClientError(
              "SIGNALING_DISCONNECT",
              "signaling connection failed",
              { retryable: true },
            ),
          );
        }
      };

      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(String(ev.data)) as Record<string, unknown>;
          // Server app-level heartbeat — reply immediately (half-open detection).
          if (data.type === "ping") {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify({ type: "pong", t: data.t }));
              } catch {
                /* ignore */
              }
            }
            return;
          }
          this.opts.onMessage(data);
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        this.opened = false;
        this.ws = null;
        if (this.intentionalClose) {
          this.opts.onDisconnect?.("closed");
          return;
        }
        if (this.opts.autoReconnect !== false && this.maxAttempts > 0) {
          this.opts.onDisconnect?.("dropped");
          void this.reconnectLoop();
          return;
        }
        this.opts.onDisconnect?.("closed");
      };
    }).finally(() => {
      this.connectPromise = null;
    });

    return this.connectPromise;
  }

  private async reconnectLoop(): Promise<void> {
    if (this.reconnecting || this.intentionalClose) return;
    this.reconnecting = true;
    this.backoff.reset();

    while (!this.intentionalClose && this.backoff.attempts < this.maxAttempts) {
      const delay = this.backoff.next();
      await this.sleepInterruptible(delay);
      if (this.intentionalClose) break;
      try {
        await this.openSocket();
        this.reconnecting = false;
        this.backoff.reset();
        await this.opts.onReconnect?.();
        return;
      } catch {
        /* try again */
      }
    }

    this.reconnecting = false;
    this.opts.onDisconnect?.("gave-up");
  }

  send(msg: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new VccClientError(
        "SIGNALING_DISCONNECT",
        "signaling socket not open",
        { retryable: true },
      );
    }
    this.ws.send(JSON.stringify(msg));
  }

  close(): void {
    this.intentionalClose = true;
    this.reconnecting = false;
    this.sleepCancel?.();
    this.sleepCancel = null;
    this.ws?.close();
    this.ws = null;
    this.opened = false;
  }
}
