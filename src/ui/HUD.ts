import QRCode from 'qrcode';
import type {
  CameraMode,
  GameMode,
  GamePhase,
  NetworkInfo,
  NextGateInfo,
  PisteId,
  PistePreset,
  RiderState,
  RidingMode,
  SlalomState,
} from '../core/types';
import { PISTE_PRESETS } from '../world/TerrainMath';

export interface HUDCallbacks {
  onStart: () => void;
  onSelectMode: (mode: RidingMode) => void;
  onSelectPiste: (piste: PisteId) => void;
  onSelectGameMode: (mode: GameMode) => void;
  onToggleMute: () => boolean;
  onRestart: () => void;
}

function formatChrono(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds * 10) % 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

/**
 * Minimalist alpine frosted-glass UI overlay (menu, live telemetry,
 * slalom chrono guidance, audio mute toggle, and finish screen).
 */
export class HUD {
  private readonly menuOverlay: HTMLDivElement;
  private readonly hudLayer: HTMLDivElement;
  private readonly finishOverlay: HTMLDivElement;

  private readonly skiBtn: HTMLButtonElement;
  private readonly snowboardBtn: HTMLButtonElement;
  private readonly pisteBtns: Record<PisteId, HTMLButtonElement>;
  private readonly pisteDescEl: HTMLDivElement;
  private readonly pisteChip: HTMLSpanElement;
  private readonly freerideBtn: HTMLButtonElement;
  private readonly slalomBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly phoneUrlEl: HTMLDivElement;
  private readonly phoneHelpEl: HTMLDivElement;
  private readonly phoneQrCanvas: HTMLCanvasElement;
  private readonly phoneStatusDot: HTMLSpanElement;
  private readonly phoneStatusText: HTMLSpanElement;
  private readonly inputBadgeEl: HTMLSpanElement;

  private readonly chronoEl: HTMLDivElement;
  private readonly dropEl: HTMLDivElement;
  private readonly slalomStrip: HTMLDivElement;
  private readonly slalomGatesEl: HTMLDivElement;
  private readonly slalomPenaltyEl: HTMLSpanElement;
  private readonly slalomGuideEl: HTMLDivElement;
  private readonly slalomToastEl: HTMLDivElement;

  private readonly speedEl: HTMLDivElement;
  private readonly modeChip: HTMLSpanElement;
  private readonly camChip: HTMLSpanElement;
  private readonly edgeBar: HTMLDivElement;
  private readonly edgeLabel: HTMLDivElement;

  private readonly finishTimeEl: HTMLDivElement;
  private readonly finishSpeedEl: HTMLDivElement;
  private readonly finishDropEl: HTMLDivElement;
  private readonly finishSlalomEl: HTMLDivElement;

  private toastTimer = 0;

