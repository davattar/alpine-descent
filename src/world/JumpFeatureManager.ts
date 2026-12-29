import * as THREE from 'three';
import type { KickerDef } from '../core/types';
import { getActiveKickers, getHeightAt, sampleTerrain } from './TerrainMath';

/**
 * Renders dedicated high-resolution sculpted snowpark jump ramps (tremplins / kickers)
 * with painted orange/blue takeoff lip bands, flanking lip poles, and Olympic-style
 * blue snow-dye landing zone lines.
 */
export class JumpFeatureManager {
  readonly group = new THREE.Group();

  private readonly rampMat: THREE.MeshStandardMaterial;
  private readonly poleGeo: THREE.CylinderGeometry;
  private readonly poleTipGeo: THREE.CylinderGeometry;
  private readonly poleMat: THREE.MeshStandardMaterial;
  private readonly poleTipMat: THREE.MeshStandardMaterial;
  private readonly landingLineGeo: THREE.PlaneGeometry;
  private readonly landingLineMat: THREE.MeshBasicMaterial;

  private readonly rampMeshes: THREE.Mesh[] = [];
  private instancedMeshes: THREE.InstancedMesh[] = [];
  private readonly tmpNormal = new THREE.Vector3();

  constructor() {
    this.rampMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.62,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    this.poleGeo = new THREE.CylinderGeometry(0.055, 0.06, 2.35, 8);
    this.poleGeo.translate(0, 1.12, 0);
    this.poleTipGeo = new THREE.CylinderGeometry(0.068, 0.062, 0.58, 8);
    this.poleTipGeo.translate(0, 2.02, 0);

    this.poleMat = new THREE.MeshStandardMaterial({ color: '#1b2330', roughness: 0.5, metalness: 0.35 });
    this.poleTipMat = new THREE.MeshStandardMaterial({
      color: '#ff6b1a',
      emissive: '#4d1a00',
      emissiveIntensity: 0.25,
      roughness: 0.42,
      metalness: 0.08,
    });

    this.landingLineGeo = new THREE.PlaneGeometry(1, 0.55);
    this.landingLineGeo.rotateX(-Math.PI * 0.5);
    this.landingLineMat = new THREE.MeshBasicMaterial({
      color: '#1e78e8',
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.rebuild();
  }

  rebuild(): void {
    this.clearMeshes();
    const kickers = getActiveKickers();
    if (kickers.length === 0) return;

    const poleTransforms: THREE.Matrix4[] = [];
    const landingTransforms: THREE.Matrix4[] = [];

    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const euler = new THREE.Euler();

    for (const k of kickers) {
      const rampMesh = this.buildRampMesh(k);
      this.rampMeshes.push(rampMesh);
      this.group.add(rampMesh);

      const cosY = Math.cos(k.yaw);
      const sinY = Math.sin(k.yaw);

      // Flanking takeoff lip poles at left & right edges
      const lipEdge = k.width * 0.5 + 0.35;
      for (const side of [-1, 1]) {
        const lx = side * lipEdge;
        const lz = 0.2;
        const wx = k.x + lx * cosY - lz * sinY;
        const wz = k.zLip + lx * sinY + lz * cosY;
        const wy = getHeightAt(wx, wz);

        pos.set(wx, wy - 0.14, wz);
        euler.set(0, 0, -side * 0.06);
        quat.setFromEuler(euler);
        scale.set(1, 1, 1);
        mat.compose(pos, quat, scale);
        poleTransforms.push(mat.clone());
      }

      // Olympic-style blue landing zone lines downslope from the lip
      for (const distFactor of [0.72, 1.15]) {
        const dist = k.landingDist * distFactor;
        const wx = k.x + sinY * dist;
        const wz = k.zLip - cosY * dist;
        const sample = sampleTerrain(wx, wz, this.tmpNormal);

        pos.set(wx, sample.height + 0.09, wz);
        const slopeZ = getHeightAt(wx, wz - 0.8) - getHeightAt(wx, wz + 0.8);
        const pitch = Math.atan2(slopeZ, 1.6);
        euler.set(pitch, -k.yaw, 0);
        quat.setFromEuler(euler);
        scale.set(k.width * 1.48, 1, 1);
        mat.compose(pos, quat, scale);
        landingTransforms.push(mat.clone());
      }
    }

    if (poleTransforms.length > 0) {
      const poles = new THREE.InstancedMesh(this.poleGeo, this.poleMat, poleTransforms.length);
      const tips = new THREE.InstancedMesh(this.poleTipGeo, this.poleTipMat, poleTransforms.length);
      for (let i = 0; i < poleTransforms.length; i++) {
        poles.setMatrixAt(i, poleTransforms[i]);
        tips.setMatrixAt(i, poleTransforms[i]);
      }
      poles.instanceMatrix.needsUpdate = true;
      tips.instanceMatrix.needsUpdate = true;
      poles.castShadow = true;
      tips.castShadow = true;
      poles.frustumCulled = false;
      tips.frustumCulled = false;
      this.instancedMeshes.push(poles, tips);
      this.group.add(poles, tips);
    }

    if (landingTransforms.length > 0) {
      const lines = new THREE.InstancedMesh(
        this.landingLineGeo,
        this.landingLineMat,
        landingTransforms.length,
      );
      for (let i = 0; i < landingTransforms.length; i++) {
        lines.setMatrixAt(i, landingTransforms[i]);
      }
      lines.instanceMatrix.needsUpdate = true;
      lines.frustumCulled = false;
      this.instancedMeshes.push(lines);
      this.group.add(lines);
    }
  }

  private buildRampMesh(k: KickerDef): THREE.Mesh {
    const segX = 26;
    const segZ = 20;
    const halfTotalX = k.width * 0.5 + 2.4;
    const zMin = -2.3;
    const zMax = k.length + 0.6;

    const cosY = Math.cos(k.yaw);
    const sinY = Math.sin(k.yaw);

    const vertCount = (segX + 1) * (segZ + 1);
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);

    const cSnow = new THREE.Color('#f7fbff');
    const cSide = new THREE.Color('#d2e2f3');
    const cLipOrange = new THREE.Color('#ff6b22');
    const cGuideBlue = new THREE.Color('#2577e8');
    const cWork = new THREE.Color();

    let vIdx = 0;
    for (let iz = 0; iz <= segZ; iz++) {
      // Go from zMax (uphill) down to zMin (downhill backface) so CCW winding faces +Y
      const tz = iz / segZ;
      const lz = zMax - tz * (zMax - zMin);

      for (let ix = 0; ix <= segX; ix++) {
        const tx = ix / segX;
        const lx = -halfTotalX + tx * (halfTotalX * 2);

        const wx = k.x + lx * cosY - lz * sinY;
        const wz = k.zLip + lx * sinY + lz * cosY;
        const sample = sampleTerrain(wx, wz, this.tmpNormal);

        // Tuck outer skirt slightly underneath terrain to prevent gaps or Z-fighting
        const isSkirt =
          Math.abs(lx) > halfTotalX - 0.55 || lz > zMax - 0.45 || lz < zMin + 0.35;
        const yOffset = isSkirt ? -0.22 : 0.04;

        positions[vIdx * 3] = wx;
        positions[vIdx * 3 + 1] = sample.height + yOffset;
        positions[vIdx * 3 + 2] = wz;

        normals[vIdx * 3] = sample.normal.x;
        normals[vIdx * 3 + 1] = sample.normal.y;
        normals[vIdx * 3 + 2] = sample.normal.z;

        const absLx = Math.abs(lx);
        const onDeck = absLx <= k.width * 0.42;
        cWork.copy(onDeck ? cSnow : cSide);

        // Vivid painted alpine orange lip stripe right at takeoff edge
        if (onDeck && lz >= -0.25 && lz <= 1.15) {
          cWork.lerp(cLipOrange, 0.88);
        } else if (lz >= 0 && lz <= k.length && Math.abs(absLx - k.width * 0.39) < 0.35) {
          // Crisp blue snowpark edge guide rails running up the approach
          cWork.lerp(cGuideBlue, 0.82);
        }

        colors[vIdx * 3] = cWork.r;
        colors[vIdx * 3 + 1] = cWork.g;
        colors[vIdx * 3 + 2] = cWork.b;
        vIdx++;
      }
    }

    const indices = new Uint32Array(segX * segZ * 6);
    const stride = segX + 1;
    let ptr = 0;
    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iz * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices[ptr++] = a;
        indices[ptr++] = b;
        indices[ptr++] = c;
        indices[ptr++] = b;
        indices[ptr++] = d;
        indices[ptr++] = c;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeBoundingSphere();

    const mesh = new THREE.Mesh(geometry, this.rampMat);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    return mesh;
  }

  private clearMeshes(): void {
    for (const mesh of this.rampMeshes) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
    }
    this.rampMeshes.length = 0;

    for (const im of this.instancedMeshes) {
      this.group.remove(im);
      im.dispose();
    }
    this.instancedMeshes = [];
  }

  dispose(): void {
    this.clearMeshes();
    this.rampMat.dispose();
    this.poleGeo.dispose();
    this.poleTipGeo.dispose();
    this.poleMat.dispose();
    this.poleTipMat.dispose();
    this.landingLineGeo.dispose();
    this.landingLineMat.dispose();
  }
}
