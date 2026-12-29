import './controller.css';

type ControlMode = 'touch' | 'gyro';

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

interface DeviceOrientationEventiOS {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

interface ScreenOrientationWithLock extends ScreenOrientation {
  lock?: (orientation: 'landscape' | 'portrait' | 'any') => Promise<void>;
}

const rootEl = document.querySelector<HTMLElement>('#controller-root');
if (!rootEl) {
  throw new Error('Conteneur contrôleur introuvable.');
}
const root: HTMLElement = rootEl;

root.innerHTML = /* html */ `
  <div class="topbar">
    <div class="brand-row">
      <div class="brand-badge">Alpine</div>
      <div class="status-pill">
        <span class="status-dot" id="ws-dot"></span>
        <span id="ws-status">Connexion…</span>
      </div>
    </div>

    <div class="quick-actions">
      <button type="button" class="mini-btn primary" id="btn-gyro">Gyro</button>
      <button type="button" class="mini-btn rotate-btn" id="btn-rotate">Horizontal</button>
      <button type="button" class="mini-btn" id="btn-mode">Ski/Snow</button>
      <button type="button" class="mini-btn" id="btn-cam">Cam</button>
      <button type="button" class="mini-btn" id="btn-reset">Reset</button>
    </div>
  </div>

  <div class="rotate-hint" id="rotate-hint">
    <span>↻ Tournez l’iPhone à l’horizontale</span>
    <button type="button" class="mini-btn primary" id="btn-force-horiz">Mode horizontal</button>
  </div>

  <div class="cockpit">
    <div class="steer-pad">
      <button type="button" class="ctrl-btn steer" id="btn-left">
        <span>◀</span>
        <span class="sub">Gauche</span>
      </button>
      <button type="button" class="ctrl-btn steer" id="btn-right">
        <span>▶</span>
        <span class="sub">Droite</span>
      </button>
    </div>

    <div class="center-console">
      <div class="horizon-dial">
        <div class="horizon-line" id="horizon-line"></div>
        <div class="horizon-reticle"></div>
      </div>
      <div class="telemetry-vals" id="lbl-vals">TACTILE · 0%</div>
      <div class="gyro-banner" id="gyro-msg">Prêt pour le mode horizontal</div>
      <button type="button" class="recenter-btn" id="btn-recenter">Recentrer</button>
    </div>

    <div class="action-pad">
      <button type="button" class="ctrl-btn schuss" id="btn-schuss">
        <span>Schuss</span>
        <span class="sub">Vitesse</span>
      </button>
      <button type="button" class="ctrl-btn brake" id="btn-brake">
        <span>Frein</span>
        <span class="sub">Dérapage</span>
      </button>
      <button type="button" class="ctrl-btn jump" id="btn-jump">
        <span>Saut</span>
        <span class="sub">Appui · Lancer</span>
      </button>
    </div>
  </div>
`;

const wsDot = root.querySelector('#ws-dot') as HTMLSpanElement;
const wsStatus = root.querySelector('#ws-status') as HTMLSpanElement;
const btnGyro = root.querySelector('#btn-gyro') as HTMLButtonElement;
const btnRotate = root.querySelector('#btn-rotate') as HTMLButtonElement;
const btnForceHoriz = root.querySelector('#btn-force-horiz') as HTMLButtonElement;
const btnRecenter = root.querySelector('#btn-recenter') as HTMLButtonElement;
const btnMode = root.querySelector('#btn-mode') as HTMLButtonElement;
const btnCam = root.querySelector('#btn-cam') as HTMLButtonElement;
const btnReset = root.querySelector('#btn-reset') as HTMLButtonElement;
const gyroMsg = root.querySelector('#gyro-msg') as HTMLDivElement;
const horizonLine = root.querySelector('#horizon-line') as HTMLDivElement;
const lblVals = root.querySelector('#lbl-vals') as HTMLDivElement;

// Block Safari pinch/zoom/scroll gestures
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
document.addEventListener(
  'touchmove',
  (e) => {
    if (e.touches.length > 0) e.preventDefault();
  },
  { passive: false },
);

function haptic(ms: number): void {
  try {
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {
    // Graceful no-op on Safari iOS
  }
}

// Screen Wake Lock API keeps iPhone screen on while riding
let wakeLock: WakeLockSentinelLike | null = null;
async function requestWakeLock(): Promise<void> {
  try {
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (nav.wakeLock) {
      wakeLock = await nav.wakeLock.request('screen');
    }
  } catch {
    wakeLock = null;
  }
}
void requestWakeLock();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !wakeLock) {
    void requestWakeLock();
  }
});