  constructor(root: HTMLElement, callbacks: HUDCallbacks) {
    root.innerHTML = /* html */ `
      <div class="menu-overlay" id="menu-overlay">
        <div class="menu-main">
          <div class="brand-eyebrow">Descente Alpine 3D</div>
          <h1 class="brand-title">ALPINE<br />DESCENT</h1>
          <p class="brand-subtitle">
            Simulation alpine procédurale en Ski ou Snowboard. Clavier AZERTY, manette et contrôleur iPhone en Wi-Fi local.
          </p>

          <div class="selector-group">
            <div class="selector-label">Équipement</div>
            <div class="segmented">
              <button type="button" class="seg-btn active" id="btn-ski">Ski</button>
              <button type="button" class="seg-btn" id="btn-snowboard">Snowboard</button>
            </div>
          </div>

          <div class="selector-group">
            <div class="selector-label">Piste</div>
            <div class="segmented segmented-3">
              <button type="button" class="seg-btn" id="btn-piste-green">
                <span class="piste-dot green"></span>Verte
              </button>
              <button type="button" class="seg-btn active" id="btn-piste-red">
                <span class="piste-dot red"></span>Rouge
              </button>
              <button type="button" class="seg-btn" id="btn-piste-black">
                <span class="piste-dot black"></span>Noire
              </button>
            </div>
            <div class="piste-desc" id="piste-desc">Aiguille Rouge · Pente soutenue, ruptures de pente &amp; 8 tremplins alpins.</div>
          </div>

          <div class="selector-group">
            <div class="selector-label">Discipline</div>
            <div class="segmented">
              <button type="button" class="seg-btn active" id="btn-freeride">Descente libre</button>
              <button type="button" class="seg-btn" id="btn-slalom">Slalom chrono</button>
            </div>
          </div>

          <button type="button" class="cta-btn" id="btn-start">Lancer la descente</button>
        </div>

        <div class="menu-footer">
          <div class="hud-panel phone-card">
            <div class="phone-qr-wrap">
              <canvas id="phone-qr" width="112" height="112"></canvas>
            </div>
            <div class="phone-card-info">
              <div class="phone-card-header">
                <span>Jouer avec l’iPhone</span>
                <span class="status-pill">
                  <span class="status-dot" id="phone-dot"></span>
                  <span id="phone-status">Déconnecté</span>
                </span>
              </div>
              <div class="phone-help" id="phone-help">Scannez sur le même Wi-Fi (gyroscope + tactile)</div>
              <div class="phone-url" id="phone-url">Détection de l'IP locale…</div>
            </div>
          </div>
          <div class="hud-panel menu-hint">
            <span class="kbd">Q</span>/<span class="kbd">D</span> Virage · <span class="kbd">Z</span> Schuss · <span class="kbd">S</span> Frein · <span class="kbd">Espace</span> Saut
          </div>
        </div>
      </div>

      <div class="hud-layer hidden" id="hud-layer">
        <div class="hud-panel hud-top-left">
          <div class="metric">
            <div class="metric-label">Chrono</div>
            <div class="metric-value" id="hud-chrono">00:00.0</div>
          </div>
          <div class="metric">
            <div class="metric-label">Dénivelé</div>
            <div class="metric-value" id="hud-drop">D- 0 m</div>
          </div>
        </div>

        <div class="hud-panel hud-top-center hidden" id="slalom-strip">
          <div class="slalom-row">
            <span class="slalom-gates" id="slalom-gates">Portes 0 / 36</span>
            <span class="slalom-penalty hidden" id="slalom-penalty">+0.0s</span>
          </div>
          <div class="slalom-guide" id="slalom-guide"></div>
        </div>

        <div class="slalom-toast hidden" id="slalom-toast"></div>

        <div class="hud-top-right">
          <div class="top-right-buttons">
            <span class="chip input-chip hidden" id="hud-input-badge">iPhone</span>
            <button type="button" class="help-toggle" id="btn-mute">Son : ON</button>
            <button type="button" class="help-toggle" id="btn-help">Raccourcis</button>
          </div>
          <div class="hud-panel help-body collapsed" id="help-body">
            <div class="shortcut-row"><span>Virage / Carre</span><span><span class="kbd">Q</span> <span class="kbd">D</span> / <span class="kbd">←</span> <span class="kbd">→</span></span></div>
            <div class="shortcut-row"><span>Schuss (vitesse)</span><span><span class="kbd">Z</span> / <span class="kbd">↑</span></span></div>
            <div class="shortcut-row"><span>Frein / Dérapage</span><span><span class="kbd">S</span> / <span class="kbd">↓</span></span></div>
            <div class="shortcut-row"><span>Saut</span><span><span class="kbd">Espace</span></span></div>
            <div class="shortcut-row"><span>Ski / Snowboard</span><span><span class="kbd">M</span></span></div>
            <div class="shortcut-row"><span>Caméra TPS / FPV</span><span><span class="kbd">C</span></span></div>
            <div class="shortcut-row"><span>Recommencer</span><span><span class="kbd">R</span></span></div>
            <div class="shortcut-row"><span>Réglages (lil-gui)</span><span><span class="kbd">H</span></span></div>
          </div>
        </div>

        <div class="hud-panel hud-bottom-center">
          <div class="edge-track">
            <div class="edge-center"></div>
            <div class="edge-bar" id="edge-bar"></div>
          </div>
          <div class="edge-label" id="edge-label">Carre 0°</div>
        </div>

        <div class="hud-panel hud-bottom-right">
          <div class="speed-row">
            <div class="speed-value" id="hud-speed">0</div>
            <div class="speed-unit">km/h</div>
          </div>
          <div class="mode-badges">
            <span class="chip piste-chip" id="chip-piste"><span class="piste-dot red"></span>ROUGE</span>
            <span class="chip accent" id="chip-mode">SKI</span>
            <span class="chip" id="chip-cam">TPS</span>
          </div>
        </div>
      </div>

      <div class="finish-overlay hidden" id="finish-overlay">
        <div class="hud-panel finish-card">
          <div class="brand-eyebrow">Arrivée</div>
          <div class="finish-title">Descente terminée</div>
          <div class="finish-stats">
            <div class="metric">
              <div class="metric-label">Temps</div>
              <div class="metric-value" id="finish-time">00:00.0</div>
            </div>
            <div class="metric">
              <div class="metric-label">V. max</div>
              <div class="metric-value" id="finish-speed">0</div>
            </div>
            <div class="metric">
              <div class="metric-label">Dénivelé</div>
              <div class="metric-value" id="finish-drop">0 m</div>
            </div>
          </div>
          <div class="finish-slalom hidden" id="finish-slalom"></div>
          <button type="button" class="cta-btn" id="btn-restart">Recommencer (R)</button>
        </div>
      </div>
    `;

    this.menuOverlay = root.querySelector('#menu-overlay') as HTMLDivElement;
    this.hudLayer = root.querySelector('#hud-layer') as HTMLDivElement;
    this.finishOverlay = root.querySelector('#finish-overlay') as HTMLDivElement;

    this.skiBtn = root.querySelector('#btn-ski') as HTMLButtonElement;
    this.snowboardBtn = root.querySelector('#btn-snowboard') as HTMLButtonElement;
    this.pisteBtns = {
      green: root.querySelector('#btn-piste-green') as HTMLButtonElement,
      red: root.querySelector('#btn-piste-red') as HTMLButtonElement,
      black: root.querySelector('#btn-piste-black') as HTMLButtonElement,
    };
    this.pisteDescEl = root.querySelector('#piste-desc') as HTMLDivElement;
    this.pisteChip = root.querySelector('#chip-piste') as HTMLSpanElement;
    this.freerideBtn = root.querySelector('#btn-freeride') as HTMLButtonElement;
    this.slalomBtn = root.querySelector('#btn-slalom') as HTMLButtonElement;
    this.muteBtn = root.querySelector('#btn-mute') as HTMLButtonElement;
    this.phoneUrlEl = root.querySelector('#phone-url') as HTMLDivElement;
    this.phoneHelpEl = root.querySelector('#phone-help') as HTMLDivElement;
    this.phoneQrCanvas = root.querySelector('#phone-qr') as HTMLCanvasElement;
    this.phoneStatusDot = root.querySelector('#phone-dot') as HTMLSpanElement;
    this.phoneStatusText = root.querySelector('#phone-status') as HTMLSpanElement;
    this.inputBadgeEl = root.querySelector('#hud-input-badge') as HTMLSpanElement;

    this.chronoEl = root.querySelector('#hud-chrono') as HTMLDivElement;
    this.dropEl = root.querySelector('#hud-drop') as HTMLDivElement;
    this.slalomStrip = root.querySelector('#slalom-strip') as HTMLDivElement;
    this.slalomGatesEl = root.querySelector('#slalom-gates') as HTMLDivElement;
    this.slalomPenaltyEl = root.querySelector('#slalom-penalty') as HTMLSpanElement;
    this.slalomGuideEl = root.querySelector('#slalom-guide') as HTMLDivElement;
    this.slalomToastEl = root.querySelector('#slalom-toast') as HTMLDivElement;

    this.speedEl = root.querySelector('#hud-speed') as HTMLDivElement;
    this.modeChip = root.querySelector('#chip-mode') as HTMLSpanElement;
    this.camChip = root.querySelector('#chip-cam') as HTMLSpanElement;
    this.edgeBar = root.querySelector('#edge-bar') as HTMLDivElement;
    this.edgeLabel = root.querySelector('#edge-label') as HTMLDivElement;

    this.finishTimeEl = root.querySelector('#finish-time') as HTMLDivElement;
    this.finishSpeedEl = root.querySelector('#finish-speed') as HTMLDivElement;
    this.finishDropEl = root.querySelector('#finish-drop') as HTMLDivElement;
    this.finishSlalomEl = root.querySelector('#finish-slalom') as HTMLDivElement;

    this.skiBtn.addEventListener('click', () => callbacks.onSelectMode('ski'));
    this.snowboardBtn.addEventListener('click', () => callbacks.onSelectMode('snowboard'));
    this.pisteBtns.green.addEventListener('click', () => callbacks.onSelectPiste('green'));
    this.pisteBtns.red.addEventListener('click', () => callbacks.onSelectPiste('red'));
    this.pisteBtns.black.addEventListener('click', () => callbacks.onSelectPiste('black'));
    this.freerideBtn.addEventListener('click', () => callbacks.onSelectGameMode('freeride'));
    this.slalomBtn.addEventListener('click', () => callbacks.onSelectGameMode('slalom'));
    this.muteBtn.addEventListener('click', () => {
      const muted = callbacks.onToggleMute();
      this.muteBtn.textContent = muted ? 'Son : OFF' : 'Son : ON';
    });

    (root.querySelector('#btn-start') as HTMLButtonElement).addEventListener('click', callbacks.onStart);
    (root.querySelector('#btn-restart') as HTMLButtonElement).addEventListener('click', callbacks.onRestart);

    const helpBtn = root.querySelector('#btn-help') as HTMLButtonElement;
    const helpBody = root.querySelector('#help-body') as HTMLDivElement;
    helpBtn.addEventListener('click', () => {
      helpBody.classList.toggle('collapsed');
    });
  }

