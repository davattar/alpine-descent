import * as THREE from 'three';
import type { TuningConfig } from '../core/types';

export const SUN_DIRECTION = new THREE.Vector3(0.46, 0.28, -0.84).normalize();

/**
 * Manages the Three.js WebGLRenderer, ACESFilmic tone mapping, procedural alpine sky dome,
 * raking late-morning sun with rider-following shadows, and atmospheric exponential fog.
 */
export class SceneRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly fog: THREE.FogExp2;

  private readonly skyMesh: THREE.Mesh;
  private readonly shadowExtent = 42;
  private readonly shadowMapSize = 2048;

  constructor(canvas: HTMLCanvasElement, tuning: TuningConfig) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#c8dff2');

    this.fog = new THREE.FogExp2('#d3e4f4', tuning.fogDensity);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(
      tuning.baseFov,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.2,
      2400,
    );

    // Procedural alpine sky dome
    this.skyMesh = this.createSkyDome();
    this.scene.add(this.skyMesh);

    // Cool sky / cool-blue snow bounce hemisphere light for crisp blue alpine shadows
    this.hemiLight = new THREE.HemisphereLight('#a8d0ff', '#6a84b0', 0.95);
    this.scene.add(this.hemiLight);

    // Warm late-morning raking directional sunlight
    this.sunLight = new THREE.DirectionalLight('#fff2dc', 2.65);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize);
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.04;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 280;
    this.sunLight.shadow.camera.left = -this.shadowExtent;
    this.sunLight.shadow.camera.right = this.shadowExtent;
    this.sunLight.shadow.camera.top = this.shadowExtent;
    this.sunLight.shadow.camera.bottom = -this.shadowExtent;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
  }

  private createSkyDome(): THREE.Mesh {
    const geometry = new THREE.SphereGeometry(1800, 32, 20);
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uSunDir: { value: SUN_DIRECTION.clone() },
        uZenithColor: { value: new THREE.Color('#194c9c') },
        uMidColor: { value: new THREE.Color('#5e9bd9') },
        uHorizonColor: { value: new THREE.Color('#d9e8f5') },
        uSunColor: { value: new THREE.Color('#fff5dc') },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform vec3 uZenithColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunColor;
        varying vec3 vWorldDir;

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y, 0.0, 1.0);

          vec3 sky = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.34, h));
          sky = mix(sky, uZenithColor, smoothstep(0.28, 0.92, h));

          // Soft alpine horizon mist glow
          float horizonBand = pow(1.0 - abs(dir.y), 6.0);
          sky = mix(sky, uHorizonColor, horizonBand * 0.35);

          // Atmospheric sun halo + sharp solar disc
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float haloWide = pow(sunDot, 12.0) * 0.24;
          float haloTight = pow(sunDot, 160.0) * 0.65;
          float sunDisc = smoothstep(0.9986, 0.9994, sunDot) * 2.2;
          sky += uSunColor * (haloWide + haloTight + sunDisc);

          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = -10;
    return mesh;
  }

  /** Keeps shadow frustum centered on rider (texel-snapped to eliminate shimmer). */
  updateFollowTargets(riderPos: THREE.Vector3): void {
    const texelWorldSize = (this.shadowExtent * 2) / this.shadowMapSize;
    const tx = Math.round(riderPos.x / texelWorldSize) * texelWorldSize;
    const ty = Math.round(riderPos.y / texelWorldSize) * texelWorldSize;
    const tz = Math.round(riderPos.z / texelWorldSize) * texelWorldSize;

    this.sunLight.target.position.set(tx, ty, tz);
    this.sunLight.position.set(tx, ty, tz).addScaledVector(SUN_DIRECTION, 110);
    this.skyMesh.position.copy(this.camera.position);
  }

  resize(): void {
    const width = window.innerWidth;
    const height = Math.max(1, window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.renderer.dispose();
  }
}
