import * as THREE from 'three';
import { WORLD_CONFIG } from '../core/config';
import type { PisteId } from '../core/types';
import { getActivePiste, getPisteProfile, sampleTerrain } from './TerrainMath';

interface CircleCollider {
  x: number;
  z: number;
  radius: number;
}

interface SceneryZone {
  group: THREE.Group;
  colliders: CircleCollider[];
}

export interface CollisionHit {
  pushX: number;
  pushZ: number;
  severity: number;
}

const ZONE_LENGTH = 240;
const ZONES_BEHIND = 1;
const ZONES_AHEAD = 4;

/** Simple deterministic PRNG (Mulberry32) so alpine scenery is reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Merges multiple vertex-colored BufferGeometries (position, normal, color) into one. */
function mergeColoredGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  let totalVerts = 0;
  for (const g of nonIndexed) {
    totalVerts += g.attributes.position.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (const g of nonIndexed) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const col = g.attributes.color;
    const count = pos.count;

    positions.set(pos.array as Float32Array, offset * 3);
    normals.set(norm.array as Float32Array, offset * 3);
    colors.set(col.array as Float32Array, offset * 3);
    offset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.computeBoundingSphere();
  return merged;
}

function paintGeometry(
  geo: THREE.BufferGeometry,
  colorFn: (x: number, y: number, z: number, nx: number, ny: number, nz: number, out: THREE.Color) => void,
): THREE.BufferGeometry {
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const colArr = new Float32Array(pos.count * 3);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    colorFn(
      pos.getX(i),
      pos.getY(i),
      pos.getZ(i),
      norm.getX(i),
      norm.getY(i),
      norm.getZ(i),
      tmp,
    );
    colArr[i * 3] = tmp.r;
    colArr[i * 3 + 1] = tmp.g;
    colArr[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  return geo;
}

function createSpruceGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.18, 0.34, 2.2, 6);
  trunk.translate(0, 1.0, 0);
  paintGeometry(trunk, (_x, y, _z, _nx, _ny, _nz, out) => {
    out.set(y > 1.3 ? '#3b2b20' : '#4f3a2c');
  });

  const cEvergreen = new THREE.Color('#1d3b2c');
  const cPineMid = new THREE.Color('#284c39');
  const cSnow = new THREE.Color('#eaf2fb');

  const tiers: THREE.BufferGeometry[] = [trunk];
  const tierDefs = [
    { r: 2.35, h: 3.1, y: 2.9, seg: 7 },
    { r: 1.85, h: 2.8, y: 4.5, seg: 7 },
    { r: 1.25, h: 2.4, y: 6.0, seg: 7 },
  ];

  for (const def of tierDefs) {
    const cone = new THREE.ConeGeometry(def.r, def.h, def.seg);
    cone.translate(0, def.y, 0);
    // Subtle organic vertex twist
    const pos = cone.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < def.y + def.h * 0.4) {
        const wobble = Math.sin(pos.getX(i) * 3.1 + pos.getZ(i) * 2.7 + def.y) * 0.16;
        pos.setY(i, y + wobble);
      }
    }
    cone.computeVertexNormals();
    paintGeometry(cone, (_x, y, _z, _nx, ny, _nz, out) => {
      const heightRatio = Math.max(0, Math.min(1, (y - (def.y - def.h * 0.5)) / def.h));
      out.copy(cEvergreen).lerp(cPineMid, heightRatio);
      // Heavy snow caps on upper sunlit branches
      const snowAmount = Math.max(0, Math.min(1, (heightRatio - 0.36) * 2.1 + (ny > 0.25 ? 0.32 : -0.15)));
      if (snowAmount > 0.15) {
        out.lerp(cSnow, Math.min(0.92, snowAmount * 0.88));
      }
    });
    tiers.push(cone);
  }

  return mergeColoredGeometries(tiers);
}