// Orientation & forced-landscape support
let forceLandscape = false;
let lastEffectiveAngle = -999;

function getScreenAngle(): number {
  if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
    return screen.orientation.angle;
  }
  const winOrient = (window as unknown as { orientation?: number }).orientation;
  return typeof winOrient === 'number' ? winOrient : 0;
}

function isNativeLandscape(): boolean {
  const angle = getScreenAngle();
  if (angle === 90 || angle === -90 || angle === 270) return true;
  return window.matchMedia('(orientation: landscape)').matches;
}

function tryLockLandscape(): void {
  try {
    const orient = screen.orientation as ScreenOrientationWithLock | undefined;
    if (orient && typeof orient.lock === 'function') {
      void orient.lock('landscape').catch(() => {});
    }
  } catch {
    // Not supported on Safari iOS; CSS force-landscape handles it cleanly
  }
}

function setForceLandscape(enabled: boolean): void {
  forceLandscape = enabled;
  root.classList.toggle('force-landscape', forceLandscape);
  btnRotate.textContent = forceLandscape ? 'Portrait' : 'Horizontal';
  btnRotate.classList.toggle('active', forceLandscape);
  recenterGyro();
}

function handleOrientationChange(): void {
  // Automatically clear forced rotation when physically rotated into native landscape
  if (forceLandscape && isNativeLandscape()) {
    forceLandscape = false;
    root.classList.remove('force-landscape');
    btnRotate.textContent = 'Horizontal';
    btnRotate.classList.remove('active');
  }
  recenterGyro();
}

window.addEventListener('orientationchange', handleOrientationChange);
const landscapeMedia = window.matchMedia('(orientation: landscape)');
if (typeof landscapeMedia.addEventListener === 'function') {
  landscapeMedia.addEventListener('change', handleOrientationChange);
} else if (typeof (landscapeMedia as unknown as { addListener?: (fn: () => void) => void }).addListener === 'function') {
  (landscapeMedia as unknown as { addListener: (fn: () => void) => void }).addListener(handleOrientationChange);
}

btnForceHoriz.addEventListener('click', () => {
  haptic(14);
  tryLockLandscape();
  setForceLandscape(true);
});

btnRotate.addEventListener('click', () => {
  haptic(14);
  if (!forceLandscape) tryLockLandscape();
  setForceLandscape(!forceLandscape);
});

// Controller & gimbal-free gyroscope state
let controlMode: ControlMode = 'touch';
let gyroSensitivity = 1.0;
let gyroListening = false;

let refSteerRad = 0;
let refLeanRad = 0;
let lastRawSteerRad = 0;
let lastRawLeanRad = 0;
let gyroSteerFiltered = 0;
let gyroLeanFiltered = 0;

// Active multi-touch button flags
const touchState = {
  left: false,
  right: false,
  schuss: false,
  brake: false,
};

