import { DEFAULT_TUNING, WORLD_CONFIG } from './config';
import { GameLoop } from './GameLoop';
import type { GameMode, GamePhase, NetworkInfo, PisteId, RidingMode, TuningConfig } from './types';
import { AudioManager } from '../audio/AudioManager';
import { InputManager } from '../input/InputManager';
import { RemoteControllerClient, type RemoteStatus } from '../input/RemoteControllerClient';
import { RiderPhysics } from '../physics/RiderPhysics';
import { CameraRig } from '../render/CameraRig';
import { RiderMesh } from '../render/RiderMesh';
import { SceneRenderer } from '../render/SceneRenderer';
import { SnowSpraySystem } from '../render/SnowSpraySystem';
import { SnowTrailSystem } from '../render/SnowTrailSystem';
import { DebugGui } from '../ui/DebugGui';
import { HUD } from '../ui/HUD';
import { JumpFeatureManager } from '../world/JumpFeatureManager';
import { SceneryManager } from '../world/SceneryManager';
import { SlalomCourse } from '../world/SlalomCourse';
import { setActivePiste } from '../world/TerrainMath';
import { TerrainMesh } from '../world/TerrainMesh';

export class GameEngine {
  private readonly tuning: TuningConfig = { ...DEFAULT_TUNING };
  private readonly renderer: SceneRenderer;
  private readonly terrain: TerrainMesh;
  private readonly jumpFeatures: JumpFeatureManager;
  private readonly scenery: SceneryManager;
  private readonly slalom: SlalomCourse;
  private readonly trailSystem: SnowTrailSystem;
  private readonly spraySystem: SnowSpraySystem;
  private readonly audio: AudioManager;
  private readonly physics: RiderPhysics;
  private readonly riderMesh: RiderMesh;
  private readonly cameraRig: CameraRig;
  private readonly input: InputManager;
  private readonly remoteClient: RemoteControllerClient;
  private readonly debugGui: DebugGui;
  private readonly hud: HUD;
  private readonly loop: GameLoop;

  private phase: GamePhase = 'menu';
  private gameMode: GameMode = 'freeride';
  private pisteId: PisteId = 'red';
  private prevRiderX = 0;
  private prevRiderZ = 0;
  private bumpCooldown = 0;
  private remoteStatus: RemoteStatus = { connected: false, count: 0, rttMs: null, transport: 'none' };

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.renderer = new SceneRenderer(canvas, this.tuning);
    this.trailSystem = new SnowTrailSystem();
    this.terrain = new TerrainMesh(this.trailSystem);
    this.renderer.scene.add(this.terrain.group);

    this.jumpFeatures = new JumpFeatureManager();
    this.renderer.scene.add(this.jumpFeatures.group);

    this.scenery = new SceneryManager();
    this.renderer.scene.add(this.scenery.group);

    this.slalom = new SlalomCourse();
    this.renderer.scene.add(this.slalom.group);

    this.spraySystem = new SnowSpraySystem();
    this.renderer.scene.add(this.spraySystem.points);

    this.audio = new AudioManager();

    this.physics = new RiderPhysics(this.tuning);
    this.prevRiderX = this.physics.state.position.x;
    this.prevRiderZ = this.physics.state.position.z;
    this.riderMesh = new RiderMesh();
    this.renderer.scene.add(this.riderMesh.root);

    this.cameraRig = new CameraRig();
    this.input = new InputManager();
    this.remoteClient = new RemoteControllerClient({
      onInput: (state, extra) => this.input.setRemoteInput(state, extra),
      onStatusChange: (status) => {
        this.remoteStatus = status;
        this.hud.setControllerStatus(status.connected, status.rttMs, this.input.isGamepadConnected());
      },
    });

    this.debugGui = new DebugGui(this.tuning, {
      onFogChange: (density) => {
        this.renderer.fog.density = density;
      },
      onGyroSensitivityChange: (sens) => {
        this.remoteClient.sendGyroSensitivity(sens);
      },
    });

    this.hud = new HUD(uiRoot, {
      onStart: () => {
        this.audio.unlock();
        this.startRun();
      },
      onSelectMode: (mode) => {
        this.audio.unlock();
        this.selectMode(mode);
      },
      onSelectPiste: (piste) => {
        this.audio.unlock();
        this.selectPiste(piste);
      },
      onSelectGameMode: (mode) => {
        this.audio.unlock();
        this.selectGameMode(mode);
      },
      onToggleMute: () => {
        this.audio.unlock();
        const nextMuted = !this.audio.isMuted();
        this.audio.setMuted(nextMuted);
        return nextMuted;
      },
      onRestart: () => {
        this.audio.unlock();
        this.restartRun();
      },
    });

