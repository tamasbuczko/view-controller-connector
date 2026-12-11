/** Exponential backoff with jitter for reconnect / ICE restart. */

export interface BackoffOpts {
  /** Initial delay (ms). Default 400. */
  baseMs?: number;
  /** Cap (ms). Default 8_000. */
  maxMs?: number;
  /** Multiplier per attempt. Default 2. */
  factor?: number;
  /** Random jitter fraction 0–1 of delay. Default 0.25. */
  jitter?: number;
}

export class Backoff {
  private attempt = 0;
  private readonly baseMs: number;
  private readonly maxMs: number;
  private readonly factor: number;
  private readonly jitter: number;

  constructor(opts: BackoffOpts = {}) {
    this.baseMs = opts.baseMs ?? 400;
    this.maxMs = opts.maxMs ?? 8_000;
    this.factor = opts.factor ?? 2;
    this.jitter = opts.jitter ?? 0.25;
  }

  reset(): void {
    this.attempt = 0;
  }

  get attempts(): number {
    return this.attempt;
  }

  /** Next delay; increments attempt counter. */
  next(): number {
    const exp = Math.min(
      this.maxMs,
      this.baseMs * this.factor ** this.attempt,
    );
    this.attempt += 1;
    const j = exp * this.jitter * Math.random();
    return Math.round(exp - j / 2 + Math.random() * j);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