  setPhase(phase: GamePhase): void {
    this.menuOverlay.classList.toggle('hidden', phase !== 'menu');
    this.hudLayer.classList.toggle('hidden', phase !== 'playing');
    this.finishOverlay.classList.toggle('hidden', phase !== 'finished');
  }

  setRidingMode(mode: RidingMode): void {
    this.skiBtn.classList.toggle('active', mode === 'ski');
    this.snowboardBtn.classList.toggle('active', mode === 'snowboard');
    this.modeChip.textContent = mode === 'ski' ? 'SKI' : 'SNOWBOARD';
  }

  setPiste(id: PisteId): void {
    const preset: PistePreset = PISTE_PRESETS[id];
    this.pisteBtns.green.classList.toggle('active', id === 'green');
    this.pisteBtns.red.classList.toggle('active', id === 'red');
    this.pisteBtns.black.classList.toggle('active', id === 'black');
    this.pisteDescEl.textContent = `${preset.name} · ${preset.description}`;
    this.pisteChip.innerHTML = `<span class="piste-dot ${id}"></span>${preset.label.toUpperCase()}`;
  }

  setGameMode(mode: GameMode): void {
    this.freerideBtn.classList.toggle('active', mode === 'freeride');
    this.slalomBtn.classList.toggle('active', mode === 'slalom');
    this.slalomStrip.classList.toggle('hidden', mode !== 'slalom');
  }

