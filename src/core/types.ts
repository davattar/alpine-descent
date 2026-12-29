import type * as THREE from 'three';

export type RidingMode = 'ski' | 'snowboard';
export type GameMode = 'freeride' | 'slalom';
export type PisteId = 'green' | 'red' | 'black';
export type GamePhase = 'menu' | 'playing' | 'finished';
export type CameraMode = 'tps' | 'fpv';

export interface KickerDef {
  id: number;
  x: number;
  zLip: number;
  yaw: number;
  length: number;
  width: number;
  height: number;
  landingDist: number;
}

export interface PistePreset {
  id: PisteId;
  name: string;
  label: string;
  description: string;
  badgeColor: string;
  markerTipColor: string;
  startAltitude: number;
  baseGrade: number;
  wallDrop1: number;
  wallDrop2: number;
  halfWidthBase: number;
  curveAmp: number;
  rollerAmp: number;
  kickerCount: number;
  kickerHeight: number;
  kickerLength: number;
  kickerWidth: number;
  landingDist: number;
}

export interface InputState {
  steer: number;
  lean: number;
  brake: number;
  jump: boolean;
  toggleMode: boolean;
  reset: boolean;
}

export interface ExtraActions {
  toggleCamera: boolean;
  toggleGui: boolean;
}

export interface TerrainSample {
  height: number;
  normal: THREE.Vector3;
  slopeAngle: number;
  pisteFactor: number;
  pisteCenterX: number;
  pisteHalfWidth: number;
}

export interface RiderState {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  heading: number;
  speed: number;
  speedKmh: number;
  edgeAngle: number;
  pitchLean: number;
  grounded: boolean;
  airborneTime: number;
  verticalDrop: number;
  distanceTraveled: number;
  elapsedTime: number;
  maxSpeedKmh: number;
  mode: RidingMode;
  carvingFactor: number;
  skidFactor: number;
  landingImpact: number;
  // Phase 2 dynamics & articulation telemetry
  slipAngle: number;
  boardYawSlip: number;
  snowplowFactor: number;
  airPitch: number;
  airYawOffset: number;
  compression: number;
  stumbleTimer: number;
  stumbleIntensity: number;
  carveGForce: number;
  onPisteFactor: number;
  pendingLandingImpact: number;
  jumpDistance: number;
  lastJumpDistance: number;
  lastJumpDisplayTimer: number;
}

export interface TuningConfig {
  gravity: number;
  airDrag: number;
  snowFriction: number;
  carvingGrip: number;
  skidDrag: number;
  fogDensity: number;
  baseFov: number;
  maxFov: number;
  gyroSensitivity: number;
}

export interface NetworkInfo {
  ip: string;
  port: number;
  protocol: string;
  gameUrl: string;
  controllerUrl: string;
  wsUrl: string;
}

export interface SlalomGateEvent {
  type: 'pass' | 'miss';
  gateNumber: number;
  penaltyDelta: number;
  timestamp: number;
}

export interface SlalomState {
  enabled: boolean;
  totalGates: number;
  passedGates: number;
  missedGates: number;
  penaltySeconds: number;
  nextGateIndex: number;
  lastEvent: SlalomGateEvent | null;
}

export interface NextGateInfo {
  distance: number;
  lateralOffset: number;
  color: 'red' | 'blue';
  gateNumber: number;
}
