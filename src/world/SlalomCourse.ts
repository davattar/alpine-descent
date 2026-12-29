import * as THREE from 'three';
import type { NextGateInfo, SlalomState } from '../core/types';
import { getHeightAt, getPisteProfile } from './TerrainMath';

interface GateDef {
  index: number;
  z: number;
  centerX: number;
  minX: number;
  maxX: number;
  color: 'red' | 'blue';
}

const TOTAL_GATES = 36;
const GATE_WIDTH = 11.5;

/**
 * Giant Slalom course (36 alternating red/blue gates) rendered with InstancedMesh.
 * Tracks passes/misses, +2.0s penalties, and next-gate guidance.
 */
export class SlalomCourse {
  readonly group = new THREE.Group();
  readonly state: SlalomState;

  private readonly gates: GateDef[] = [];
  private readonly poleMesh: THREE.InstancedMesh;
  private readonly bannerMesh: THREE.InstancedMesh;
  private readonly lineMesh: THREE.InstancedMesh;

  private readonly poleGeo: THREE.CylinderGeometry;
  private readonly bannerGeo: THREE.BoxGeometry;
  private readonly lineGeo: THREE.PlaneGeometry;
  private readonly poleMat: THREE.MeshStandardMaterial;
  private readonly bannerMat: THREE.MeshStandardMaterial;
  private readonly lineMat: THREE.MeshBasicMaterial;

  private readonly cRed = new THREE.Color('#e03a2b');
  private readonly cBlue = new THREE.Color('#1f6fe5');
  private readonly cPass = new THREE.Color('#2ecc71');
  private readonly cMiss = new THREE.Color('#6b7280');