  setControllerQr(url: string, subtitle?: string): void {
    this.phoneUrlEl.textContent = url;
    if (subtitle) {
      this.phoneHelpEl.textContent = subtitle;
    }
    void QRCode.toCanvas(this.phoneQrCanvas, url, {
      width: 112,
      margin: 1,
      color: {
        dark: '#0e1726',
        light: '#ffffff',
      },
    }).catch(() => {
      // Ignore QR canvas rendering errors
    });
  }

  setControllerMessage(message: string): void {
    this.phoneUrlEl.textContent = message;
  }

  setNetworkInfo(info: NetworkInfo | null): void {
    if (!info) {
      this.setControllerMessage('Initialisation WebRTC P2P…');
      return;
    }
    this.setControllerQr(info.controllerUrl, 'Même Wi-Fi · Gyroscope + tactile');
  }

  setControllerStatus(connected: boolean, rttMs: number | null, gamepadConnected = false): void {
    this.phoneStatusDot.classList.toggle('connected', connected);
    if (connected) {
      this.phoneStatusText.textContent = rttMs !== null ? `Connecté · ${rttMs} ms` : 'Connecté';
      this.inputBadgeEl.textContent = rttMs !== null ? `iPhone · ${rttMs} ms` : 'iPhone';
      this.inputBadgeEl.classList.remove('hidden');
    } else if (gamepadConnected) {
      this.phoneStatusText.textContent = 'Déconnecté';
      this.inputBadgeEl.textContent = 'Manette';
      this.inputBadgeEl.classList.remove('hidden');
    } else {
      this.phoneStatusText.textContent = 'Déconnecté';
      this.inputBadgeEl.classList.add('hidden');
    }
  }

  showSlalomFeedback(type: 'pass' | 'miss', gateNumber: number): void {
    this.slalomToastEl.textContent =
      type === 'pass' ? `Porte ${gateNumber} validée` : `Porte ${gateNumber} manquée +2.0s`;
    this.slalomToastEl.classList.remove('hidden', 'pass', 'miss');
    this.slalomToastEl.classList.add(type);
    this.toastTimer = 1.45;
  }

