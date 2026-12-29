export interface GameLoopCallbacks {
  onFixedUpdate: (dt: number) => void;
  onRender: (alpha: number, frameDt: number) => void;
}

/**
 * Deterministic fixed-timestep loop with frame delta clamping to prevent
 * spiral-of-death or tunneling on tab switches.
 */
export class GameLoop {
  private readonly fixedDt: number;
  private readonly maxFrameDt: number;
  private readonly callbacks: GameLoopCallbacks;
  private rafId: number | null = null;
  private lastTime = 0;
  private accumulator = 0;
  private running = false;

  constructor(fixedDt: number, maxFrameDt: number, callbacks: GameLoopCallbacks) {
    this.fixedDt = fixedDt;
    this.maxFrameDt = maxFrameDt;
    this.callbacks = callbacks;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    const rawDt = (now - this.lastTime) * 0.001;
    this.lastTime = now;
    const frameDt = Math.min(Math.max(rawDt, 0), this.maxFrameDt);

    this.accumulator += frameDt;
    let steps = 0;
    const maxSteps = 8;
    while (this.accumulator >= this.fixedDt && steps < maxSteps) {
      this.callbacks.onFixedUpdate(this.fixedDt);
      this.accumulator -= this.fixedDt;
      steps++;
    }
    if (steps === maxSteps) {
      this.accumulator = 0;
    }

    const alpha = this.accumulator / this.fixedDt;
    this.callbacks.onRender(alpha, frameDt);
    this.rafId = requestAnimationFrame(this.tick);
  };
}
