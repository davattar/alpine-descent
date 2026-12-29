import * as THREE from 'three';
import type { RiderState } from '../core/types';

const MAX_PARTICLES = 1400;

/**
 * GPU-accelerated snow spray & spindrift particle pool:
 * - Rooster-tail carving/skidding plumes projected opposite the active edge
 * - Fine spindrift mist bursting radially on jump landings
 */
export class SnowSpraySystem {
  readonly points: THREE.Points;

  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly velocities = new Float32Array(MAX_PARTICLES * 3);
  private readonly ages = new Float32Array(MAX_PARTICLES);
  private readonly lifetimes = new Float32Array(MAX_PARTICLES);
  private readonly sizes = new Float32Array(MAX_PARTICLES);
  private readonly alphas = new Float32Array(MAX_PARTICLES);

  private readonly posAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;

  private readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.BufferGeometry;

  private cursor = 0;
  private emitCarry = 0;
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();

  constructor() {
    this.ages.fill(1);
    this.lifetimes.fill(1);

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aSize', this.sizeAttr);
    this.geometry.setAttribute('aAlpha', this.alphaAttr);
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10000);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uColorWarm: { value: new THREE.Color('#fffdf8') },
        uColorCool: { value: new THREE.Color('#cfe0f5') },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        varying float vAlpha;

        void main() {
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * (340.0 / max(1.0, -mvPosition.z)), 1.0, 96.0);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColorWarm;
        uniform vec3 uColorCool;
        varying float vAlpha;