function createBoulderGeometry(): THREE.BufferGeometry {
  const geo = new THREE.DodecahedronGeometry(1, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n =
      1 +
      Math.sin(x * 3.7 + y * 2.3) * 0.16 +
      Math.cos(z * 4.1 - x * 2.9) * 0.14;
    pos.setXYZ(i, x * n * 1.15, y * n * 0.72, z * n);
  }
  geo.translate(0, 0.3, 0);
  geo.computeVertexNormals();

  const cDark = new THREE.Color('#434c5b');
  const cMid = new THREE.Color('#6a7485');
  const cSnow = new THREE.Color('#e9f1fb');

  paintGeometry(geo, (_x, y, _z, _nx, ny, _nz, out) => {
    out.copy(cDark).lerp(cMid, Math.max(0, Math.min(1, ny * 0.6 + 0.4)));
    if (ny > 0.48 && y > 0.25) {
      out.lerp(cSnow, Math.min(0.92, (ny - 0.48) * 2.4));
    }
  });
  return geo;
}

function createMarkerPoleGeometry(tipColor: string, hasCautionCollar = false): THREE.BufferGeometry {
  const base = new THREE.CylinderGeometry(0.04, 0.045, 1.55, 6);
  base.translate(0, 0.775, 0);
  paintGeometry(base, (_x, y, _z, _nx, _ny, _nz, out) => {
    out.set(y > 0.7 ? '#f4f7fb' : '#263040');
  });

  const tip = new THREE.CylinderGeometry(0.058, 0.052, 0.58, 6);
  tip.translate(0, 1.84, 0);
  paintGeometry(tip, (_x, y, _z, _nx, _ny, _nz, out) => {
    if (hasCautionCollar && y < 1.7) {
      out.set('#facc15');
    } else {
      out.set(tipColor);
    }
  });

  return mergeColoredGeometries([base, tip]);
}

function createSafetyNetTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = '#ff5a1f';
    ctx.lineWidth = 7;

    // Diamond alpine safety netting mesh
    for (let i = -size; i < size * 2; i += 24) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(i + size, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
    }

    // Thick top and bottom tension ribbons
    ctx.fillStyle = '#ff5a1f';
    ctx.fillRect(0, 0, size, 12);
    ctx.fillRect(0, size - 12, size, 12);
    ctx.fillStyle = '#ff9838';
    ctx.fillRect(0, 12, size, 4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  return tex;
}

/**
 * Streams optimized InstancedMesh alpine scenery (snow-laden spruce forests,
 * angular boulders, piste boundary poles, and orange curve safety nets).
 */
export class SceneryManager {
  readonly group = new THREE.Group();

  private readonly zones = new Map<number, SceneryZone>();
  private readonly pineGeo: THREE.BufferGeometry;
  private readonly rockGeo: THREE.BufferGeometry;
  private readonly markerGeos: Record<PisteId, THREE.BufferGeometry>;
  private readonly netPanelGeo: THREE.BufferGeometry;
  private readonly netPostGeo: THREE.BufferGeometry;

  private readonly vertexColorMat: THREE.MeshStandardMaterial;
  private readonly netMat: THREE.MeshStandardMaterial;
  private readonly postMat: THREE.MeshStandardMaterial;
  private readonly netTexture: THREE.CanvasTexture;

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpNormal = new THREE.Vector3();

