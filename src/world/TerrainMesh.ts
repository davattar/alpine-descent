import * as THREE from 'three';
import { WORLD_CONFIG } from '../core/config';
import { fbm2D } from './noise';
import { SUN_DIRECTION } from '../render/SceneRenderer';
import type { SnowTrailSystem } from '../render/SnowTrailSystem';
import { getPisteProfile, sampleTerrain } from './TerrainMath';

function createCorduroyBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // Subtle corduroy ribs running downhill (along V) + fine sparkling snow grain
        const rib = Math.sin((x / size) * Math.PI * 2 * 18) * 0.5 + 0.5;
        const grain =
          Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        const rand = grain - Math.floor(grain);
        const value = Math.floor(105 + rib * 92 + (rand - 0.5) * 42);
        const clamped = Math.max(0, Math.min(255, value));
        const idx = (y * size + x) * 4;
        data[idx] = clamped;
        data[idx + 1] = clamped;
        data[idx + 2] = clamped;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Streaming procedural alpine terrain manager with snow/corduroy/rock vertex blending.
 */
export class TerrainMesh {
  readonly group = new THREE.Group();
  private readonly chunks = new Map<number, THREE.Mesh>();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly bumpTex: THREE.CanvasTexture;
  private readonly tmpNormal = new THREE.Vector3();

  private readonly cPiste = new THREE.Color('#eef4fc');
  private readonly cPowder = new THREE.Color('#fafcff');
  private readonly cShadowSnow = new THREE.Color('#dce8f5');
  private readonly cRockDark = new THREE.Color('#475162');
  private readonly cRockLight = new THREE.Color('#6b7586');
  private readonly cWork = new THREE.Color();
  private readonly cRock = new THREE.Color();

