import * as THREE from 'three';
import { WORLD_CONFIG } from '../core/config';
import type { InputState, RiderState, RidingMode, TerrainSample, TuningConfig } from '../core/types';
import { findCrossedKickerLip, sampleTerrain } from '../world/TerrainMath';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Deterministic alpine descent physics (120 Hz fixed timestep):
 * - Slope-projected gravity along exact local terrain normal
 * - 2nd-order edge-to-edge inertia (snappy skis vs fluid snowboard)
 * - Clear distinction between carving (sidecut radius, speed preservation)
 *   and skidding/braking (lateral drift, snowplow/transverse board kick, high drag)
 * - Jumps, mid-air pitch/yaw control, landing absorption & temporary stumble recovery
 */
export class RiderPhysics {
  readonly state: RiderState;
  readonly tuning: TuningConfig;
  readonly currentSample: TerrainSample;

  private startY: number = WORLD_CONFIG.startAltitude;
  private edgeVelocity = 0;
  private pendingJump = false;
  private takeoffX = 0;
  private takeoffZ = 0;

  private readonly gVec = new THREE.Vector3();
  private readonly gTan = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly prevPos = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly tmpNormal = new THREE.Vector3();

  constructor(tuning: TuningConfig) {
    this.tuning = tuning;
    const sample = sampleTerrain(0, 0, this.tmpNormal);
    this.startY = sample.height;
    this.currentSample = {
      ...sample,
      normal: sample.normal.clone(),
    };

    this.state = {
      position: new THREE.Vector3(0, sample.height, 0),
      velocity: new THREE.Vector3(0, 0, -4.5),
      heading: 0,
      speed: 4.5,
      speedKmh: 4.5 * 3.6,
      edgeAngle: 0,
      pitchLean: 0,
      grounded: true,
      airborneTime: 0,
      verticalDrop: 0,
      distanceTraveled: 0,
      elapsedTime: 0,
      maxSpeedKmh: 0,
      mode: 'ski',
      carvingFactor: 0,
      skidFactor: 0,
      landingImpact: 0,
      slipAngle: 0,
      boardYawSlip: 0,
      snowplowFactor: 0,
      airPitch: 0,
      airYawOffset: 0,
      compression: 0,
      stumbleTimer: 0,
      stumbleIntensity: 0,
      carveGForce: 0,
      onPisteFactor: sample.pisteFactor,
      pendingLandingImpact: 0,
      jumpDistance: 0,
      lastJumpDistance: 0,
      lastJumpDisplayTimer: 0,
    };
  }

  /** Reads and clears the peak landing impact accumulated since the last render frame. */
  consumeLandingImpact(): number {
    const impact = this.state.pendingLandingImpact;
    this.state.pendingLandingImpact = 0;
    return impact;
  }

  /** Reads and clears a jump takeoff event since the last render frame. */
  consumeJumpEvent(): boolean {
    const jumped = this.pendingJump;
    this.pendingJump = false;
    return jumped;
  }

  /** Applies a soft glancing deflection when clipping an off-piste tree or boulder. */
  applyObstacleBump(pushX: number, pushZ: number, severity: number): void {
    const s = this.state;
    const mag = Math.hypot(pushX, pushZ);
    const nx = mag > 1e-4 ? pushX / mag : 0;
    const nz = mag > 1e-4 ? pushZ / mag : -1;
    const clampedSev = clamp(severity, 0.2, 1.0);

    s.position.x += nx * (0.45 + clampedSev * 0.45);
    s.position.z += nz * (0.25 + clampedSev * 0.25);

    const speedKeep = 1 - (0.25 + clampedSev * 0.2);
    s.velocity.x = s.velocity.x * speedKeep + nx * (2.5 + clampedSev * 2.5);
    s.velocity.z = s.velocity.z * speedKeep + nz * (1.2 + clampedSev * 1.4);

    s.stumbleTimer = Math.max(s.stumbleTimer, 0.55 + clampedSev * 0.35);
    s.stumbleIntensity = Math.max(s.stumbleIntensity, 0.48 + clampedSev * 0.42);
    s.compression = Math.max(s.compression, 0.55);
  }