let queuedJump = false;
let queuedMode = false;
let queuedCam = false;
let queuedReset = false;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function wrapPi(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function setBanner(text: string, isWarn = false): void {
  gyroMsg.textContent = text;
  gyroMsg.classList.toggle('warn', isWarn);
}

function updateModeUI(): void {
  const isGyro = controlMode === 'gyro';
  root.classList.toggle('gyro-active', isGyro);
  btnGyro.classList.toggle('active', isGyro);
  btnGyro.textContent = isGyro ? 'Gyro ON' : 'Gyro';
}

function recenterGyro(): void {
  refSteerRad = lastRawSteerRad;
  refLeanRad = lastRawLeanRad;
  gyroSteerFiltered = 0;
  gyroLeanFiltered = 0;
}

/**
 * Gimbal-free orientation mapping using 3D unit-up vector derived from (beta, gamma).
 * Avoids sudden 90-degree flips when steering horizontally like a racing wheel.
 */
function handleDeviceOrientation(e: DeviceOrientationEvent): void {
  if (e.gamma === null || e.beta === null) return;

  const deg2rad = Math.PI / 180;
  const b = e.beta * deg2rad;
  const g = e.gamma * deg2rad;

  // Device-frame gravity/up unit vector
  const ux = -Math.cos(b) * Math.sin(g);
  const uy = Math.sin(b);
  const uz = Math.cos(b) * Math.cos(g);

  const rawAngle = getScreenAngle();
  // When user enables forced-landscape in portrait Lock mode, treat as Landscape-Left (90 deg)
  const effectiveAngle = forceLandscape ? 90 : rawAngle;

  let steerRad: number;
  let leanRad: number;
  if (effectiveAngle === 90) {
    // Landscape-Left (home/indicator right)
    steerRad = Math.asin(clamp(uy, -1, 1));
    leanRad = Math.atan2(uz, -ux);
  } else if (effectiveAngle === -90 || effectiveAngle === 270) {
    // Landscape-Right
    steerRad = -Math.asin(clamp(uy, -1, 1));
    leanRad = Math.atan2(uz, ux);
  } else if (effectiveAngle === 180) {
    // Upside-down portrait
    steerRad = Math.asin(clamp(ux, -1, 1));
    leanRad = Math.atan2(uz, -uy);
  } else {
    // Portrait
    steerRad = -Math.asin(clamp(ux, -1, 1));
    leanRad = Math.atan2(uz, uy);
  }

  lastRawSteerRad = steerRad;
  lastRawLeanRad = leanRad;

  // Auto-recenter whenever orientation quadrant changes
  if (effectiveAngle !== lastEffectiveAngle) {
    lastEffectiveAngle = effectiveAngle;
    refSteerRad = steerRad;
    refLeanRad = leanRad;
    gyroSteerFiltered = 0;
    gyroLeanFiltered = 0;
    return;
  }

  // Full lock ~30° (0.52 rad) steering, ~26° (0.45 rad) lean
  const deltaSteer = (wrapPi(steerRad - refSteerRad) / 0.52) * gyroSensitivity;
  const deltaLean = (wrapPi(leanRad - refLeanRad) / 0.45) * gyroSensitivity;

  // Low-pass filter anti-jitter
  const alpha = 0.22;
  gyroSteerFiltered += (clamp(deltaSteer, -1, 1) - gyroSteerFiltered) * alpha;
  gyroLeanFiltered += (clamp(deltaLean, -1, 1) - gyroLeanFiltered) * alpha;
}

async function toggleGyroMode(): Promise<void> {
  haptic(18);
  if (controlMode === 'gyro') {
    controlMode = 'touch';
    setBanner('Mode tactile actif');
    updateModeUI();
    return;
  }

  tryLockLandscape();

  if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    setBanner('HTTPS requis pour le gyroscope — tactile actif', true);
    controlMode = 'touch';
    updateModeUI();
    return;
  }

  if (typeof window.DeviceOrientationEvent === 'undefined') {
    setBanner('Capteur indisponible — mode tactile actif', true);
    controlMode = 'touch';
    updateModeUI();
    return;
  }

  try {
    const devOrient = DeviceOrientationEvent as unknown as DeviceOrientationEventiOS;
    if (typeof devOrient.requestPermission === 'function') {
      const result = await devOrient.requestPermission();
      if (result !== 'granted') {
        setBanner('Permission refusée — tactile actif', true);
        controlMode = 'touch';
        updateModeUI();
        return;
      }
    }
  } catch {
    setBanner('Gyroscope indisponible — tactile actif', true);
    controlMode = 'touch';
    updateModeUI();
    return;
  }

  if (!gyroListening) {
    window.addEventListener('deviceorientation', handleDeviceOrientation);
    gyroListening = true;
  }

  lastEffectiveAngle = forceLandscape ? 90 : getScreenAngle();
  recenterGyro();
  controlMode = 'gyro';
  setBanner('Inclinez pour tourner · Recentrer si besoin');
  updateModeUI();
}

btnGyro.addEventListener('click', () => {
  void toggleGyroMode();
});

btnRecenter.addEventListener('click', () => {
  haptic(15);
  recenterGyro();
  setBanner(controlMode === 'gyro' ? 'Neutre recalibré' : 'Neutre prêt (activez Gyro)');
});

