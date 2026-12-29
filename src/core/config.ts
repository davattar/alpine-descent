import type { TuningConfig } from './types';

export const WORLD_CONFIG = {
  startAltitude: 2850,
  runLength: 3600,
  fixedDt: 1 / 120,
  maxFrameDt: 0.05,
  chunkLength: 120,
  chunkWidth: 460,
  chunkSegX: 150,
  chunkSegZ: 64,
  chunksBehind: 1,
  chunksAhead: 6,
} as const;

export const DEFAULT_TUNING: TuningConfig = {
  gravity: 9.81,
  airDrag: 0.0042,
  snowFriction: 0.022,
  carvingGrip: 14,
  skidDrag: 4.5,
  fogDensity: 0.0019,
  baseFov: 58,
  maxFov: 74,
  gyroSensitivity: 1.0,
};