  reset(mode?: RidingMode): void {
    const nextMode = mode ?? this.state.mode;
    const sample = sampleTerrain(0, 0, this.currentSample.normal);
    this.startY = sample.height;
    this.currentSample.height = sample.height;
    this.currentSample.slopeAngle = sample.slopeAngle;
    this.currentSample.pisteFactor = sample.pisteFactor;
    this.currentSample.pisteCenterX = sample.pisteCenterX;
    this.currentSample.pisteHalfWidth = sample.pisteHalfWidth;

    this.edgeVelocity = 0;
    this.pendingJump = false;
    this.takeoffX = 0;
    this.takeoffZ = 0;

    const s = this.state;
    s.mode = nextMode;
    s.position.set(0, sample.height, 0);
    s.heading = 0;
    this.forward.set(0, 0, -1);
    this.projectOntoPlane(this.forward, sample.normal).normalize();
    s.velocity.copy(this.forward).multiplyScalar(4.8);
    s.speed = 4.8;
    s.speedKmh = 4.8 * 3.6;
    s.edgeAngle = 0;
    s.pitchLean = 0;
    s.grounded = true;
    s.airborneTime = 0;
    s.verticalDrop = 0;
    s.distanceTraveled = 0;
    s.elapsedTime = 0;
    s.maxSpeedKmh = 0;
    s.carvingFactor = 0;
    s.skidFactor = 0;
    s.landingImpact = 0;
    s.slipAngle = 0;
    s.boardYawSlip = 0;
    s.snowplowFactor = 0;
    s.airPitch = 0;
    s.airYawOffset = 0;
    s.compression = 0;
    s.stumbleTimer = 0;
    s.stumbleIntensity = 0;
    s.carveGForce = 0;
    s.onPisteFactor = sample.pisteFactor;
    s.jumpDistance = 0;
    s.lastJumpDistance = 0;
    s.lastJumpDisplayTimer = 0;
    s.pendingLandingImpact = 0;
  }

