import * as THREE from 'three';
import type { CameraMode, GamePhase, RiderState, TuningConfig } from '../core/types';
import { getHeightAt } from '../world/TerrainMath';
import type { RiderMesh } from './RiderMesh';

/**
 * Dynamic camera controller supporting animated summit menu panorama,
 * elastic 3rd-person chase camera with speed-driven FOV & curve anticipation,
 * and helmet-mounted 1st-person (FPV) view.
 */
export class CameraRig {
  mode: CameraMode = 'tps';

  private readonly currentPos = new THREE.Vector3(0, 2856, 12);
  private readonly currentLook = new THREE.Vector3(0, 2848, -30);
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly headWorld = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly rolledUp = new THREE.Vector3();
  private menuAngle = 0;
  private shakeClock = 0;

  toggleMode(): CameraMode {
    this.mode = this.mode === 'tps' ? 'fpv' : 'tps';
    return this.mode;
  }

  snapToRider(rider: RiderState): void {
    this.forward.set(Math.sin(rider.heading), 0, -Math.cos(rider.heading));
    this.currentPos
      .copy(rider.position)
      .addScaledVector(this.forward, -6.8);
    this.currentPos.y = Math.max(
      this.currentPos.y + 2.9,
      getHeightAt(this.currentPos.x, this.currentPos.z) + 1.5,
    );
    this.currentLook.copy(rider.position).addScaledVector(this.forward, 12);
    this.currentLook.y += 1.0;
  }

  update(
    camera: THREE.PerspectiveCamera,
    rider: RiderState,
    riderMesh: RiderMesh,
    phase: GamePhase,
    tuning: TuningConfig,
    dt: number,
  ): void {
    if (phase === 'menu') {
      this.menuAngle += dt * 0.16;
      const orbitRadius = 10.5;
      this.desiredPos.set(
        rider.position.x + Math.sin(this.menuAngle) * orbitRadius * 0.65,
        rider.position.y + 3.4 + Math.sin(this.menuAngle * 0.7) * 0.5,
        rider.position.z + 7.2 + Math.cos(this.menuAngle) * 2.0,
      );
      const minY = getHeightAt(this.desiredPos.x, this.desiredPos.z) + 1.8;
      if (this.desiredPos.y < minY) this.desiredPos.y = minY;

      this.desiredLook.set(rider.position.x, rider.position.y + 0.55, rider.position.z - 26);

      const smooth = 1 - Math.exp(-3.2 * dt);
      this.currentPos.lerp(this.desiredPos, smooth);
      this.currentLook.lerp(this.desiredLook, smooth);
      camera.up.copy(this.worldUp);
      camera.position.copy(this.currentPos);
      camera.lookAt(this.currentLook);

      const targetFov = tuning.baseFov;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * smooth;
        camera.updateProjectionMatrix();
      }
      return;
    }

    this.shakeClock += dt * (28 + rider.speedKmh * 0.22);
    const speedNorm = Math.max(0, Math.min(1, rider.speedKmh / 100));
    const hardpackFactor = 0.35 + rider.onPisteFactor * 0.65;
    const shakeAmp = rider.grounded
      ? speedNorm * hardpackFactor * (0.012 + rider.carvingFactor * 0.022 + rider.skidFactor * 0.036 + rider.stumbleIntensity * 0.055)
      : 0;
    const shakeX = Math.sin(this.shakeClock * 1.13) * shakeAmp;
    const shakeY = Math.cos(this.shakeClock * 1.97) * shakeAmp * 0.85 - rider.landingImpact * 0.22;

    this.forward.set(Math.sin(rider.heading), 0, -Math.cos(rider.heading));
    this.right.set(Math.cos(rider.heading), 0, Math.sin(rider.heading));

    if (this.mode === 'fpv') {
      riderMesh.headAnchor.getWorldPosition(this.headWorld);
      camera.position.copy(this.headWorld);
      camera.position.x += shakeX * 0.6;
      camera.position.y += shakeY * 0.6;

      this.desiredLook
        .copy(this.headWorld)
        .addScaledVector(this.forward, 26)
        .addScaledVector(this.right, rider.edgeAngle * 3.8);
      this.desiredLook.y -= 5.6;

      // Subtle horizon roll into turns for immersive helmet view
      this.rolledUp
        .copy(this.worldUp)
        .addScaledVector(this.right, rider.edgeAngle * 0.22)
        .normalize();
      camera.up.lerp(this.rolledUp, 1 - Math.exp(-8.5 * dt)).normalize();
      camera.lookAt(this.desiredLook);
      this.currentPos.copy(camera.position);
      this.currentLook.copy(this.desiredLook);
    } else {
      // Elastic chase camera with subtle lateral swing into the curve
      const backDist = 6.8 + Math.min(1.6, rider.speedKmh * 0.012);
      const heightOffset = 3.25;
      this.desiredPos
        .copy(rider.position)
        .addScaledVector(this.forward, -backDist)
        .addScaledVector(this.right, -rider.edgeAngle * 1.15);
      this.desiredPos.y += heightOffset;

      // Never clip underground
      const minTerrainY = getHeightAt(this.desiredPos.x, this.desiredPos.z) + 1.2;
      if (this.desiredPos.y < minTerrainY) {
        this.desiredPos.y = minTerrainY;
      }

      // Curve anticipation look-ahead
      this.desiredLook
        .copy(rider.position)
        .addScaledVector(this.forward, 11.5)
        .addScaledVector(this.right, rider.edgeAngle * 2.4);
      this.desiredLook.y += 1.05;

      const posSmooth = 1 - Math.exp(-7.2 * dt);
      const lookSmooth = 1 - Math.exp(-10.5 * dt);
      this.currentPos.lerp(this.desiredPos, posSmooth);
      this.currentLook.lerp(this.desiredLook, lookSmooth);

      camera.up.lerp(this.worldUp, 1 - Math.exp(-10 * dt)).normalize();
      camera.position.set(
        this.currentPos.x + shakeX,
        Math.max(minTerrainY, this.currentPos.y + shakeY),
        this.currentPos.z,
      );
      camera.lookAt(this.currentLook);
    }

    // Dynamic FOV widening with speed
    const speedT = Math.max(0, Math.min(1, rider.speedKmh / 120));
    const targetFov = tuning.baseFov + (tuning.maxFov - tuning.baseFov) * speedT;
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-5.0 * dt));
      camera.updateProjectionMatrix();
    }
  }
}
