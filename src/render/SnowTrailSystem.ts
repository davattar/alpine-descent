import * as THREE from 'three';
import type { RiderState } from '../core/types';

export interface SnowTrailUniforms {
  uTrailTex: { value: THREE.CanvasTexture };
  uTrailOrigin: { value: THREE.Vector2 };
  uTrailSize: { value: number };
}

/**
 * Dynamic world-locked snow track texture anchored around the rider.
 * Scrolls seamlessly by exact integer texels so carved tracks remain pinned to the slope.
 * - Ski mode: two crisp parallel recessed edges (widening slightly in snowplow V).
 * - Snowboard mode: single deep carved trench widening into a broad swept swath during transverse skids.
 */
export class SnowTrailSystem {
  readonly textureSize = 1024;
  readonly patchSize = 96; // world meters covered by the rolling patch
  readonly worldPerPixel: number;
  readonly uniforms: SnowTrailUniforms;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly scratchCanvas: HTMLCanvasElement;
  private readonly scratchCtx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;

  private originX = -48;
  private originZ = -48;
  private dirty = false;

  constructor() {
    this.worldPerPixel = this.patchSize / this.textureSize;

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.textureSize;
    this.canvas.height = this.textureSize;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not acquire 2D context for SnowTrailSystem.');
    }
    this.ctx = ctx;

    this.scratchCanvas = document.createElement('canvas');
    this.scratchCanvas.width = this.textureSize;
    this.scratchCanvas.height = this.textureSize;
    const scratchCtx = this.scratchCanvas.getContext('2d');
    if (!scratchCtx) {
      throw new Error('Could not acquire scratch 2D context for SnowTrailSystem.');
    }
    this.scratchCtx = scratchCtx;

    this.texture = new THREE.CanvasTexture(this.canvas);
    // Keep canvas Y aligned directly with world +Z so shader UV sampling never flips.
    this.texture.flipY = false;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;

    this.uniforms = {
      uTrailTex: { value: this.texture },
      uTrailOrigin: { value: new THREE.Vector2(this.originX, this.originZ) },
      uTrailSize: { value: this.patchSize },
    };