  step(dt: number, input: InputState, trackTimer = true): void {
    if (input.toggleMode) {
      this.state.mode = this.state.mode === 'ski' ? 'snowboard' : 'ski';
      this.edgeVelocity *= 0.4;
      this.state.snowplowFactor = 0;
    }
    if (input.reset) {
      this.reset();
      return;
    }

    const s = this.state;
    const sample = sampleTerrain(s.position.x, s.position.z, this.currentSample.normal);
    this.currentSample.height = sample.height;
    this.currentSample.slopeAngle = sample.slopeAngle;
    this.currentSample.pisteFactor = sample.pisteFactor;
    this.currentSample.pisteCenterX = sample.pisteCenterX;
    this.currentSample.pisteHalfWidth = sample.pisteHalfWidth;
    s.onPisteFactor = sample.pisteFactor;
    s.jumpDistance = 0;
    s.lastJumpDistance = 0;
    s.lastJumpDisplayTimer = 0;

    const normal = this.currentSample.normal;
    this.prevPos.copy(s.position);

    s.landingImpact = Math.max(0, s.landingImpact - dt * 2.5);
    s.lastJumpDisplayTimer = Math.max(0, s.lastJumpDisplayTimer - dt);

    if (s.stumbleTimer > 0) {
      s.stumbleTimer = Math.max(0, s.stumbleTimer - dt);
      s.stumbleIntensity = Math.min(1, s.stumbleTimer * 1.15);
    } else {
      s.stumbleIntensity = Math.max(0, s.stumbleIntensity - dt * 3.5);
    }

    const isSki = s.mode === 'ski';
    const steerAuthority = s.stumbleTimer > 0 ? 0.58 : 1.0;

    // 2nd-order spring-damper for authentic edge-to-edge inertia
    const maxEdge = isSki ? 0.98 : 0.90;
    const stiffness = isSki ? 68 : 38;
    const damping = isSki ? 13.5 : 10.0;
    const edgeTarget = clamp(input.steer, -1, 1) * maxEdge * steerAuthority;
    const edgeAccel = (edgeTarget - s.edgeAngle) * stiffness - this.edgeVelocity * damping;
    this.edgeVelocity += edgeAccel * dt;
    s.edgeAngle = clamp(s.edgeAngle + this.edgeVelocity * dt, -maxEdge, maxEdge);

    // Weight transfer forward (schuss) / backward (braking & speed check)
    const pitchTarget = input.brake > 0.08 ? -0.72 * input.brake : clamp(input.lean, -1, 1);
    s.pitchLean += (pitchTarget - s.pitchLean) * (1 - Math.exp(-8.5 * dt));

    if (trackTimer) {
      s.elapsedTime += dt;
    }

    if (s.grounded) {
      // Decay mid-air orientations smoothly on snow
      s.airPitch *= Math.exp(-12 * dt);
      s.airYawOffset *= Math.exp(-10 * dt);

      // Slope-projected gravity
      this.gVec.set(0, -this.tuning.gravity, 0);
      const gDotN = this.gVec.dot(normal);
      this.gTan.copy(this.gVec).addScaledVector(normal, -gDotN);

      // Tangent frame aligned with current heading
      this.forward.set(Math.sin(s.heading), 0, -Math.cos(s.heading));
      this.projectOntoPlane(this.forward, normal).normalize();
      this.right.crossVectors(this.forward, normal).normalize();

      // Current forward/lateral velocity before turn
      const vFwdPre = s.velocity.dot(this.forward);
      const vLatPre = s.velocity.dot(this.right);
      const absEdge = Math.abs(s.edgeAngle);

      // Weight forward sharpens carving engagement slightly
      const forwardBias = s.pitchLean > 0 ? 1 + s.pitchLean * 0.15 : 1.0;

      // Sidecut geometry turn rate (carving feels distinctly tighter on skis, sweeping on snowboard)
      const sidecutRadius = isSki ? 13.5 : 18.0;
      const carveTurnSpeed = clamp(Math.abs(vFwdPre), 2.5, 36);
      const rawSidecutTurn =
        Math.sign(s.edgeAngle) * (Math.tan(absEdge * 0.92) / sidecutRadius) * carveTurnSpeed * forwardBias;

      // Soft cap prevents spinouts at extreme speeds
      const maxTurnRate = isSki ? 2.25 : 1.72;
      const brakeTurnBoost = 1 + input.brake * (isSki ? 0.25 : 0.42);
      const turnRate = clamp(rawSidecutTurn * brakeTurnBoost, -maxTurnRate, maxTurnRate);

      s.heading = clamp(s.heading + turnRate * dt, -1.42, 1.42);

      // Recompute tangent basis after turn
      this.forward.set(Math.sin(s.heading), 0, -Math.cos(s.heading));
      this.projectOntoPlane(this.forward, normal).normalize();
      this.right.crossVectors(this.forward, normal).normalize();

      // Decompose velocity into updated basis
      let vFwd = s.velocity.dot(this.forward);
      let vLat = s.velocity.dot(this.right);

      // Add slope gravity
      vFwd += this.gTan.dot(this.forward) * dt;
      vLat += this.gTan.dot(this.right) * dt;

      // Compute slip angle and high-speed edge overload
      s.slipAngle = Math.atan2(vLat, Math.max(0.5, Math.abs(vFwd)));
      const gripThreshold = (isSki ? 30 : 23) * (0.75 + sample.pisteFactor * 0.3);
      const edgeOverload = clamp((absEdge * Math.abs(vFwd) - gripThreshold) / 14, 0, 1);

      // Determine skid vs carve regime
      const brakeFactor = clamp(input.brake, 0, 1);
      const lateralSlipNorm = clamp((Math.abs(vLat) - 1.4) / 6.0, 0, 1);
      const rawSkid = clamp(
        brakeFactor * (0.55 + Math.min(1, s.speed / 14) * 0.45) +
          lateralSlipNorm * (isSki ? 0.65 : 0.88) +
          edgeOverload * (isSki ? 0.42 : 0.62) +
          s.stumbleIntensity * 0.35,
        0,
        1,
      );
      s.skidFactor += (rawSkid - s.skidFactor) * (1 - Math.exp(-10 * dt));

      const rawCarve =
        absEdge > 0.08
          ? clamp((absEdge / 0.85) * (1 - s.skidFactor * 0.82) * clamp(s.speed / 8, 0, 1), 0, 1)
          : 0;
      s.carvingFactor += (rawCarve - s.carvingFactor) * (1 - Math.exp(-10 * dt));

      // Ski snowplow vs hockey stop; snowboard transverse skid kick
      if (isSki) {
        const speedKmhNow = Math.hypot(vFwd, vLat) * 3.6;
        const plowTarget =
          brakeFactor > 0.08 ? brakeFactor * clamp(1 - (speedKmhNow - 32) / 28, 0.05, 1) : 0;
        s.snowplowFactor += (plowTarget - s.snowplowFactor) * (1 - Math.exp(-9 * dt));

        const slipDir = Math.abs(s.edgeAngle) > 0.08 ? Math.sign(s.edgeAngle) : Math.sign(vLatPre || 1);
        const skiSkidYawTarget =
          brakeFactor * (1 - s.snowplowFactor * 0.7) * slipDir * 0.44 +
          edgeOverload * Math.sign(s.edgeAngle) * 0.2;
        s.boardYawSlip += (skiSkidYawTarget - s.boardYawSlip) * (1 - Math.exp(-8 * dt));
      } else {
        s.snowplowFactor = 0;
        const slipDir = Math.abs(s.edgeAngle) > 0.08 ? Math.sign(s.edgeAngle) : Math.sign(vLatPre || 1);
        const boardSkidYawTarget =
          brakeFactor * slipDir * 0.82 +
          edgeOverload * Math.sign(s.edgeAngle) * 0.34;
        s.boardYawSlip += (boardSkidYawTarget - s.boardYawSlip) * (1 - Math.exp(-6.5 * dt));
      }

      // Lateral grip: strong when carving, loosened when skidding/braking
      const gripBase = this.tuning.carvingGrip * (isSki ? 1.25 : 0.92) * forwardBias;
      const effectiveGrip =
        gripBase *
        (1 - brakeFactor * (isSki ? 0.52 : 0.65)) *
        (1 - edgeOverload * 0.35) *
        (0.72 + sample.pisteFactor * 0.28);

      const dampLat = Math.exp(-effectiveGrip * dt);
      const lostLat = vLat * (1 - dampLat);
      vLat *= dampLat;

      // True carving energy transfer: clean edge redirects ~28% of lateral force along the arc
      vFwd += Math.abs(lostLat) * (0.28 * s.carvingFactor);

      // Aerodynamic drag (tucking reduces drag ~32%)
      const tuckFactor = s.pitchLean > 0.25 ? 0.68 : 1.0;
      const airDecel = this.tuning.airDrag * tuckFactor * vFwd * Math.abs(vFwd);

      // Snow friction (slightly higher in off-piste powder)
      const powderPenalty = (1 - sample.pisteFactor) * 0.028;
      const snowDecel =
        (this.tuning.snowFriction + powderPenalty) * this.tuning.gravity * (1 - absEdge * 0.14);

      // Minimal edge scrub during pure carve, strong drag during skid/braking
      const edgeScrub = absEdge * absEdge * (isSki ? 0.28 : 0.38) * (1 - s.carvingFactor * 0.55) * Math.min(1, Math.abs(vFwd) / 12);
      const skidDecel =
        s.skidFactor *
        this.tuning.skidDrag *
        (isSki ? 0.96 : 1.18) *
        (0.35 + 0.65 * brakeFactor) *
        (0.6 + Math.abs(vFwd) / 22);
      const stumbleDecel = s.stumbleIntensity * 2.8;

      if (vFwd > 0) {
        vFwd = Math.max(0, vFwd - (airDecel + snowDecel + edgeScrub + skidDecel + stumbleDecel) * dt);
      } else {
        vFwd = Math.min(0, vFwd + (snowDecel + skidDecel) * dt);
      }

      // Soft speed cap (~148 km/h)
      vFwd = clamp(vFwd, 0, 41.2);

      s.velocity
        .copy(this.forward)
        .multiplyScalar(vFwd)
        .addScaledVector(this.right, vLat);

      // Lateral G load for smooth knee flexion
      s.carveGForce = clamp((s.speed * Math.abs(turnRate)) / this.tuning.gravity, 0, 2.5);
      const targetComp = clamp(s.carveGForce * 0.22 + (s.pitchLean > 0 ? s.pitchLean * 0.12 : 0), 0, 1);
      const compRate = s.compression > targetComp ? 5.2 : 9.0;
      s.compression += (targetComp - s.compression) * (1 - Math.exp(-compRate * dt));

      // Jump impulse (Space adds extra pop, especially powerful at kicker lip)
      if (input.jump && s.stumbleTimer <= 0.1) {
        s.velocity.addScaledVector(normal, 0.38 * 6.8);
        s.velocity.addScaledVector(this.up, 0.62 * 6.8);
        s.grounded = false;
        s.airborneTime = 0;
        this.takeoffX = s.position.x;
        this.takeoffZ = s.position.z;
        s.jumpDistance = 0;
        s.compression = Math.max(0, s.compression - 0.15);
        this.pendingJump = true;
      }

      // Advance position
      const stepPrevX = s.position.x;
      const stepPrevZ = s.position.z;
      const stepPrevVelY = s.velocity.y;
      s.position.addScaledVector(s.velocity, dt);

      // Guaranteed crisp Big Air launch when crossing a sculpted tremplin takeoff lip
      if (s.grounded) {
        const speedHoriz = Math.hypot(s.velocity.x, s.velocity.z);
        const crossedKicker = findCrossedKickerLip(stepPrevX, stepPrevZ, s.position.x, s.position.z);

        if (crossedKicker && speedHoriz > 6.5) {
          // Smooth upward parabolic trajectory calibrated to land inside the blue Olympic zone
          const lipSlope = Math.max(0.22, (crossedKicker.height * 1.45) / crossedKicker.length);
          const launchVy = Math.min(9.8, Math.max(4.6, speedHoriz * lipSlope + 1.8));
          const launchBoost = 1.04;
          s.velocity.x *= launchBoost;
          s.velocity.z *= launchBoost;
          s.velocity.y = launchVy;
          s.position.y = Math.max(s.position.y, sample.height + 0.16);
          s.grounded = false;
          s.airborneTime = 0;
          this.takeoffX = s.position.x;
          this.takeoffZ = s.position.z;
          s.jumpDistance = 0;
          s.compression = Math.max(0, s.compression - 0.18);
          this.pendingJump = true;
        } else {
          const nextSample = sampleTerrain(s.position.x, s.position.z, this.tmpNormal);
          const heightDelta = s.position.y - nextSample.height;
          if ((heightDelta > 0.18 && stepPrevVelY > 0.4 && speedHoriz > 8.5) || (heightDelta > 0.34 && speedHoriz > 12)) {
            s.grounded = false;
            s.airborneTime = 0;
            this.takeoffX = s.position.x;
            this.takeoffZ = s.position.z;
            s.jumpDistance = 0;
            s.velocity.y = Math.max(stepPrevVelY, speedHoriz * 0.16);
            this.pendingJump = true;
          } else {
            s.position.y = nextSample.height;
          }
        }
      }
    } else {
      // Airborne phase
      s.airborneTime += dt;
      s.carvingFactor = 0;
      s.skidFactor = 0;
      s.carveGForce *= Math.exp(-4 * dt);
      s.boardYawSlip *= Math.exp(-5 * dt);
      s.snowplowFactor *= Math.exp(-8 * dt);

      s.velocity.y -= this.tuning.gravity * dt;
      s.velocity.multiplyScalar(Math.exp(-this.tuning.airDrag * 1.4 * dt));

      // Mid-air pitch & yaw manipulation
      const targetAirPitch = clamp(input.lean, -1, 1) * 0.56 - clamp(input.brake, 0, 1) * 0.42;
      s.airPitch += (targetAirPitch - s.airPitch) * (1 - Math.exp(-4.5 * dt));

      s.airYawOffset = clamp(s.airYawOffset + input.steer * 1.65 * dt, -1.15, 1.15);
      s.heading = clamp(s.heading + input.steer * 0.35 * dt, -1.42, 1.42);
      s.compression += (0.35 - s.compression) * (1 - Math.exp(-4 * dt));

      s.position.addScaledVector(s.velocity, dt);
      s.jumpDistance = Math.hypot(s.position.x - this.takeoffX, s.position.z - this.takeoffZ);

      const landSample = sampleTerrain(s.position.x, s.position.z, this.tmpNormal);
      if (s.position.y <= landSample.height) {
        const vn = s.velocity.dot(landSample.normal);
        const impact = clamp(-vn / 17.5, 0, 1);

        // Evaluate landing alignment (clean aligned Big Air landings stomp cleanly!)
        const yawErr = Math.abs(s.airYawOffset);
        const pitchErr = Math.abs(s.airPitch);
        const isBadLanding = yawErr > 0.48 || pitchErr > 0.40 || impact > 0.94;

        s.landingImpact = Math.max(impact, 0.18);
        s.pendingLandingImpact = Math.max(s.pendingLandingImpact, Math.max(impact, 0.22));
        s.compression = Math.max(s.compression, clamp(impact * 0.95 + 0.2, 0, 1));

        s.position.y = landSample.height;
        if (vn < 0) {
          s.velocity.addScaledVector(landSample.normal, -vn);
        }

        if (isBadLanding) {
          const badness = clamp(
            Math.max(yawErr - 0.44, 0) * 1.4 +
              Math.max(pitchErr - 0.36, 0) * 1.6 +
              Math.max(impact - 0.78, 0) * 2.0,
            0.2,
            1,
          );
          s.stumbleTimer = Math.max(s.stumbleTimer, 0.85 + badness * 0.55);
          s.stumbleIntensity = Math.max(s.stumbleIntensity, clamp(0.45 + badness * 0.55, 0, 1));
          s.velocity.multiplyScalar(1 - (0.22 + badness * 0.16));
        } else {
          s.velocity.multiplyScalar(1 - impact * 0.09);
          if (s.jumpDistance >= 6) {
            s.lastJumpDistance = s.jumpDistance;
            s.lastJumpDisplayTimer = 2.4;
          }
        }

        s.jumpDistance = 0;
        s.grounded = true;
      }
    }

    // Soft valley boundary clamp
    const maxOffset = 165;
    const dxCenter = s.position.x - sample.pisteCenterX;
    if (Math.abs(dxCenter) > maxOffset) {
      const sign = Math.sign(dxCenter);
      s.position.x = sample.pisteCenterX + sign * maxOffset;
      s.velocity.x -= sign * Math.abs(s.velocity.x) * 0.6;
      s.heading *= 0.85;
    }

    if (s.position.z > 6) {
      s.position.z = 6;
      if (s.velocity.z > 0) s.velocity.z = -1;
    }

    s.speed = s.velocity.length();
    s.speedKmh = s.speed * 3.6;
    s.maxSpeedKmh = Math.max(s.maxSpeedKmh, s.speedKmh);
    s.verticalDrop = Math.max(0, this.startY - s.position.y);
    s.distanceTraveled += this.prevPos.distanceTo(s.position);
  }

  private projectOntoPlane(vec: THREE.Vector3, normal: THREE.Vector3): THREE.Vector3 {
    const dot = vec.dot(normal);
    return vec.addScaledVector(normal, -dot);
  }
}