    // Populate initial terrain and scenery around summit
    this.terrain.update(this.physics.state.position.z);
    this.scenery.update(this.physics.state.position.z);
    this.riderMesh.sync(this.physics.state, this.physics.currentSample.normal, 0);
    this.renderer.updateFollowTargets(this.physics.state.position);
    this.hud.setPhase('menu');
    this.hud.setRidingMode(this.physics.state.mode);
    this.hud.setPiste(this.pisteId);
    this.hud.setGameMode(this.gameMode);

    this.loop = new GameLoop(WORLD_CONFIG.fixedDt, WORLD_CONFIG.maxFrameDt, {
      onFixedUpdate: (dt) => this.fixedUpdate(dt),
      onRender: (_alpha, frameDt) => this.render(frameDt),
    });

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleGlobalKey);
    window.addEventListener('pointerdown', this.handleFirstGesture, { once: true });
    void this.initNetworkAndRemote();
  }

  start(): void {
    this.loop.start();
  }

  private selectMode(mode: RidingMode): void {
    this.physics.state.mode = mode;
    this.hud.setRidingMode(mode);
  }

  private selectPiste(piste: PisteId): void {
    if (this.pisteId === piste) return;
    this.pisteId = piste;
    setActivePiste(piste);
    this.terrain.rebuild(0);
    this.jumpFeatures.rebuild();
    this.scenery.rebuild(0);
    this.slalom.rebuild();
    this.slalom.setEnabled(this.gameMode === 'slalom');
    this.physics.reset(this.physics.state.mode);
    this.prevRiderX = this.physics.state.position.x;
    this.prevRiderZ = this.physics.state.position.z;
    this.trailSystem.reset(0, 0);
    this.spraySystem.reset();
    this.riderMesh.sync(this.physics.state, this.physics.currentSample.normal, 0);
    this.cameraRig.snapToRider(this.physics.state);
    this.hud.setPiste(piste);
  }

  private selectGameMode(mode: GameMode): void {
    this.gameMode = mode;
    this.slalom.setEnabled(mode === 'slalom');
    this.hud.setGameMode(mode);
  }

  private startRun(): void {
    this.phase = 'playing';
    this.input.setPlaying(true);
    this.physics.reset(this.physics.state.mode);
    this.slalom.reset();
    this.slalom.setEnabled(this.gameMode === 'slalom');
    this.bumpCooldown = 0;
    this.prevRiderX = this.physics.state.position.x;
    this.prevRiderZ = this.physics.state.position.z;
    this.trailSystem.reset(this.prevRiderX, this.prevRiderZ);
    this.spraySystem.reset();
    this.cameraRig.snapToRider(this.physics.state);
    this.hud.setPhase('playing');
  }

  private restartRun(): void {
    this.startRun();
  }

  private fixedUpdate(dt: number): void {
    const actions = this.input.consumeExtraActions();
    if (actions.toggleCamera) {
      this.cameraRig.toggleMode();
    }
    if (actions.toggleGui) {
      this.debugGui.toggle();
    }

    const inputState = this.input.consumeInput();

    if (this.phase === 'menu') {
      if (inputState.toggleMode) {
        const next: RidingMode = this.physics.state.mode === 'ski' ? 'snowboard' : 'ski';
        this.selectMode(next);
      }
      if (inputState.jump) {
        this.audio.unlock();
        this.startRun();
      }
      return;
    }

    if (this.phase === 'finished') {
      if (inputState.reset) {
        this.restartRun();
      }
      return;
    }

    const prevZ = this.physics.state.position.z;
    this.physics.step(dt, inputState, true);

    if (inputState.reset) {
      this.slalom.reset();
      this.bumpCooldown = 0;
      this.prevRiderX = this.physics.state.position.x;
      this.prevRiderZ = this.physics.state.position.z;
      this.trailSystem.reset(this.prevRiderX, this.prevRiderZ);
      this.spraySystem.reset();
      return;
    }

    // Off-piste obstacle bump check with brief cooldown
    if (this.bumpCooldown > 0) {
      this.bumpCooldown = Math.max(0, this.bumpCooldown - dt);
    } else if (this.physics.state.grounded) {
      const hit = this.scenery.checkCollision(this.physics.state.position);
      if (hit) {
        this.physics.applyObstacleBump(hit.pushX, hit.pushZ, hit.severity);
        this.audio.playObstacleBump(hit.severity);
        this.bumpCooldown = 0.6;
      }
    }

    // Slalom gate pass/miss check
    if (this.slalom.state.enabled) {
      const result = this.slalom.update(
        prevZ,
        this.physics.state.position.z,
        this.physics.state.position.x,
        this.physics.state.elapsedTime,
      );
      if (result === 'pass') {
        this.audio.playGatePass();
        this.hud.showSlalomFeedback('pass', this.slalom.state.lastEvent?.gateNumber ?? 1);
      } else if (result === 'miss') {
        this.audio.playGateMiss();
        this.hud.showSlalomFeedback('miss', this.slalom.state.lastEvent?.gateNumber ?? 1);
      }
    }

    if (this.physics.state.position.z <= -WORLD_CONFIG.runLength) {
      this.phase = 'finished';
      this.input.setPlaying(false);
      this.hud.showFinish(this.physics.state, this.slalom.state);
      this.hud.setPhase('finished');
    }
  }

  private render(frameDt: number): void {
    const s = this.physics.state;
    const normal = this.physics.currentSample.normal;

    if (this.phase === 'playing') {
      if (this.physics.consumeJumpEvent()) {
        this.audio.playJump();
      }

      const landingImpact = this.physics.consumeLandingImpact();
      if (landingImpact > 0.14) {
        this.trailSystem.stampLanding(s.position.x, s.position.z, landingImpact);
        this.spraySystem.emitLandingBurst(s.position, normal, landingImpact);
        this.audio.playLanding(landingImpact);
      }

      this.trailSystem.update(s, this.prevRiderX, this.prevRiderZ);
      this.spraySystem.emitFromRider(s, normal, frameDt);
      this.prevRiderX = s.position.x;
      this.prevRiderZ = s.position.z;
    }

    this.spraySystem.update(frameDt);
    this.audio.update(s, this.phase);

    this.terrain.update(s.position.z);
    this.scenery.update(s.position.z);
    this.riderMesh.sync(s, normal, frameDt);
    this.cameraRig.update(
      this.renderer.camera,
      s,
      this.riderMesh,
      this.phase,
      this.tuning,
      frameDt,
    );
    this.renderer.updateFollowTargets(s.position);
    this.renderer.render();

    if (this.phase === 'playing') {
      const nextGate = this.slalom.getNextGateInfo(s.position);
      this.hud.updateTelemetry(s, this.cameraRig.mode, this.slalom.state, nextGate, frameDt);
      this.hud.setControllerStatus(
        this.remoteStatus.connected,
        this.remoteStatus.rttMs,
        this.input.isGamepadConnected(),
      );
    }
  }

  private async initNetworkAndRemote(): Promise<void> {
    // Prefer local Vite WebSocket relay when /api/network-info responds (npm run dev)
    try {
      const res = await fetch('/api/network-info', { cache: 'no-store' });
      const ct = res.headers.get('content-type') ?? '';
      if (res.ok && ct.includes('application/json')) {
        const info = (await res.json()) as NetworkInfo;
        if (info.controllerUrl) {
          this.remoteClient.startWebSocket();
          this.hud.setNetworkInfo(info);
          return;
        }
      }
    } catch {
      // Static web host (GitHub Pages): fall back to peer-to-peer WebRTC
    }

    this.hud.setNetworkInfo(null);
    try {
      const peerId = await this.remoteClient.startWebRtc();
      const url = new URL(`controller.html?peer=${encodeURIComponent(peerId)}`, window.location.href).toString();
      this.hud.setControllerQr(url, 'Mode Web P2P (WebRTC) · Scannez avec l’iPhone');
    } catch {
      this.hud.setControllerMessage('Manette iPhone indisponible hors réseau');
    }
  }

  private readonly handleFirstGesture = (): void => {
    this.audio.unlock();
  };

  private readonly handleGlobalKey = (e: KeyboardEvent): void => {
    this.audio.unlock();
    if (this.phase === 'menu' && e.key === 'Enter') {
      this.startRun();
    }
  };

  private readonly handleResize = (): void => {
    this.renderer.resize();
  };

  dispose(): void {
    this.loop.stop();
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleGlobalKey);
    window.removeEventListener('pointerdown', this.handleFirstGesture);
    this.debugGui.dispose();
    this.remoteClient.dispose();
    this.input.dispose();
    this.audio.dispose();
    this.trailSystem.dispose();
    this.spraySystem.dispose();
    this.scenery.dispose();
    this.jumpFeatures.dispose();
    this.slalom.dispose();
    this.terrain.dispose();
    this.riderMesh.dispose();
    this.renderer.dispose();
  }
}