function bindHoldButton(el: HTMLButtonElement, field: keyof typeof touchState): void {
  const pointers = new Set<number>();
  const sync = () => {
    const pressed = pointers.size > 0;
    touchState[field] = pressed;
    el.classList.toggle('pressed', pressed);
  };

  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    haptic(10);
    pointers.add(e.pointerId);
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }
    sync();
  });

  const release = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    sync();
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('lostpointercapture', release);
}

bindHoldButton(root.querySelector('#btn-left') as HTMLButtonElement, 'left');
bindHoldButton(root.querySelector('#btn-right') as HTMLButtonElement, 'right');
bindHoldButton(root.querySelector('#btn-schuss') as HTMLButtonElement, 'schuss');
bindHoldButton(root.querySelector('#btn-brake') as HTMLButtonElement, 'brake');

function bindTapButton(el: HTMLButtonElement, onTap: () => void, visualHold = false): void {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    haptic(20);
    if (visualHold) el.classList.add('pressed');
    onTap();
    flushInput();
  });
  if (visualHold) {
    const clear = () => el.classList.remove('pressed');
    el.addEventListener('pointerup', clear);
    el.addEventListener('pointercancel', clear);
    el.addEventListener('lostpointercapture', clear);
  }
}

bindTapButton(root.querySelector('#btn-jump') as HTMLButtonElement, () => {
  queuedJump = true;
}, true);
bindTapButton(btnMode, () => {
  queuedMode = true;
});
bindTapButton(btnCam, () => {
  queuedCam = true;
});
bindTapButton(btnReset, () => {
  queuedReset = true;
});

// Unified dual transport: WebRTC P2P when ?peer=... is present (GitHub Pages),
// otherwise local Vite WebSocket relay (/ws).
interface ControllerTransport {
  send: (msg: Record<string, unknown>) => void;
  isOpen: () => boolean;
}

const hostPeerId = new URLSearchParams(location.search).get('peer');
let reconnectDelay = 1000;
let reconnectTimer: number | null = null;
let rttMs: number | null = null;
let transport: ControllerTransport = {
  send: () => {},
  isOpen: () => false,
};

function setWsStatus(connected: boolean, label?: string): void {
  wsDot.classList.toggle('connected', connected);
  const tag = hostPeerId ? 'WebRTC' : 'Connecté';
  wsStatus.textContent = connected
    ? rttMs !== null
      ? `${tag} · ${rttMs} ms`
      : tag
    : (label ?? 'Reconnexion…');
}

function handleIncomingControlMessage(msg: Record<string, unknown>): void {
  if (msg.type === 'pong' && typeof msg.t === 'number') {
    rttMs = Math.max(0, Math.round(performance.now() - msg.t));
    setWsStatus(true);
    if (transport.isOpen()) {
      transport.send({ type: 'rtt', ms: rttMs });
    }
    return;
  }

  if (msg.type === 'config' && typeof msg.gyroSensitivity === 'number') {
    gyroSensitivity = clamp(msg.gyroSensitivity, 0.3, 2.5);
  }
}

function startWebSocketTransport(): void {
  let ws: WebSocket | null = null;
  transport = {
    isOpen: () => Boolean(ws && ws.readyState === WebSocket.OPEN),
    send: (msg) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    },
  };

  const connect = (): void => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${wsProtocol}//${location.host}/ws`;

    try {
      ws = new WebSocket(url);
    } catch {
      setWsStatus(false, 'Erreur WS');
      scheduleReconnect(connect);
      return;
    }

    ws.addEventListener('open', () => {
      reconnectDelay = 1000;
      transport.send({ type: 'hello', role: 'controller' });
      setWsStatus(true);
      transport.send({ type: 'ping', t: performance.now() });
      flushInput();
    });

    ws.addEventListener('message', (ev) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      handleIncomingControlMessage(msg);
    });

    ws.addEventListener('close', () => {
      ws = null;
      setWsStatus(false);
      scheduleReconnect(connect);
    });

    ws.addEventListener('error', () => {
      // Handled by close event
    });
  };

  connect();
}

