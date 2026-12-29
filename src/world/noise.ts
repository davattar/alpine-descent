// Deterministic seeded 2D gradient noise (zero allocations per sample).
const PERM = new Uint8Array(512);
const GRAD_X = new Float32Array([1, -1, 1, -1, 1, -1, 0, 0]);
const GRAD_Z = new Float32Array([1, 1, -1, -1, 0, 0, 1, -1]);

(function seedPermutation(seed: number): void {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;

  let s = seed >>> 0;
  for (let i = 255; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }

  for (let i = 0; i < 512; i++) {
    PERM[i] = p[i & 255];
  }
})(20261228);

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + t * (b - a);
}

function gradDot(hash: number, x: number, z: number): number {
  const g = hash & 7;
  return GRAD_X[g] * x + GRAD_Z[g] * z;
}

/** Smooth 2D gradient noise in roughly [-1, 1]. */
export function noise2D(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;

  const X = xi & 255;
  const Z = zi & 255;

  const u = fade(xf);
  const v = fade(zf);

  const aa = PERM[PERM[X] + Z];
  const ab = PERM[PERM[X] + Z + 1];
  const ba = PERM[PERM[X + 1] + Z];
  const bb = PERM[PERM[X + 1] + Z + 1];

  const x1 = lerp(gradDot(aa, xf, zf), gradDot(ba, xf - 1, zf), u);
  const x2 = lerp(gradDot(ab, xf, zf - 1), gradDot(bb, xf - 1, zf - 1), u);
  return lerp(x1, x2, v);
}

/** Fractional Brownian motion in roughly [-1, 1]. */
export function fbm2D(
  x: number,
  z: number,
  octaves = 4,
  lacunarity = 2.02,
  gain = 0.5,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    sum += noise2D(x * freq, z * freq) * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }

  return norm > 0 ? sum / norm : 0;
}

/** Ridged multifractal noise in [0, 1] suited for alpine rock ridges and peaks. */
export function ridged2D(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise2D(x * freq, z * freq));
    sum += n * n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.08;
  }

  return norm > 0 ? sum / norm : 0;
}