  constructor(trailSystem?: SnowTrailSystem) {
    this.bumpTex = createCorduroyBumpTexture();
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      bumpMap: this.bumpTex,
      bumpScale: 0.14,
      roughness: 0.72,
      metalness: 0.02,
    });

    if (trailSystem) {
      this.material.customProgramCacheKey = () => 'alpine-terrain-trails-rock-v2';
      this.material.onBeforeCompile = (shader) => {
        shader.uniforms.uTrailTex = trailSystem.uniforms.uTrailTex;
        shader.uniforms.uTrailOrigin = trailSystem.uniforms.uTrailOrigin;
        shader.uniforms.uTrailSize = trailSystem.uniforms.uTrailSize;
        shader.uniforms.uSunDir = { value: SUN_DIRECTION.clone() };

        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            varying vec3 vAlpineWorldPos;
            varying vec3 vAlpineWorldNormal;`,
          )
          .replace(
            '#include <beginnormal_vertex>',
            `#include <beginnormal_vertex>
            vAlpineWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`,
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            vAlpineWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
          );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform sampler2D uTrailTex;
            uniform vec2 uTrailOrigin;
            uniform float uTrailSize;
            uniform vec3 uSunDir;
            varying vec3 vAlpineWorldPos;
            varying vec3 vAlpineWorldNormal;

            float alpine_hash21(vec2 p) {
              p = fract(p * vec2(123.34, 456.21));
              p += dot(p, p + 45.32);
              return fract(p.x * p.y);
            }

            float alpine_hash31(vec3 p) {
              p = fract(p * 0.1031);
              p += dot(p, p.yzx + 33.33);
              return fract((p.x + p.y) * p.z);
            }

            float alpine_noise2(vec2 p) {
              vec2 i = floor(p);
              vec2 f = fract(p);
              vec2 u = f * f * (3.0 - 2.0 * f);
              return mix(
                mix(alpine_hash21(i), alpine_hash21(i + vec2(1.0, 0.0)), u.x),
                mix(alpine_hash21(i + vec2(0.0, 1.0)), alpine_hash21(i + vec2(1.0, 1.0)), u.x),
                u.y
              );
            }

            float alpine_fbm(vec2 p) {
              float v = 0.0;
              float a = 0.5;
              for (int i = 0; i < 3; i++) {
                v += a * alpine_noise2(p);
                p = p * 2.05 + vec2(17.1, 31.7);
                a *= 0.5;
              }
              return v;
            }`,
          )
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            vec3 alpineN = normalize(vAlpineWorldNormal);
            float alpineSlope = 1.0 - clamp(alpineN.y, 0.0, 1.0);
            float alpineAlt = clamp((vAlpineWorldPos.y - 1800.0) / 1100.0, 0.0, 1.0);

            // Striated alpine granite rock vs wind-packed snow ledges
            float rockNoise = alpine_fbm(vAlpineWorldPos.xz * 0.055 + vec2(vAlpineWorldPos.y * 0.085));
            float rockStrata = 0.5 + 0.5 * sin(vAlpineWorldPos.y * 0.65 + rockNoise * 6.5);
            float fineCracks = alpine_noise2(vAlpineWorldPos.xz * 0.28 + vec2(vAlpineWorldPos.y * 0.36));
            float alpineRockMask = smoothstep(0.11, 0.28, alpineSlope + (rockNoise - 0.5) * 0.09 - alpineAlt * 0.03);
            vec3 rockDark = vec3(0.24, 0.28, 0.34);
            vec3 rockLight = vec3(0.46, 0.50, 0.56);
            vec3 rockCol = mix(rockDark, rockLight, rockStrata * 0.62 + fineCracks * 0.38);
            // Dust snow pockets onto flatter rock ledges
            float ledgeSnow = smoothstep(0.22, 0.13, alpineSlope) * smoothstep(0.45, 0.72, rockNoise);
            rockCol = mix(rockCol, vec3(0.88, 0.92, 0.97), ledgeSnow * 0.68);
            diffuseColor.rgb = mix(diffuseColor.rgb, rockCol, alpineRockMask);

            // Persistent dynamic carved snow tracks (only on snow surfaces)
            float alpineSnowMask = 1.0 - alpineRockMask;
            vec2 tUv = (vAlpineWorldPos.xz - uTrailOrigin) / uTrailSize;
            float edgeX = smoothstep(0.0, 0.08, tUv.x) * smoothstep(1.0, 0.92, tUv.x);
            float edgeY = smoothstep(0.0, 0.08, tUv.y) * smoothstep(1.0, 0.92, tUv.y);
            float trailFade = edgeX * edgeY * alpineSnowMask;
            float alpineGroove = 0.0;
            if (trailFade > 0.001) {
              float dC = texture2D(uTrailTex, tUv).a;
              float px = 2.0 / 1024.0;
              float dR = texture2D(uTrailTex, tUv + vec2(px, 0.0)).a;
              float dL = texture2D(uTrailTex, tUv - vec2(px, 0.0)).a;
              float dD = texture2D(uTrailTex, tUv + vec2(0.0, px)).a;
              float dU = texture2D(uTrailTex, tUv - vec2(0.0, px)).a;
              vec2 grad = vec2(dR - dL, dD - dU);
              vec2 sun2D = normalize(vec2(0.46, -0.84));
              float relief = dot(grad, sun2D);
              alpineGroove = clamp(dC, 0.0, 1.0) * trailFade;
              vec3 shadowBlue = vec3(0.50, 0.64, 0.84);
              diffuseColor.rgb = mix(diffuseColor.rgb, shadowBlue, alpineGroove * 0.44);
              diffuseColor.rgb *= 1.0 + clamp(relief * trailFade * 0.34, -0.18, 0.14);
            }

            // Delicate pinpoint sunlit snow crystal sparkles (paillettes au soleil)
            float camDist = length(cameraPosition - vAlpineWorldPos);
            float sparkleFade = smoothstep(70.0, 5.0, camDist) * alpineSnowMask;
            if (sparkleFade > 0.01) {
              vec3 spCoord = vAlpineWorldPos * 24.0;
              vec3 cell = floor(spCoord);
              vec3 fCell = fract(spCoord) - 0.5;
              float rnd1 = alpine_hash31(cell);
              float rnd2 = alpine_hash31(cell + vec3(13.7, 29.1, 7.3));
              // Soft pinpoint dot inside cell eliminates square voxel artifacts
              float pinDot = smoothstep(0.42, 0.06, length(fCell));
              vec3 microN = normalize(alpineN + vec3(rnd1 - 0.5, 0.12, rnd2 - 0.5) * 1.15);
              vec3 viewDir = normalize(cameraPosition - vAlpineWorldPos);
              vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
              float glint = pow(max(dot(microN, halfVec), 0.0), 48.0);
              float sparkleMask = step(0.84, rnd1);
              diffuseColor.rgb += vec3(1.0, 0.97, 0.91) * glint * pinDot * sparkleMask * sparkleFade * 0.95;
            }`,
          )
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>
            roughnessFactor = mix(0.66, 0.88, alpineRockMask);
            roughnessFactor = mix(roughnessFactor, 0.52, alpineGroove * 0.65);`,
          );
      };
    }
  }

  /** Disposes all loaded terrain chunks and rebuilds immediately for the active piste. */
  rebuild(riderZ: number): void {
    for (const mesh of this.chunks.values()) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
    }
    this.chunks.clear();
    this.update(riderZ);
  }

  /** Ensures chunks covering the rider's current view range exist and disposes distant ones. */
  update(riderZ: number): void {
    const L = WORLD_CONFIG.chunkLength;
    const currentIndex = Math.floor(-riderZ / L);
    const minIndex = Math.max(-1, currentIndex - WORLD_CONFIG.chunksBehind);
    const maxIndex = Math.min(
      Math.ceil(WORLD_CONFIG.runLength / L) + 3,
      currentIndex + WORLD_CONFIG.chunksAhead,
    );

    for (let idx = minIndex; idx <= maxIndex; idx++) {
      if (!this.chunks.has(idx)) {
        const mesh = this.buildChunk(idx);
        this.chunks.set(idx, mesh);
        this.group.add(mesh);
      }
    }

    for (const [idx, mesh] of this.chunks.entries()) {
      if (idx < minIndex || idx > maxIndex) {
        this.group.remove(mesh);
        mesh.geometry.dispose();
        this.chunks.delete(idx);
      }
    }
  }

  private buildChunk(chunkIndex: number): THREE.Mesh {
    const L = WORLD_CONFIG.chunkLength;
    const W = WORLD_CONFIG.chunkWidth;
    const segX = WORLD_CONFIG.chunkSegX;
    const segZ = WORLD_CONFIG.chunkSegZ;

    const zStart = -chunkIndex * L;

    const vertCount = (segX + 1) * (segZ + 1);
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const colors = new Float32Array(vertCount * 3);

    let vIdx = 0;
    for (let iz = 0; iz <= segZ; iz++) {
      const tz = iz / segZ;
      const z = zStart - tz * L;
      const profile = getPisteProfile(z);
      // Deterministic row centering solely from z ensures seamless chunk borders
      const rowCenterX = profile.centerX;

      for (let ix = 0; ix <= segX; ix++) {
        // Non-linear X distribution: denser near the piste, wider out on the cliffs
        const s = (ix / segX) * 2 - 1; // -1 .. 1
        const curved = Math.sign(s) * (Math.abs(s) * 0.58 + Math.pow(Math.abs(s), 1.85) * 0.42);
        const x = rowCenterX + curved * (W * 0.5);

        const sample = sampleTerrain(x, z, this.tmpNormal);

        positions[vIdx * 3] = x;
        positions[vIdx * 3 + 1] = sample.height;
        positions[vIdx * 3 + 2] = z;

        normals[vIdx * 3] = sample.normal.x;
        normals[vIdx * 3 + 1] = sample.normal.y;
        normals[vIdx * 3 + 2] = sample.normal.z;

        uvs[vIdx * 2] = (x - profile.centerX) / 8;
        uvs[vIdx * 2 + 1] = z / 8;

        // Blend groomed corduroy snow, fresh powder edges, and steep alpine granite rock
        const edgeBand = Math.exp(-Math.pow((sample.pisteFactor - 0.35) / 0.28, 2));
        this.cWork.copy(this.cPowder).lerp(this.cPiste, sample.pisteFactor);

        // Subtle cool tint right at the piste grooming berm for clear trail readability
        this.cWork.lerp(this.cShadowSnow, edgeBand * 0.22);

        const rockNoise = fbm2D(x * 0.045, z * 0.045, 2) * 0.5 + 0.5;
        const slopeRock = smoothstep(0.42, 0.72, sample.slopeAngle) * (1 - sample.pisteFactor * 0.94);
        const rockMix = clamp01(slopeRock * (0.78 + rockNoise * 0.42));

        if (rockMix > 0.01) {
          this.cRock.copy(this.cRockDark).lerp(this.cRockLight, rockNoise);
          this.cWork.lerp(this.cRock, rockMix);
        }

        // Subtle height/macro tonal variation on distant snowfields
        const snowTint = fbm2D(x * 0.012 + 4.2, z * 0.012 - 1.9, 2);
        if (snowTint > 0.15 && rockMix < 0.2) {
          this.cWork.lerp(this.cShadowSnow, (snowTint - 0.15) * 0.18);
        }

        colors[vIdx * 3] = this.cWork.r;
        colors[vIdx * 3 + 1] = this.cWork.g;
        colors[vIdx * 3 + 2] = this.cWork.b;
        vIdx++;
      }
    }

    const indexCount = segX * segZ * 6;
    const indices = new Uint32Array(indexCount);
    let ptr = 0;
    const stride = segX + 1;
    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iz * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        // Counter-clockwise winding viewed from +Y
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
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeBoundingSphere();

    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.receiveShadow = true;
    // Prevent shadow acne on bright snow slopes
    mesh.castShadow = false;
    mesh.name = `terrain_chunk_${chunkIndex}`;
    return mesh;
  }

  dispose(): void {
    for (const mesh of this.chunks.values()) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
    }
    this.chunks.clear();
    this.material.dispose();
    this.bumpTex.dispose();
  }
}