async function startWebRtcTransport(targetPeerId: string): Promise<void> {
  setWsStatus(false, 'Connexion P2P…');
  const { Peer } = await import('peerjs');
  const peer = new Peer({ debug: 0 });
  let activeConn: import('peerjs').DataConnection | null = null;

  transport = {
    isOpen: () => Boolean(activeConn && activeConn.open),
    send: (msg) => {
      if (activeConn && activeConn.open) {
        try {
          activeConn.send(JSON.stringify(msg));
        } catch {
          // Ignore transient send error
        }
      }
    },
  };

  const connectPeer = (): void => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (peer.destroyed) return;

    const conn = peer.connect(targetPeerId, { reliable: true });
    activeConn = conn;

    conn.on('open', () => {
      reconnectDelay = 1000;
      setWsStatus(true);
      transport.send({ type: 'ping', t: performance.now() });
      flushInput();
    });

    conn.on('data', (raw) => {
      let msg: Record<string, unknown>;
      if (typeof raw === 'string') {
        try {
          msg = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return;
        }
      } else if (raw && typeof raw === 'object') {
        msg = raw as Record<string, unknown>;
      } else {
        return;
      }
      handleIncomingControlMessage(msg);
    });

    conn.on('close', () => {
      if (activeConn === conn) activeConn = null;
      setWsStatus(false, 'Reconnexion P2P…');
      scheduleReconnect(connectPeer);
    });

    conn.on('error', () => {
      setWsStatus(false, 'Erreur P2P');
    });
  };

  peer.on('open', () => {
    connectPeer();
  });

  peer.on('error', () => {
    setWsStatus(false, 'Signalisation KO');
    scheduleReconnect(connectPeer);
  });
}

function scheduleReconnect(retryFn: () => void): void {
  if (reconnectTimer !== null) return;
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    retryFn();
  }, reconnectDelay);
  reconnectDelay = Math.min(4000, reconnectDelay * 2);
}

function applyDeadzone(v: number, dz = 0.06): number {
  const a = Math.abs(v);
  if (a < dz) return 0;
  return Math.sign(v) * ((a - dz) / (1 - dz));
}

function computeCurrentInput() {
  let steer = (touchState.right ? 1 : 0) - (touchState.left ? 1 : 0);
  let lean = touchState.schuss ? 1 : touchState.brake ? -0.6 : 0;
  let brake = touchState.brake ? 1 : 0;

  if (controlMode === 'gyro') {
    const gSteer = applyDeadzone(gyroSteerFiltered);
    const gLean = applyDeadzone(gyroLeanFiltered);
    if (steer === 0) steer = gSteer;
    if (!touchState.schuss && !touchState.brake) {
      if (gLean > 0) {
        lean = gLean;
      } else if (gLean < -0.22) {
        lean = gLean;
        brake = clamp((-gLean - 0.22) / 0.78, 0, 1);
      }
    }
  }

  return {
    steer: clamp(steer, -1, 1),
    lean: clamp(lean, -1, 1),
    brake: clamp(brake, 0, 1),
  };
}

function flushInput(): void {
  const { steer, lean, brake } = computeCurrentInput();

  // Live artificial horizon feedback
  const rotDeg = steer * 38;
  const shiftY = -lean * 14;
  horizonLine.style.transform = `translateY(${shiftY.toFixed(1)}px) rotate(${rotDeg.toFixed(1)}deg)`;
  horizonLine.classList.toggle('brake', brake > 0.25);
  horizonLine.classList.toggle('schuss', lean > 0.3 && brake <= 0.25);

  const modeTag = controlMode === 'gyro' ? 'GYRO' : 'TACTILE';
  lblVals.textContent = `${modeTag} · ${Math.round(steer * 100)}%`;

  if (transport.isOpen()) {
    const payload: Record<string, unknown> = {
      type: 'input',
      s: Math.round(steer * 1000) / 1000,
      l: Math.round(lean * 1000) / 1000,
      b: Math.round(brake * 1000) / 1000,
    };
    if (queuedJump) payload.j = 1;
    if (queuedMode) payload.m = 1;
    if (queuedCam) payload.c = 1;
    if (queuedReset) payload.r = 1;
    transport.send(payload);
  }

  queuedJump = false;
  queuedMode = false;
  queuedCam = false;
  queuedReset = false;
}

updateModeUI();
if (hostPeerId) {
  void startWebRtcTransport(hostPeerId).catch(() => {
    setWsStatus(false, 'WebRTC indisponible');
  });
} else {
  startWebSocketTransport();
}
window.setInterval(flushInput, 16);
window.setInterval(() => {
  if (transport.isOpen()) {
    transport.send({ type: 'ping', t: performance.now() });
  }
}, 1500);
