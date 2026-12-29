import * as THREE from 'three';
import type { KickerDef, PisteId, PistePreset, TerrainSample } from '../core/types';
import { fbm2D, noise2D, ridged2D } from './noise';

export interface PisteProfile {
  centerX: number;
  halfWidth: number;
}

export const PISTE_PRESETS: Record<PisteId, PistePreset> = {
  green: {
    id: 'green',
    name: 'Vallée Blanche',
    label: 'Verte',
    description: 'Pente douce, large boulevard damé & 4 petits tremplins.',
    badgeColor: '#22c55e',
    markerTipColor: '#22c55e',
    startAltitude: 2450,
    baseGrade: 0.2,
    wallDrop1: 22,
    wallDrop2: 16,
    halfWidthBase: 32,
    curveAmp: 0.62,
    rollerAmp: 0.55,
    kickerCount: 4,
    kickerHeight: 1.55,
    kickerLength: 12,
    kickerWidth: 9.5,
    landingDist: 14,
  },
  red: {
    id: 'red',
    name: 'Aiguille Rouge',
    label: 'Rouge',
    description: 'Pente soutenue, ruptures de pente & 8 tremplins alpins.',
    badgeColor: '#ef4444',
    markerTipColor: '#ef4444',
    startAltitude: 2850,
    baseGrade: 0.3,
    wallDrop1: 56,
    wallDrop2: 38,
    halfWidthBase: 24,
    curveAmp: 1.0,
    rollerAmp: 0.95,
    kickerCount: 8,
    kickerHeight: 2.55,
    kickerLength: 15,
    kickerWidth: 9.5,
    landingDist: 22,
  },
  black: {
    id: 'black',
    name: 'Le Mur Noir',
    label: 'Noire',
    description: 'Couloir raide, dévers techniques & 11 tremplins Big Air.',
    badgeColor: '#181e29',
    markerTipColor: '#141923',
    startAltitude: 3200,
    baseGrade: 0.41,
    wallDrop1: 90,
    wallDrop2: 64,
    halfWidthBase: 18,
    curveAmp: 1.26,
    rollerAmp: 1.2,
    kickerCount: 11,
    kickerHeight: 3.7,
    kickerLength: 18,
    kickerWidth: 10.5,
    landingDist: 32,
  },
};

let activePiste: PistePreset = PISTE_PRESETS.red;
let activeKickers: KickerDef[] = [];

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Defines the meandering alpine piste centerline and groomed width along -Z.
 * Starts perfectly centered at (0, 0) so spawn and initial sightlines are clean.
 */
export function getPisteProfile(z: number): PisteProfile {
  const p = activePiste;
  const d = Math.max(0, -z);
  const startRamp = smoothstep(0, 160, d);
  const centerX =
    startRamp *
    p.curveAmp *
    (Math.sin(d * 0.0042) * 44 +
      Math.sin(d * 0.0098 + 1.1) * 24 +
      Math.cos(d * 0.0021 - 0.5) * 18);

  const halfWidth =
    p.halfWidthBase +
    Math.sin(d * 0.0065 + 0.4) * 3.0 +
    Math.cos(d * 0.015) * 1.2;

  return { centerX, halfWidth };
}

function buildKickersForActivePiste(): KickerDef[] {
  const p = activePiste;
  const list: KickerDef[] = [];
  if (p.kickerCount <= 0) return list;

  const firstZ = p.id === 'green' ? -135 : p.id === 'black' ? -105 : -110;
  const lastZ = -3280;
  const step = p.kickerCount > 1 ? (firstZ - lastZ) / (p.kickerCount - 1) : 0;
  const lateralPattern = [0, 0.24, -0.24, 0, -0.22, 0.22];

  for (let i = 0; i < p.kickerCount; i++) {
    const zLip = firstZ - i * step;
    const prof = getPisteProfile(zLip);
    const profAhead = getPisteProfile(zLip - 20);
    const dx = profAhead.centerX - prof.centerX;
    // yaw = 0 faces straight downhill (-Z); positive yaw turns toward +X
    const yaw = Math.atan2(dx, 20);
    const offset = lateralPattern[i % lateralPattern.length] * prof.halfWidth;
    const x = prof.centerX + offset;

    // Subtle size variety so each kicker feels handcrafted
    const sizeVar = i === 0 ? 1.0 : 0.88 + ((i * 37) % 100) / 360;
    list.push({
      id: i,
      x,
      zLip,
      yaw,
      length: p.kickerLength * (0.94 + (sizeVar - 0.88) * 0.35),
      width: p.kickerWidth,
      height: p.kickerHeight * sizeVar,
      landingDist: p.landingDist * sizeVar,
    });
  }

  return list;
}

