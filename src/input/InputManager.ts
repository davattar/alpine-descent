import type { ExtraActions, InputState } from '../core/types';
import { GamepadSource } from './GamepadSource';

/**
 * Unified input layer merging:
 * 1. Keyboard (native AZERTY Q/D/Z/S + Arrows + Space/M/C/R/H)
 * 2. Physical Gamepad API (left stick, LT brake, A jump, Y mode, X cam, Start reset)
 * 3. Wireless iPhone WebSocket controller (/controller)
 */
export class InputManager {
  private readonly keys = new Set<string>();
  private readonly gamepad = new GamepadSource();
  private jumpQueued = false;
  private toggleModeQueued = false;
  private resetQueued = false;
  private toggleCameraQueued = false;
  private toggleGuiQueued = false;
  private remoteInput: Partial<InputState> | null = null;
  private playing = false;

  constructor() {
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  setPlaying(isPlaying: boolean): void {
    this.playing = isPlaying;
  }

  isGamepadConnected(): boolean {
    return this.gamepad.connected;
  }

  setRemoteInput(input: Partial<InputState> | null, extra?: Partial<ExtraActions>): void {
    this.remoteInput = input;
    if (input?.jump) this.jumpQueued = true;
    if (input?.toggleMode) this.toggleModeQueued = true;
    if (input?.reset) this.resetQueued = true;
    if (extra?.toggleCamera) this.toggleCameraQueued = true;
    if (extra?.toggleGui) this.toggleGuiQueued = true;
  }

  /** Returns normalized InputState merging all sources and consumes one-shot triggers. */
  consumeInput(): InputState {
    let steer = 0;
    let lean = 0;
    let brake = 0;

    // 1. Keyboard (AZERTY + Arrows)
    if (this.keys.has('q') || this.keys.has('arrowleft')) steer -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) steer += 1;
    if (this.keys.has('z') || this.keys.has('arrowup')) lean += 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) {
      brake = 1;
      lean -= 0.6;
    }

    // 2. Physical Gamepad API
    const gp = this.gamepad.poll();
    if (gp.connected) {
      if (Math.abs(gp.input.steer) > Math.abs(steer)) steer = gp.input.steer;
      if (Math.abs(gp.input.lean) > Math.abs(lean)) lean = gp.input.lean;
      brake = Math.max(brake, gp.input.brake);
      if (gp.input.jump) this.jumpQueued = true;
      if (gp.input.toggleMode) this.toggleModeQueued = true;
      if (gp.input.reset) this.resetQueued = true;
      if (gp.extra.toggleCamera) this.toggleCameraQueued = true;
    }

    // 3. Wireless iPhone controller
    if (this.remoteInput) {
      if (Math.abs(this.remoteInput.steer ?? 0) > Math.abs(steer)) {
        steer = this.remoteInput.steer ?? 0;
      }
      if (Math.abs(this.remoteInput.lean ?? 0) > Math.abs(lean)) {
        lean = this.remoteInput.lean ?? 0;
      }
      brake = Math.max(brake, this.remoteInput.brake ?? 0);
    }

    const state: InputState = {
      steer: Math.max(-1, Math.min(1, steer)),
      lean: Math.max(-1, Math.min(1, lean)),
      brake: Math.max(0, Math.min(1, brake)),
      jump: this.jumpQueued,
      toggleMode: this.toggleModeQueued,
      reset: this.resetQueued,
    };

    this.jumpQueued = false;
    this.toggleModeQueued = false;
    this.resetQueued = false;
    return state;
  }

  consumeExtraActions(): ExtraActions {
    const actions: ExtraActions = {
      toggleCamera: this.toggleCameraQueued,
      toggleGui: this.toggleGuiQueued,
    };
    this.toggleCameraQueued = false;
    this.toggleGuiQueued = false;
    return actions;
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    const key = e.key.toLowerCase();
    const isNav =
      key === 'arrowup' ||
      key === 'arrowdown' ||
      key === 'arrowleft' ||
      key === 'arrowright' ||
      e.code === 'Space';

    if (isNav && this.playing) {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (e.code === 'Space') this.jumpQueued = true;
      if (key === 'm') this.toggleModeQueued = true;
      if (key === 'r') this.resetQueued = true;
      if (key === 'c') this.toggleCameraQueued = true;
      if (key === 'h') this.toggleGuiQueued = true;
    }

    this.keys.add(key);
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.key.toLowerCase());
  };

  private readonly handleBlur = (): void => {
    this.keys.clear();
  };

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
  }
}