        void main() {
          if (vAlpha <= 0.005) discard;
          vec2 c = gl_PointCoord - vec2(0.5);
          float dist = length(c) * 2.0;
          if (dist > 1.0) discard;

          float soft = pow(1.0 - dist, 1.75);
          // Subtle sunlit top vs cool shadow underside inside each puff
          float topLight = clamp(0.5 - c.y * 1.35, 0.0, 1.0);
          vec3 col = mix(uColorCool, uColorWarm, 0.45 + topLight * 0.55);
          gl_FragColor = vec4(col, soft * vAlpha);
        }
      `,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  reset(): void {
    this.ages.fill(1);
    this.lifetimes.fill(1);
    this.alphas.fill(0);
    this.sizes.fill(0);
    this.emitCarry = 0;
    this.alphaAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
  }

  emitFromRider(state: RiderState, normal: THREE.Vector3, dt: number): void {
    if (!state.grounded || state.speed < 3.2) return;

    const powderBonus = 1 + (1 - state.onPisteFactor) * 1.1;
    const speedFactor = Math.min(1.6, state.speed / 16);
    const activity =
      state.skidFactor * 1.65 +
      state.carvingFactor * 0.72 +
      state.snowplowFactor * 0.85;

    if (activity < 0.08) return;

    const rate = activity * speedFactor * powderBonus * (state.mode === 'snowboard' ? 145 : 120);
    this.emitCarry += rate * dt;
    const count = Math.min(28, Math.floor(this.emitCarry));
    this.emitCarry -= count;
    if (count <= 0) return;

    this.forward.set(Math.sin(state.heading), 0, -Math.cos(state.heading));
    this.right.set(Math.cos(state.heading), 0, Math.sin(state.heading));

    // Spray shoots opposite the active carving edge / skid direction
    const dirRef = Math.abs(state.edgeAngle) > 0.06 ? state.edgeAngle : state.boardYawSlip || 1;
    const spraySide = -Math.sign(dirRef);

    for (let i = 0; i < count; i++) {
      let ox = 0;
      let oz = 0;
      let localSpraySide = spraySide;

      if (state.mode === 'ski') {
        if (state.snowplowFactor > 0.25) {
          localSpraySide = i % 2 === 0 ? -1 : 1;
          ox = -localSpraySide * (0.28 + state.snowplowFactor * 0.14);
        } else {
          ox = -spraySide * 0.22;
        }
        oz = (Math.random() - 0.3) * 0.85;
      } else {
        // Along the full length of the snowboard edge during carving/skidding
        const along = (Math.random() - 0.5) * 1.35;
        const yaw = state.boardYawSlip;
        ox = Math.sin(yaw) * along;
        oz = Math.cos(yaw) * along;
      }

      const px = state.position.x + this.right.x * ox + this.forward.x * oz;
      const py = state.position.y + 0.08 + Math.random() * 0.12;
      const pz = state.position.z + this.right.z * ox + this.forward.z * oz;

      const outSpeed = (1.6 + state.skidFactor * 4.2 + state.carvingFactor * 2.2) * (0.55 + Math.random() * 0.75);
      const lift = (1.1 + state.skidFactor * 2.6 + Math.random() * 1.5) * Math.min(1.4, speedFactor);
      const fwdCarry = state.speed * (0.18 + Math.random() * 0.22);

      const vx =
        this.right.x * localSpraySide * outSpeed +
        normal.x * lift +
        this.forward.x * fwdCarry +
        (Math.random() - 0.5) * 1.4;
      const vy =
        normal.y * lift +
        Math.random() * 1.2;
      const vz =
        this.right.z * localSpraySide * outSpeed +
        normal.z * lift +
        this.forward.z * fwdCarry +
        (Math.random() - 0.5) * 1.4;

      const life = 0.38 + Math.random() * 0.42 + state.skidFactor * 0.22;
      const size = (0.42 + Math.random() * 0.48) * (0.75 + state.skidFactor * 0.65) * Math.min(1.3, powderBonus);

      this.spawn(px, py, pz, vx, vy, vz, life, size);
    }
  }

  emitLandingBurst(pos: THREE.Vector3, normal: THREE.Vector3, impact: number): void {
    if (impact <= 0.1) return;
    const count = Math.round(35 + impact * 75);
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const radius = 0.35 + Math.random() * 0.5;
      const spreadSpeed = (1.8 + impact * 4.8) * (0.5 + Math.random() * 0.75);
      const lift = (0.9 + impact * 2.9) * (0.4 + Math.random() * 0.8);

      const px = pos.x + Math.cos(angle) * radius;
      const py = pos.y + 0.08 + Math.random() * 0.15;
      const pz = pos.z + Math.sin(angle) * radius;

      const vx = Math.cos(angle) * spreadSpeed + normal.x * lift;
      const vy = normal.y * lift + Math.random() * 0.9;
      const vz = Math.sin(angle) * spreadSpeed + normal.z * lift;

      const life = 0.48 + Math.random() * 0.52 + impact * 0.25;
      const size = 0.5 + Math.random() * 0.6 + impact * 0.4;
      this.spawn(px, py, pz, vx, vy, vz, life, size);
    }
  }

  private spawn(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
  ): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;

    const i3 = i * 3;
    this.positions[i3] = px;
    this.positions[i3 + 1] = py;
    this.positions[i3 + 2] = pz;
    this.velocities[i3] = vx;
    this.velocities[i3 + 1] = vy;
    this.velocities[i3 + 2] = vz;

    this.ages[i] = 0;
    this.lifetimes[i] = life;
    this.sizes[i] = size;
    this.alphas[i] = 0.78;
  }

  update(dt: number): void {
    const drag = Math.exp(-2.8 * dt);
    const grav = 6.2;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const life = this.lifetimes[i];
      if (this.ages[i] >= life) {
        this.alphas[i] = 0;
        continue;
      }

      const age = this.ages[i] + dt;
      this.ages[i] = age;
      if (age >= life) {
        this.alphas[i] = 0;
        continue;
      }

      const i3 = i * 3;
      this.velocities[i3] *= drag;
      this.velocities[i3 + 1] = this.velocities[i3 + 1] * drag - grav * dt;
      this.velocities[i3 + 2] *= drag;

      this.positions[i3] += this.velocities[i3] * dt;
      this.positions[i3 + 1] += this.velocities[i3 + 1] * dt;
      this.positions[i3 + 2] += this.velocities[i3 + 2] * dt;

      // Expand puff gradually and fade out gracefully
      const t = age / life;
      const fadeIn = Math.min(1, t * 7.0);
      const fadeOut = Math.pow(1 - t, 1.5);
      this.alphas[i] = fadeIn * fadeOut * 0.72;
      this.sizes[i] += dt * 1.15;
    }

    this.posAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