export function getActivePiste(): PistePreset {
  return activePiste;
}

export function setActivePiste(id: PisteId): PistePreset {
  activePiste = PISTE_PRESETS[id];
  activeKickers = buildKickersForActivePiste();
  return activePiste;
}

export function getActiveKickers(): readonly KickerDef[] {
  return activeKickers;
}

/**
 * Returns the kicker if the segment (prevX, prevZ) -> (currX, currZ) crosses its takeoff lip
 * (lz transitions from >= 0 to < 0) inside the usable ramp deck.
 */
export function findCrossedKickerLip(
  prevX: number,
  prevZ: number,
  currX: number,
  currZ: number,
): KickerDef | null {
  for (let i = 0; i < activeKickers.length; i++) {
    const k = activeKickers[i];
    const cosY = Math.cos(k.yaw);
    const sinY = Math.sin(k.yaw);

    const pdx = prevX - k.x;
    const pdz = prevZ - k.zLip;
    const prevLz = -pdx * sinY + pdz * cosY;

    const cdx = currX - k.x;
    const cdz = currZ - k.zLip;
    const currLz = -cdx * sinY + cdz * cosY;
    const currLx = cdx * cosY + cdz * sinY;

    if (prevLz >= -0.05 && currLz < 0 && Math.abs(currLx) <= k.width * 0.5 + 0.6) {
      return k;
    }
  }
  return null;
}

// Initialize default piste kickers immediately on module load
activeKickers = buildKickersForActivePiste();

/**
 * Macro elevation profile with C1 continuity across z = 0 for all three pistes.
 */
export function getBaseElevation(z: number): number {
  const p = activePiste;
  const startSlope = Math.max(0.08, p.baseGrade - p.rollerAmp * (14 * 0.004 + 5 * 0.009));

  if (z >= 0) {
    return p.startAltitude + z * startSlope;
  }

  const d = -z;
  let y = p.startAltitude - d * p.baseGrade;

  // Realistic monotonic steep alpine pitches (walls & transitions)
  y -= smoothstep(500, 1200, d) * p.wallDrop1;
  y -= smoothstep(1800, 2500, d) * p.wallDrop2;

  // Smooth long-wavelength alpine undulations (vanish cleanly at d = 0)
  const finishEase = 1 - smoothstep(3250, 3600, d);
  y += finishEase * p.rollerAmp * (Math.sin(d * 0.004) * 14 + Math.sin(d * 0.009) * 5);

  const runoutLift = Math.min(28, p.baseGrade * 95);
  y += smoothstep(3300, 3650, d) * runoutLift;

  return y;
}

/**
 * Analytical sculpted snowpark kicker height at world (x, z).
 * Fast Z-interval early-out makes non-kicker queries virtually free.
 */
export function getKickerLiftAt(x: number, z: number): number {
  let maxLift = 0;

  for (let i = 0; i < activeKickers.length; i++) {
    const k = activeKickers[i];
    if (z < k.zLip - 4.0 || z > k.zLip + k.length + 3.0) continue;

    const dx = x - k.x;
    const dz = z - k.zLip;

    // Transform into kicker local frame where forward downhill is -Z (lz > 0 = uphill approach)
    const cosY = Math.cos(k.yaw);
    const sinY = Math.sin(k.yaw);
    const lx = dx * cosY + dz * sinY;
    const lz = -dx * sinY + dz * cosY;

    const halfDeck = k.width * 0.42;
    const halfTotal = k.width * 0.5 + 2.4;
    const absLx = Math.abs(lx);
    if (absLx > halfTotal || lz > k.length || lz < -2.2) continue;

    const latMask = 1 - smoothstep(halfDeck, halfTotal, absLx);
    let longProfile = 0;
    if (lz >= 0) {
      // Smooth concave launch curve: zero entry bump, crisp upward lip angle
      const t = 1 - lz / k.length;
      longProfile = t * t * (0.68 + 0.32 * t);
    } else {
      // Crisp drop-off backface past lip for clean airborne takeoff
      longProfile = smoothstep(-2.2, 0, lz);
    }

    const lift = k.height * latMask * longProfile;
    if (lift > maxLift) maxLift = lift;
  }

  return maxLift;
}