  constructor() {
    this.pineGeo = createSpruceGeometry();
    this.rockGeo = createBoulderGeometry();
    this.markerGeos = {
      green: createMarkerPoleGeometry('#22c55e', false),
      red: createMarkerPoleGeometry('#ef4444', false),
      black: createMarkerPoleGeometry('#141923', true),
    };

    this.netPanelGeo = new THREE.PlaneGeometry(4.5, 1.72);
    this.netPanelGeo.translate(0, 0.56, 0);

    this.netPostGeo = new THREE.CylinderGeometry(0.045, 0.05, 1.85, 6);
    this.netPostGeo.translate(0, 0.72, 0);

    this.vertexColorMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.02,
    });

    this.netTexture = createSafetyNetTexture();
    this.netMat = new THREE.MeshStandardMaterial({
      map: this.netTexture,
      alphaTest: 0.3,
      side: THREE.DoubleSide,
      roughness: 0.58,
      metalness: 0.02,
      emissive: '#3a1102',
      emissiveIntensity: 0.35,
    });

    this.postMat = new THREE.MeshStandardMaterial({
      color: '#252e3a',
      roughness: 0.6,
      metalness: 0.4,
    });
  }

  rebuild(riderZ: number): void {
    for (const zone of this.zones.values()) {
      this.group.remove(zone.group);
      zone.group.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) {
          obj.dispose();
        }
      });
    }
    this.zones.clear();
    this.update(riderZ);
  }

  update(riderZ: number): void {
    const currentZone = Math.floor(-riderZ / ZONE_LENGTH);
    const minZone = Math.max(0, currentZone - ZONES_BEHIND);
    const maxZone = Math.min(
      Math.ceil(WORLD_CONFIG.runLength / ZONE_LENGTH) + 1,
      currentZone + ZONES_AHEAD,
    );

    for (let zIdx = minZone; zIdx <= maxZone; zIdx++) {
      if (!this.zones.has(zIdx)) {
        const zone = this.buildZone(zIdx);
        this.zones.set(zIdx, zone);
        this.group.add(zone.group);
      }
    }

    for (const [zIdx, zone] of this.zones.entries()) {
      if (zIdx < minZone || zIdx > maxZone) {
        this.group.remove(zone.group);
        zone.group.traverse((obj) => {
          if (obj instanceof THREE.InstancedMesh) {
            obj.dispose();
          }
        });
        this.zones.delete(zIdx);
      }
    }
  }

  /** Fast circle-check against off-piste tree trunks and boulders in nearby zones. */
  checkCollision(pos: THREE.Vector3): CollisionHit | null {
    const riderRadius = 0.48;
    const zoneIdx = Math.floor(-pos.z / ZONE_LENGTH);

    for (let z = zoneIdx - 1; z <= zoneIdx + 1; z++) {
      const zone = this.zones.get(z);
      if (!zone) continue;

      for (const col of zone.colliders) {
        const dx = pos.x - col.x;
        const dz = pos.z - col.z;
        const minDist = col.radius + riderRadius;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq) || 0.01;
          const overlap = Math.min(1, (minDist - dist) / minDist + 0.35);
          return {
            pushX: dx / dist,
            pushZ: dz / dist,
            severity: overlap,
          };
        }
      }
    }
    return null;
  }

  private buildZone(zoneIndex: number): SceneryZone {
    const rng = mulberry32(zoneIndex * 73856093 + 19349663);
    const zStart = -zoneIndex * ZONE_LENGTH;
    const zEnd = zStart - ZONE_LENGTH;
    const zoneGroup = new THREE.Group();
    zoneGroup.name = `scenery_zone_${zoneIndex}`;
    const colliders: CircleCollider[] = [];

    const pineTransforms: THREE.Matrix4[] = [];
    const rockTransforms: THREE.Matrix4[] = [];
    const markerTransforms: THREE.Matrix4[] = [];
    const netTransforms: THREE.Matrix4[] = [];
    const postTransforms: THREE.Matrix4[] = [];

    // Estimate altitude progression for realistic treeline density/height gradient
    const piste = getActivePiste();
    const avgHeight = sampleTerrain(getPisteProfile((zStart + zEnd) * 0.5).centerX, (zStart + zEnd) * 0.5, this.tmpNormal).height;
    const altBias = piste.id === 'green' ? 0.35 : piste.id === 'black' ? -0.18 : 0.0;
    const forestFactor = Math.max(
      0.18,
      Math.min(1.0, (piste.startAltitude - avgHeight + 120) / 850 + altBias),
    );

    // 1. Snow-laden spruce trees (strictly off-piste)
    const treeAttempts = Math.round(130 + forestFactor * 150);
    const maxTrees = Math.round(70 + forestFactor * 80);
    for (let i = 0; i < treeAttempts && pineTransforms.length < maxTrees; i++) {
      const z = zStart - rng() * ZONE_LENGTH;
      const profile = getPisteProfile(z);
      const side = rng() < 0.5 ? -1 : 1;
      const offset = profile.halfWidth + 5.8 + Math.pow(rng(), 1.35) * 92;
      const x = profile.centerX + side * offset;

      const sample = sampleTerrain(x, z, this.tmpNormal);
      if (sample.slopeAngle > 0.56 || sample.pisteFactor > 0.08) continue;

      const baseScale = (0.68 + forestFactor * 0.55) * (0.72 + rng() * 0.72);
      const yaw = rng() * Math.PI * 2;
      const lean = (rng() - 0.5) * 0.05;

      // Embed trunk firmly into sloped snow so roots never float
      const sink = (0.45 + sample.slopeAngle * 1.4) * baseScale;
      this.tmpPos.set(x, sample.height - sink, z);
      this.tmpEuler.set(lean, yaw, (rng() - 0.5) * 0.06);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpScale.set(baseScale * (0.9 + rng() * 0.2), baseScale * (0.9 + rng() * 0.25), baseScale * (0.9 + rng() * 0.2));
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      pineTransforms.push(this.tmpMat.clone());

      // Keep lightweight collider only near the playable shoulder corridor
      if (offset < profile.halfWidth + 48) {
        colliders.push({ x, z, radius: 0.45 * baseScale });
      }
    }

    // 2. Angular alpine boulders (strictly off-piste)
    const rockCount = 28;
    for (let i = 0; i < rockCount * 2 && rockTransforms.length < rockCount; i++) {
      const z = zStart - rng() * ZONE_LENGTH;
      const profile = getPisteProfile(z);
      const side = rng() < 0.5 ? -1 : 1;
      const offset = profile.halfWidth + 4.4 + Math.pow(rng(), 1.2) * 84;
      const x = profile.centerX + side * offset;

      const sample = sampleTerrain(x, z, this.tmpNormal);
      if (sample.slopeAngle > 0.62 || sample.pisteFactor > 0.08) continue;

      const s = 0.8 + rng() * 2.2;
      // Embed boulders solidly into steep valley slopes
      const rockSink = (0.42 + sample.slopeAngle * 0.75) * s;
      this.tmpPos.set(x, sample.height - rockSink, z);
      this.tmpEuler.set((rng() - 0.5) * 0.3, rng() * Math.PI * 2, (rng() - 0.5) * 0.3);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpScale.set(s * (0.85 + rng() * 0.4), s * (0.7 + rng() * 0.5), s * (0.85 + rng() * 0.4));
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      rockTransforms.push(this.tmpMat.clone());

      if (offset < profile.halfWidth + 44) {
        colliders.push({ x, z, radius: 0.78 * s });
      }
    }

    // 3. Piste edge boundary marker poles (every 34 m on both sides)
    for (let z = zStart - 16; z > zEnd; z -= 34) {
      const profile = getPisteProfile(z);
      for (const side of [-1, 1]) {
        const x = profile.centerX + side * (profile.halfWidth - 0.5);
        const sample = sampleTerrain(x, z, this.tmpNormal);
        this.tmpPos.set(x, sample.height - 0.08, z);
        this.tmpEuler.set(0, 0, -side * 0.08);
        this.tmpQuat.setFromEuler(this.tmpEuler);
        this.tmpScale.set(1, 1, 1);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        markerTransforms.push(this.tmpMat.clone());
      }
    }

    // 4. Orange safety netting panels on sharper outer bends
    const segStep = 4.4;
    for (let z = zStart - 22; z > zEnd + 22; z -= 42) {
      const pPrev = getPisteProfile(z + 10);
      const pCurr = getPisteProfile(z);
      const pNext = getPisteProfile(z - 10);
      const slopePrev = pCurr.centerX - pPrev.centerX;
      const slopeNext = pNext.centerX - pCurr.centerX;
      const curvature = slopeNext - slopePrev;

      if (Math.abs(curvature) < 0.055) continue;

      // Place safety netting along the outside of the turn
      const outerSide = curvature > 0 ? -1 : 1;
      const panelCount = 5;
      for (let p = 0; p < panelCount; p++) {
        const pz = z - p * segStep;
        const prof = getPisteProfile(pz);
        const profAhead = getPisteProfile(pz - segStep);
        const dx = profAhead.centerX - prof.centerX;
        const tangentYaw = Math.atan2(dx, -segStep) + Math.PI * 0.5;
        const px = prof.centerX + outerSide * (prof.halfWidth + 1.6);
        const sample = sampleTerrain(px, pz, this.tmpNormal);
        const pxAhead = profAhead.centerX + outerSide * (profAhead.halfWidth + 1.6);
        const sampleAhead = sampleTerrain(pxAhead, pz - segStep, this.tmpNormal);
        const panelPitch = Math.atan2(sampleAhead.height - sample.height, segStep);

        this.tmpPos.set(px, sample.height - 0.16, pz);
        this.tmpEuler.set(0, tangentYaw, -panelPitch * 0.85);
        this.tmpQuat.setFromEuler(this.tmpEuler);
        this.tmpScale.set(1, 1, 1);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        netTransforms.push(this.tmpMat.clone());

        // Support post at start of each panel (and end of last)
        const postCount = p === panelCount - 1 ? 2 : 1;
        for (let k = 0; k < postCount; k++) {
          const t = k === 0 ? -2.2 : 2.2;
          const postX = px + Math.cos(tangentYaw) * t;
          const postZ = pz - Math.sin(tangentYaw) * t;
          const postSample = sampleTerrain(postX, postZ, this.tmpNormal);
          this.tmpPos.set(postX, postSample.height - 0.08, postZ);
          this.tmpQuat.identity();
          this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
          postTransforms.push(this.tmpMat.clone());
        }
      }
    }

    this.addInstancedMesh(zoneGroup, this.pineGeo, this.vertexColorMat, pineTransforms, true, true);
    this.addInstancedMesh(zoneGroup, this.rockGeo, this.vertexColorMat, rockTransforms, true, true);
    this.addInstancedMesh(zoneGroup, this.markerGeos[piste.id], this.vertexColorMat, markerTransforms, true, false);
    this.addInstancedMesh(zoneGroup, this.netPanelGeo, this.netMat, netTransforms, false, true);
    this.addInstancedMesh(zoneGroup, this.netPostGeo, this.postMat, postTransforms, true, false);

    return { group: zoneGroup, colliders };
  }

  private addInstancedMesh(
    parent: THREE.Group,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    transforms: THREE.Matrix4[],
    castShadow: boolean,
    receiveShadow: boolean,
  ): void {
    if (transforms.length === 0) return;
    const mesh = new THREE.InstancedMesh(geometry, material, transforms.length);
    for (let i = 0; i < transforms.length; i++) {
      mesh.setMatrixAt(i, transforms[i]);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.frustumCulled = false;
    parent.add(mesh);
  }

  dispose(): void {
    for (const zone of this.zones.values()) {
      this.group.remove(zone.group);
      zone.group.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) {
          obj.dispose();
        }
      });
    }
    this.zones.clear();
    this.pineGeo.dispose();
    this.rockGeo.dispose();
    this.markerGeos.green.dispose();
    this.markerGeos.red.dispose();
    this.markerGeos.black.dispose();
    this.netPanelGeo.dispose();
    this.netPostGeo.dispose();
    this.vertexColorMat.dispose();
    this.netMat.dispose();
    this.postMat.dispose();
    this.netTexture.dispose();
  }
}