  updateTelemetry(
    state: RiderState,
    cameraMode: CameraMode,
    slalom: SlalomState,
    nextGate: NextGateInfo | null,
    dt: number,
  ): void {
    if (this.toastTimer > 0) {
      this.toastTimer = Math.max(0, this.toastTimer - dt);
      if (this.toastTimer === 0) {
        this.slalomToastEl.classList.add('hidden');
      }
    }

    const totalTime = state.elapsedTime + (slalom.enabled ? slalom.penaltySeconds : 0);
    this.chronoEl.textContent = formatChrono(totalTime);
    this.dropEl.textContent = `D- ${Math.round(state.verticalDrop)} m`;
    this.speedEl.textContent = String(Math.round(state.speedKmh));
    this.modeChip.textContent = state.mode === 'ski' ? 'SKI' : 'SNOWBOARD';
    this.camChip.textContent = cameraMode.toUpperCase();

    if (slalom.enabled) {
      this.slalomGatesEl.textContent = `Portes ${slalom.passedGates} / ${slalom.totalGates}`;
      if (slalom.penaltySeconds > 0) {
        this.slalomPenaltyEl.textContent = `+${slalom.penaltySeconds.toFixed(1)}s`;
        this.slalomPenaltyEl.classList.remove('hidden');
      } else {
        this.slalomPenaltyEl.classList.add('hidden');
      }

      if (nextGate) {
        const arrow = nextGate.lateralOffset < -2.2 ? '← ' : nextGate.lateralOffset > 2.2 ? ' →' : '';
        const dotColor = nextGate.color === 'red' ? '#ff4f40' : '#3a90ff';
        const label = nextGate.color === 'red' ? 'Porte rouge' : 'Porte bleue';
        const prefix = nextGate.lateralOffset < -2.2 ? arrow : '';
        const suffix = nextGate.lateralOffset > 2.2 ? arrow : '';
        this.slalomGuideEl.innerHTML = `<span class="gate-dot" style="background:${dotColor}"></span>${prefix}${label} · ${Math.round(nextGate.distance)} m${suffix}`;
      } else {
        this.slalomGuideEl.textContent = 'Dernière ligne !';
      }
    }

    const edgeNorm = Math.max(-1, Math.min(1, state.edgeAngle));
    const widthPct = Math.abs(edgeNorm) * 50;
    this.edgeBar.style.width = `${widthPct.toFixed(1)}%`;
    this.edgeBar.style.left = edgeNorm >= 0 ? '50%' : `${(50 - widthPct).toFixed(1)}%`;
    this.edgeBar.classList.toggle('skid', state.skidFactor > 0.35);

    const deg = Math.round((Math.abs(state.edgeAngle) * 180) / Math.PI);
    if (state.stumbleTimer > 0.05) {
      this.edgeLabel.textContent = 'Déséquilibre';
    } else if (!state.grounded) {
      const dist = Math.round(state.jumpDistance);
      this.edgeLabel.textContent = dist >= 2 ? `En l’air · ${dist} m` : 'En l’air';
    } else if (state.lastJumpDisplayTimer > 0.05) {
      this.edgeLabel.textContent = `Saut · ${Math.round(state.lastJumpDistance)} m`;
    } else if (state.skidFactor > 0.35) {
      this.edgeLabel.textContent = `Dérapage ${deg}°`;
    } else if (state.carvingFactor > 0.25) {
      this.edgeLabel.textContent = `Carving ${deg}°`;
    } else {
      this.edgeLabel.textContent = `Carre ${deg}°`;
    }
  }

  showFinish(state: RiderState, slalom: SlalomState): void {
    const officialTime = state.elapsedTime + (slalom.enabled ? slalom.penaltySeconds : 0);
    this.finishTimeEl.textContent = formatChrono(officialTime);
    this.finishSpeedEl.textContent = `${Math.round(state.maxSpeedKmh)} km/h`;
    this.finishDropEl.textContent = `${Math.round(state.verticalDrop)} m`;

    if (slalom.enabled) {
      this.finishSlalomEl.textContent = `Slalom : ${slalom.passedGates} / ${slalom.totalGates} portes réussies · Pénalités +${slalom.penaltySeconds.toFixed(1)}s`;
      this.finishSlalomEl.classList.remove('hidden');
    } else {
      this.finishSlalomEl.classList.add('hidden');
    }
  }
}