/**
 * Returns the exact terrain height (in meters) at world coordinate (x, z).
 * Smooth groomed snow with natural long rollers, banked edges, and sculpted kickers.
 */
export function getHeightAt(x: number, z: number): number {
  const p = activePiste;
  const { centerX, halfWidth } = getPisteProfile(z);
  const base = getBaseElevation(z);
  const dx = x - centerX;
  const absDx = Math.abs(dx);

  const distNorm = absDx / halfWidth;
  const pisteMask = 1 - smoothstep(0.75, 1.35, distNorm);

  const d = Math.max(0, -z);
  const rollerWave =
    p.rollerAmp * (Math.sin(d * 0.032 + 0.3) * 1.15 + Math.sin(d * 0.068 - 0.8) * 0.42);
  const crossCamber = Math.min(absDx * absDx * 0.0026, 3.6);

  const pisteDetail =
    fbm2D(x * 0.016, z * 0.016, 2) * 0.38 +
    noise2D(x * 0.055, z * 0.055) * 0.06;

  const startFlat = smoothstep(0, 65, d);
  const kickerLift = getKickerLiftAt(x, z);
  const groomedHeight =
    base + startFlat * (rollerWave + pisteDetail * 0.65) + crossCamber * 0.42 + kickerLift;

  const shoulderMask = smoothstep(0.82, 1.8, distNorm);
  const shoulderNoise =
    fbm2D(x * 0.022 + 3.1, z * 0.022 - 1.7, 4) * 4.5 +
    noise2D(x * 0.07, z * 0.07) * 0.55;

  const wallStart = halfWidth + 24;
  const wallDist = Math.max(0, absDx - wallStart);
  const wallLift =
    Math.pow(Math.min(wallDist, 220) * 0.015, 1.35) * 18 +
    wallDist * 0.26;
  const cliffRidges =
    smoothstep(wallStart, wallStart + 85, absDx) *
    (ridged2D(x * 0.0075 + 7.2, z * 0.0075 + 2.4, 4) * 44 +
      fbm2D(x * 0.022, z * 0.022, 3) * 8);

  const sideBias = dx > 0 ? 1.08 : 0.92;
  const offPisteDelta =
    shoulderMask * (shoulderNoise * 0.75 + 1.0) +
    (wallLift + cliffRidges) * sideBias * (0.9 + 0.2 * Math.sin(z * 0.0031 + (dx > 0 ? 0.5 : 2.1)));

  return groomedHeight + offPisteDelta * (1 - pisteMask * 0.96);
}

/**
 * Computes exact height, surface normal, slope angle, and piste factor at (x, z).
 */
export function sampleTerrain(
  x: number,
  z: number,
  targetNormal?: THREE.Vector3,
): TerrainSample {
  const eps = 0.35;
  const height = getHeightAt(x, z);
  const hL = getHeightAt(x - eps, z);
  const hR = getHeightAt(x + eps, z);
  const hD = getHeightAt(x, z - eps);
  const hU = getHeightAt(x, z + eps);

  const normal = targetNormal ?? new THREE.Vector3();
  normal.set((hL - hR) / (2 * eps), 1, (hD - hU) / (2 * eps)).normalize();

  const slopeAngle = Math.acos(Math.min(1, Math.max(0, normal.y)));
  const { centerX, halfWidth } = getPisteProfile(z);
  const distNorm = Math.abs(x - centerX) / halfWidth;
  const pisteFactor = 1 - smoothstep(0.78, 1.28, distNorm);

  return {
    height,
    normal,
    slopeAngle,
    pisteFactor,
    pisteCenterX: centerX,
    pisteHalfWidth: halfWidth,
  };
}
