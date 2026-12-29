import type { ExtraActions, InputState } from '../core/types';

export interface GamepadSample {
  connected: boolean;
  input: InputState;
  extra: ExtraActions;
}

const DEADZONE = 0.12;

function applyDeadzone(value: number): number {
  const abs = Math.abs(value);
  if (abs < DEADZONE) return 0;
  return Math.sign(value) * ((abs - DEADZONE) / (1 - DEADZONE));
}

/**
 * Physical controller input adapter via browser Gamepad API.
 * - Left stick: steering (X) and weight transfer / schuss (Y)
 * - Left trigger (LT / L2) or LB / L1: brake / skid
 * - A / Cross: jump · Y / Triangle: Ski/Snowboard · X / Square: Camera · Start: Reset
 */
export class GamepadSource {
  connected = false;
  gamepadName = '';

  private prevJump = false;
  private prevMode = false;
  private prevCam = false;
  private prevReset = false;

  poll(): GamepadSample {
    const empty: GamepadSample = {
      connected: false,
      input: { steer: 0, lean: 0, brake: 0, jump: false, toggleMode: false, reset: false },
      extra: { toggleCamera: false, toggleGui: false },
    };

    if (typeof navigator.getGamepads !== 'function') {
      this.connected = false;
      this.gamepadName = '';
      return empty;
    }

    const pads = navigator.getGamepads();
    let pad: Gamepad | null = null;
    for (let i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i]!.connected) {
        pad = pads[i];
        break;
      }
    }

    if (!pad) {
      this.connected = false;
      this.gamepadName = '';
      this.prevJump = false;
      this.prevMode = false;
      this.prevCam = false;
      this.prevReset = false;
      return empty;
    }

    this.connected = true;
    this.gamepadName = pad.id;

    const rawX = pad.axes[0] ?? 0;
    const rawY = pad.axes[1] ?? 0;
    const steer = applyDeadzone(rawX);
    // Stick UP is negative Y -> invert so forward lean is positive
    const lean = applyDeadzone(-rawY);

    const lt = pad.buttons[6]?.value ?? 0;
    const lb = pad.buttons[4]?.pressed ? 1 : 0;
    const stickBrake = lean < -0.45 ? Math.min(1, (-lean - 0.45) / 0.55) : 0;
    const brake = Math.max(lt, lb, stickBrake);

    const jumpNow = Boolean(pad.buttons[0]?.pressed);
    const modeNow = Boolean(pad.buttons[3]?.pressed);
    const camNow = Boolean(pad.buttons[2]?.pressed);
    const resetNow = Boolean(pad.buttons[9]?.pressed);

    const jump = jumpNow && !this.prevJump;
    const toggleMode = modeNow && !this.prevMode;
    const toggleCamera = camNow && !this.prevCam;
    const reset = resetNow && !this.prevReset;

    this.prevJump = jumpNow;
    this.prevMode = modeNow;
    this.prevCam = camNow;
    this.prevReset = resetNow;

    return {
      connected: true,
      input: {
        steer: Math.max(-1, Math.min(1, steer)),
        lean: Math.max(-1, Math.min(1, lean)),
        brake: Math.max(0, Math.min(1, brake)),
        jump,
        toggleMode,
        reset,
      },
      extra: {
        toggleCamera,
        toggleGui: false,
      },
    };
  }
}