  constructor() {
    this.state = {
      enabled: false,
      totalGates: TOTAL_GATES,
      passedGates: 0,
      missedGates: 0,
      penaltySeconds: 0,
      nextGateIndex: 0,
      lastEvent: null,
    };

    this.poleGeo = new THREE.CylinderGeometry(0.055, 0.06, 2.75, 8);
    this.poleGeo.translate(0, 1.35, 0);
    this.bannerGeo = new THREE.BoxGeometry(0.95, 0.62, 0.05);
    this.bannerGeo.translate(0, 2.15, 0);
    this.lineGeo = new THREE.PlaneGeometry(GATE_WIDTH, 0.36);
    this.lineGeo.rotateX(-Math.PI * 0.5);

    this.poleMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.42, metalness: 0.1 });
    this.bannerMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55, metalness: 0.05 });
    this.lineMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });

    this.poleMesh = new THREE.InstancedMesh(this.poleGeo, this.poleMat, TOTAL_GATES * 2);
    this.bannerMesh = new THREE.InstancedMesh(this.bannerGeo, this.bannerMat, TOTAL_GATES * 2);
    this.lineMesh = new THREE.InstancedMesh(this.lineGeo, this.lineMat, TOTAL_GATES);
    this.poleMesh.castShadow = true;
    this.bannerMesh.castShadow = true;
    this.poleMesh.frustumCulled = false;
    this.bannerMesh.frustumCulled = false;
    this.lineMesh.frustumCulled = false;

    this.rebuild();
    this.group.add(this.poleMesh, this.bannerMesh, this.lineMesh);
    this.group.visible = false;
  }

  /** Repositions all 36 Giant Slalom gates to match the active piste profile and height. */
  rebuild(): void {
    this.gates.length = 0;
    const startZ = -110;
    const endZ = -3450;
    const spacing = (startZ - endZ) / (TOTAL_GATES - 1);

    for (let i = 0; i < TOTAL_GATES; i++) {
      const z = startZ - i * spacing;
      const profile = getPisteProfile(z);
      const side = i % 2 === 0 ? 1 : -1;
      const lateralOffset = side * Math.min(profile.halfWidth * 0.42, 10.5);
      const centerX = profile.centerX + lateralOffset;
      const color: 'red' | 'blue' = i % 2 === 0 ? 'red' : 'blue';

      this.gates.push({
        index: i,
        z,
        centerX,
        minX: centerX - GATE_WIDTH * 0.5,
        maxX: centerX + GATE_WIDTH * 0.5,
        color,
      });
    }

    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3(1, 1, 1);

    for (const g of this.gates) {
      const yL = getHeightAt(g.minX, g.z);
      const yR = getHeightAt(g.maxX, g.z);

      pos.set(g.minX, yL - 0.1, g.z);
      mat.compose(pos, quat, scale);
      this.poleMesh.setMatrixAt(g.index * 2, mat);
      this.bannerMesh.setMatrixAt(g.index * 2, mat);

      pos.set(g.maxX, yR - 0.1, g.z);
      mat.compose(pos, quat, scale);
      this.poleMesh.setMatrixAt(g.index * 2 + 1, mat);
      this.bannerMesh.setMatrixAt(g.index * 2 + 1, mat);

      const yMid = getHeightAt(g.centerX, g.z);
      const slopeZ = getHeightAt(g.centerX, g.z - 0.8) - getHeightAt(g.centerX, g.z + 0.8);
      const pitch = Math.atan2(slopeZ, 1.6);
      pos.set(g.centerX, yMid + 0.06, g.z);
      quat.setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitch);
      mat.compose(pos, quat, scale);
      this.lineMesh.setMatrixAt(g.index, mat);
      quat.identity();
    }

    this.poleMesh.instanceMatrix.needsUpdate = true;
    this.bannerMesh.instanceMatrix.needsUpdate = true;
    this.lineMesh.instanceMatrix.needsUpdate = true;
    this.reset();
  }

  private applyDefaultColors(): void {
    for (const g of this.gates) {
      const col = g.color === 'red' ? this.cRed : this.cBlue;
      this.poleMesh.setColorAt(g.index * 2, col);
      this.poleMesh.setColorAt(g.index * 2 + 1, col);
      this.bannerMesh.setColorAt(g.index * 2, col);
      this.bannerMesh.setColorAt(g.index * 2 + 1, col);
      this.lineMesh.setColorAt(g.index, col);
    }
    this.markColorsDirty();
  }

  private markColorsDirty(): void {
    if (this.poleMesh.instanceColor) this.poleMesh.instanceColor.needsUpdate = true;
    if (this.bannerMesh.instanceColor) this.bannerMesh.instanceColor.needsUpdate = true;
    if (this.lineMesh.instanceColor) this.lineMesh.instanceColor.needsUpdate = true;
  }

  setEnabled(enabled: boolean): void {
    this.state.enabled = enabled;
    this.group.visible = enabled;
  }

  reset(): void {
    this.state.passedGates = 0;
    this.state.missedGates = 0;
    this.state.penaltySeconds = 0;
    this.state.nextGateIndex = 0;
    this.state.lastEvent = null;
    this.applyDefaultColors();
  }

  update(prevZ: number, currZ: number, currX: number, elapsedTime: number): 'pass' | 'miss' | null {
    if (!this.state.enabled || this.state.nextGateIndex >= TOTAL_GATES) {
      return null;
    }

    const gate = this.gates[this.state.nextGateIndex];
    if (prevZ > gate.z && currZ <= gate.z) {
      const passed = currX >= gate.minX - 0.65 && currX <= gate.maxX + 0.65;
      this.state.nextGateIndex++;

      if (passed) {
        this.state.passedGates++;
        this.state.lastEvent = {
          type: 'pass',
          gateNumber: gate.index + 1,
          penaltyDelta: 0,
          timestamp: elapsedTime,
        };
        this.bannerMesh.setColorAt(gate.index * 2, this.cPass);
        this.bannerMesh.setColorAt(gate.index * 2 + 1, this.cPass);
        this.lineMesh.setColorAt(gate.index, this.cPass);
        this.markColorsDirty();
        return 'pass';
      } else {
        this.state.missedGates++;
        this.state.penaltySeconds += 2.0;
        this.state.lastEvent = {
          type: 'miss',
          gateNumber: gate.index + 1,
          penaltyDelta: 2.0,
          timestamp: elapsedTime,
        };
        this.bannerMesh.setColorAt(gate.index * 2, this.cMiss);
        this.bannerMesh.setColorAt(gate.index * 2 + 1, this.cMiss);
        this.lineMesh.setColorAt(gate.index, this.cMiss);
        this.markColorsDirty();
        return 'miss';
      }
    }

    return null;
  }

  getNextGateInfo(riderPos: THREE.Vector3): NextGateInfo | null {
    if (!this.state.enabled || this.state.nextGateIndex >= TOTAL_GATES) {
      return null;
    }
    const g = this.gates[this.state.nextGateIndex];
    return {
      distance: Math.max(0, riderPos.z - g.z),
      lateralOffset: g.centerX - riderPos.x,
      color: g.color,
      gateNumber: g.index + 1,
    };
  }

  dispose(): void {
    this.poleGeo.dispose();
    this.bannerGeo.dispose();
    this.lineGeo.dispose();
    this.poleMat.dispose();
    this.bannerMat.dispose();
    this.lineMat.dispose();
    this.poleMesh.dispose();
    this.bannerMesh.dispose();
    this.lineMesh.dispose();
  }
}
