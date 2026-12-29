import GUI from 'lil-gui';
import { DEFAULT_TUNING } from '../core/config';
import type { TuningConfig } from '../core/types';

export interface DebugGuiCallbacks {
  onFogChange: (density: number) => void;
  onGyroSensitivityChange: (sensitivity: number) => void;
}

/**
 * Collapsible live tuning panel (lil-gui), hidden by default and toggled with key H.
 */
export class DebugGui {
  private readonly gui: GUI;
  private readonly tuning: TuningConfig;
  private readonly callbacks: DebugGuiCallbacks;
  private visible = false;

  constructor(tuning: TuningConfig, callbacks: DebugGuiCallbacks) {
    this.tuning = tuning;
    this.callbacks = callbacks;

    this.gui = new GUI({ title: 'Réglages Alpine (H)', width: 270 });

    const physFolder = this.gui.addFolder('Physique');
    physFolder.add(tuning, 'gravity', 6.0, 15.0, 0.1).name('Gravité');
    physFolder.add(tuning, 'carvingGrip', 5.0, 26.0, 0.5).name('Adhérence carre');
    physFolder.add(tuning, 'airDrag', 0.001, 0.012, 0.0002).name('Traînée air');
    physFolder.add(tuning, 'snowFriction', 0.005, 0.06, 0.002).name('Friction neige');
    physFolder.add(tuning, 'skidDrag', 1.5, 9.0, 0.2).name('Frein dérapage');

    const camFolder = this.gui.addFolder('Caméra & Atmosphère');
    camFolder
      .add(tuning, 'fogDensity', 0.0, 0.006, 0.0001)
      .name('Brouillard')
      .onChange((val: number) => callbacks.onFogChange(val));
    camFolder.add(tuning, 'baseFov', 45, 75, 1).name('FOV base');
    camFolder.add(tuning, 'maxFov', 60, 95, 1).name('FOV max');

    const phoneFolder = this.gui.addFolder('Contrôleur iPhone');
    phoneFolder
      .add(tuning, 'gyroSensitivity', 0.3, 2.2, 0.05)
      .name('Sensibilité gyro')
      .onChange((val: number) => callbacks.onGyroSensitivityChange(val));

    this.gui
      .add({ reset: () => this.resetDefaults() }, 'reset')
      .name('Réinitialiser');

    // Collapsed and hidden by default (toggle via key H)
    this.gui.close();
    this.gui.hide();
  }

  toggle(): void {
    this.visible = !this.visible;
    if (this.visible) {
      this.gui.show();
      this.gui.open();
    } else {
      this.gui.close();
      this.gui.hide();
    }
  }

  private resetDefaults(): void {
    Object.assign(this.tuning, DEFAULT_TUNING);
    this.callbacks.onFogChange(this.tuning.fogDensity);
    this.callbacks.onGyroSensitivityChange(this.tuning.gyroSensitivity);
    for (const ctrl of this.gui.controllersRecursive()) {
      ctrl.updateDisplay();
    }
  }

  dispose(): void {
    this.gui.destroy();
  }
}