    this.reset(0, 0);
  }

  reset(x: number, z: number): void {
    const half = this.patchSize * 0.5;
    this.originX = Math.round((x - half) / this.worldPerPixel) * this.worldPerPixel;
    this.originZ = Math.round((z - half) / this.worldPerPixel) * this.worldPerPixel;
    this.uniforms.uTrailOrigin.value.set(this.originX, this.originZ);
    this.ctx.clearRect(0, 0, this.textureSize, this.textureSize);
    this.texture.needsUpdate = true;
    this.dirty = false;
  }

  stampLanding(x: number, z: number, impact: number): void {
    if (impact <= 0.12) return;
    const px = this.worldToPixelX(x);
    const py = this.worldToPixelZ(z);
    if (px < -30 || px > this.textureSize + 30 || py < -30 || py > this.textureSize + 30) {
      return;
    }

    const radius = (0.75 + impact * 1.35) / this.worldPerPixel;
    const grad = this.ctx.createRadialGradient(px, py, radius * 0.15, px, py, radius);
    const alpha = Math.min(0.85, 0.35 + impact * 0.55);
    grad.addColorStop(0, `rgba(255, 255, 255, ${alpha.toFixed(3)})`);
    grad.addColorStop(0.65, `rgba(255, 255, 255, ${(alpha * 0.45).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');

    this.ctx.save();
    this.ctx.globalCompositeOperation = 'source-over';
    this.ctx.fillStyle = grad;
    this.ctx.beginPath();
    this.ctx.arc(px, py, radius, 0, Math.PI * 2);
    this.ctx.fill();
    this.ctx.restore();
    this.dirty = true;
  }

  update(state: RiderState, prevX: number, prevZ: number): void {
    // Scroll texture when rider drifts > 3.5 m from patch center
    const centerX = this.originX + this.patchSize * 0.5;
    const centerZ = this.originZ + this.patchSize * 0.5;
    const deltaX = state.position.x - centerX;
    const deltaZ = state.position.z - centerZ;

    if (Math.hypot(deltaX, deltaZ) > 3.5) {
      const dxPx = Math.round(deltaX / this.worldPerPixel);
      const dzPx = Math.round(deltaZ / this.worldPerPixel);
      if (dxPx !== 0 || dzPx !== 0) {
        this.scrollByPixels(dxPx, dzPx);
      }
    }

    if (state.grounded) {
      const moveDist = Math.hypot(state.position.x - prevX, state.position.z - prevZ);
      if (moveDist > 0.04 && moveDist < 12) {
        this.stampTracks(state, prevX, prevZ);
      }
    }

    if (this.dirty) {
      this.texture.needsUpdate = true;
      this.dirty = false;
    }
  }

  private scrollByPixels(dxPx: number, dzPx: number): void {
    const size = this.textureSize;
    this.scratchCtx.clearRect(0, 0, size, size);
    this.scratchCtx.drawImage(this.canvas, 0, 0);

    this.ctx.clearRect(0, 0, size, size);
    // Shift existing pixels opposite to rider movement so world tracks stay stationary
    this.ctx.drawImage(this.scratchCanvas, -dxPx, -dzPx);

    this.originX += dxPx * this.worldPerPixel;
    this.originZ += dzPx * this.worldPerPixel;
    this.uniforms.uTrailOrigin.value.set(this.originX, this.originZ);
    this.dirty = true;
  }

  private stampTracks(state: RiderState, prevX: number, prevZ: number): void {
    const rightX = Math.cos(state.heading);
    const rightZ = Math.sin(state.heading);
    const powderBoost = 1 + (1 - state.onPisteFactor) * 0.65;
    const edgeLoad = Math.min(1, Math.abs(state.edgeAngle) / 0.85);
    const ctx = this.ctx;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (state.mode === 'ski') {
      // Two crisp parallel ski tracks widening slightly during snowplow V braking
      const halfStance = 0.24 + state.snowplowFactor * 0.14;
      const trackWidthPx =
        ((0.15 + edgeLoad * 0.06 + state.skidFactor * 0.26) * powderBoost) / this.worldPerPixel;
      const alpha = Math.min(0.92, (0.44 + edgeLoad * 0.24 + state.skidFactor * 0.28) * Math.min(1.25, powderBoost));

      // Subtle feathered wide skid smudge on hockey stops
      if (state.skidFactor > 0.18) {
        const smearPx = ((0.55 + state.skidFactor * 0.85) * powderBoost) / this.worldPerPixel;
        ctx.strokeStyle = `rgba(255, 255, 255, ${(state.skidFactor * 0.34).toFixed(3)})`;
        ctx.lineWidth = smearPx;
        ctx.beginPath();
        ctx.moveTo(this.worldToPixelX(prevX), this.worldToPixelZ(prevZ));
        ctx.lineTo(this.worldToPixelX(state.position.x), this.worldToPixelZ(state.position.z));
        ctx.stroke();
      }

      ctx.strokeStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(1.8, trackWidthPx);

      for (const side of [-1, 1]) {
        const ox = rightX * halfStance * side;
        const oz = rightZ * halfStance * side;
        ctx.beginPath();
        ctx.moveTo(this.worldToPixelX(prevX + ox), this.worldToPixelZ(prevZ + oz));
        ctx.lineTo(this.worldToPixelX(state.position.x + ox), this.worldToPixelZ(state.position.z + oz));
        ctx.stroke();
      }
    } else {
      // Snowboard: single sharp carved trench widening into a broad swept swath during transverse skid
      const skidSpread = Math.abs(state.boardYawSlip) * 0.85 + state.skidFactor * 0.55;
      const baseWidthMeters = 0.26 + edgeLoad * 0.08 + skidSpread * 0.82;
      const widthPx = (baseWidthMeters * powderBoost) / this.worldPerPixel;
      const alpha = Math.min(0.95, (0.50 + edgeLoad * 0.24 + state.skidFactor * 0.28) * Math.min(1.25, powderBoost));

      // Soft outer swept powder berm when skidding sideways
      if (state.skidFactor > 0.16) {
        const outerPx = widthPx * 1.45;
        ctx.strokeStyle = `rgba(255, 255, 255, ${(state.skidFactor * 0.32).toFixed(3)})`;
        ctx.lineWidth = outerPx;
        ctx.beginPath();
        ctx.moveTo(this.worldToPixelX(prevX), this.worldToPixelZ(prevZ));
        ctx.lineTo(this.worldToPixelX(state.position.x), this.worldToPixelZ(state.position.z));
        ctx.stroke();
      }

      // Main carved groove / wide swept swath
      ctx.strokeStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(2.6, widthPx);
      ctx.beginPath();
      ctx.moveTo(this.worldToPixelX(prevX), this.worldToPixelZ(prevZ));
      ctx.lineTo(this.worldToPixelX(state.position.x), this.worldToPixelZ(state.position.z));
      ctx.stroke();
    }

    ctx.restore();
    this.dirty = true;
  }

  private worldToPixelX(wx: number): number {
    return (wx - this.originX) / this.worldPerPixel;
  }

  private worldToPixelZ(wz: number): number {
    return (wz - this.originZ) / this.worldPerPixel;
  }

  dispose(): void {
    this.texture.dispose();
  }
}
