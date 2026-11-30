/**
 * Static lighting for a sunny afternoon, sun in the upper right (stage 3). Every function
 * takes a LightConfig (default LIGHT) so themes can move the light (stage 7: night uplight).
 *
 * Everything is computed in world space from the SceneMap and baked once per resize:
 *   - canopy: diffuse from the canopy field's normal, self-shadowing toward the sun,
 *     and a darker crown underside;
 *   - path:   dappled shade cast by the canopy volumes onto the ground plane;
 *   - water:  a planar mirror of the canopy / trunks / sky, blurred with distance and
 *     jittered horizontally per row.
 * Pure: no canvas, deterministic per seed.
 */
import { clamp, hash3, lerp, smoothstep } from "./math";
import { fbm } from "./noise";
import { Layer, SCENE, canopyField, canopySide, colToU, rowToV, sampleCanopy, trunkAt, type SceneMap } from "./scene";

type Range = readonly [number, number];
export type Vec3 = readonly [number, number, number]; // (x lateral, h height, z depth)

export const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};

const SUN = norm([1, 0.62, -0.35]);

export interface LightConfig {
  /** Direction toward the light that shades the canopy. */
  sun: Vec3;
  /** Direction toward the light that casts canopy shade on the path. */
  groundSun: Vec3;
  ambient: number; diffuse: number; wrap: number; normalEps: number;
  selfShadowSteps: number; selfShadowStep: number; selfShadowK: number; undersideAO: number;
  /** Light lost toward the top of a crown (night: lanterns below only reach the lower branches). */
  topFade: number;
  castSteps: number; castK: number; shadowLo: number; shadowHi: number;
  gapFreq: readonly [number, number]; gapCut: readonly [number, number]; gapStrength: number;
  reflSamples: number; blurNear: number; blurFar: number; blurZ: readonly [number, number];
  jitterAmp: number; jitterFreq: number;
}

export const LIGHT: LightConfig = {
  /** Direction toward the sun: right (+x), up (+h), slightly behind the viewer (−z),
   *  so the blossom faces we see catch the light. */
  sun: SUN,
  groundSun: SUN,
  // Canopy
  ambient: 0.28,
  diffuse: 0.85,
  wrap: 0.35, // wrap lighting: softens the terminator so clusters read as round
  normalEps: 0.05, // world units for the gradient's central difference
  selfShadowSteps: 5,
  selfShadowStep: 0.07, // world units per march step
  selfShadowK: 2.4, // optical density of blossom clusters
  undersideAO: 0.5, // ambient left at the bottom of a crown (1 = none)
  topFade: 0,
  // Path
  castSteps: 10, // samples per canopy volume crossed by the shadow ray
  castK: 3.2,
  shadowLo: 0.25, // occlusion → shadow smoothstep edges (crisp blotch outlines)
  shadowHi: 0.6,
  // Canopy cast alone varies mostly with depth (→ stripes across the path), so a
  // world-space blotch field breaks the shade into irregular patches.
  // z frequency is lower than x to offset foreshortening, so patches read as blobs on screen.
  gapFreq: [7, 1.8] as const, // world-space (x, z) frequency of sunlit gaps
  gapCut: [0.44, 0.6] as const,
  gapStrength: 1,
  // Water
  reflSamples: 4,
  blurNear: 0.002, // horizontal blur width in u, nearest water
  blurFar: 0.05, // ... at the horizon
  blurZ: [1, 16] as const,
  jitterAmp: 0.008, // max horizontal ripple offset in u
  jitterFreq: 3.7, // per unit of depth
};

export interface LightMap {
  /** Canopy: 0 shaded … 1 sunlit. Path: 0 full shade … 1 full sun. Other layers: 1. */
  light: Float32Array;
  /** Water: fraction of the (blurred) reflection that is canopy. */
  reflCanopy: Float32Array;
  /** Water: fraction of the reflection that is trunk. */
  reflTrunk: Float32Array;
  /** Water: brightness of the reflected canopy (same scale as `light`). */
  reflLight: Float32Array;
  /** Water: mirrored sky gradient parameter (0 at horizon … 1 at zenith). */
  reflSky: Float32Array;
}

/** Canopy density restricted to its volume (zero outside it). */
function volumeDensity(x: number, z: number, h: number, xr: Range, hr: Range, seed: number): number {
  if (x < xr[0] || x > xr[1] || h < hr[0] || h > hr[1] || z <= 0) return 0;
  return smoothstep(0.5, 0.74, canopyField(x, z, h, hr, seed));
}

/** Sunlight on a canopy point in world space, 0..1. */
export function canopyLight(x: number, z: number, h: number, xr: Range, hr: Range, seed: number, cfg: LightConfig = LIGHT): number {
  const { sun, normalEps: e } = cfg;
  const f = (dx: number, dh: number, dz: number) => canopyField(x + dx, z + dz, h + dh, hr, seed);
  // Outward normal = −∇field.
  const gx = f(-e, 0, 0) - f(e, 0, 0);
  const gh = f(0, -e, 0) - f(0, e, 0);
  const gz = f(0, 0, -e) - f(0, 0, e);
  const gl = Math.hypot(gx, gh, gz);
  const nDotL = gl > 1e-6 ? (gx * sun[0] + gh * sun[1] + gz * sun[2]) / gl : 0;
  const diffuse = Math.max(0, (nDotL + cfg.wrap) / (1 + cfg.wrap));

  // March toward the sun: blossoms in the way dim this one (inner clusters go dark).
  let acc = 0;
  for (let k = 1; k <= cfg.selfShadowSteps; k++) {
    const t = k * cfg.selfShadowStep;
    acc += volumeDensity(x + sun[0] * t, z + sun[2] * t, h + sun[1] * t, xr, hr, seed);
  }
  const trans = Math.exp(-cfg.selfShadowK * acc * cfg.selfShadowStep);

  // The underside of a crown sees less sky.
  const ht = clamp((h - hr[0]) / (hr[1] - hr[0]), 0, 1);
  const ao = lerp(cfg.undersideAO, 1, smoothstep(0, 0.5, ht));

  const lit = cfg.ambient * ao + cfg.diffuse * diffuse * trans;
  return clamp(cfg.topFade > 0 ? lit * (1 - cfg.topFade * smoothstep(0.15, 1, ht)) : lit, 0, 1);
}

/** Ray parameter interval where p + t·d has p[axis]+t·d[axis] inside [lo, hi]. */
function slab(p: number, d: number, lo: number, hi: number): Range | null {
  if (Math.abs(d) < 1e-9) return p >= lo && p <= hi ? [-Infinity, Infinity] : null;
  const a = (lo - p) / d, b = (hi - p) / d;
  return a < b ? [a, b] : [b, a];
}

/** Optical depth of one canopy volume along the sun ray from a ground point. */
function castThrough(x: number, z: number, xr: Range, hr: Range, seed: number, cfg: LightConfig): number {
  const { groundSun: sun, castSteps } = cfg;
  const sx = slab(x, sun[0], xr[0], xr[1]);
  const sh = slab(0, sun[1], hr[0], hr[1]);
  if (!sx || !sh) return 0;
  const t0 = Math.max(0, sx[0], sh[0]);
  const t1 = Math.min(sx[1], sh[1]);
  if (t1 <= t0) return 0;
  const dt = (t1 - t0) / castSteps;
  let acc = 0;
  for (let k = 0; k < castSteps; k++) {
    const t = t0 + (k + 0.5) * dt;
    acc += volumeDensity(x + sun[0] * t, z + sun[2] * t, sun[1] * t, xr, hr, seed);
  }
  return acc * dt;
}

/** Sunlight reaching a ground point (x, z): 0 full shade … 1 full sun. */
export function groundLight(x: number, z: number, seed: number, cfg: LightConfig = LIGHT): number {
  const depth =
    castThrough(x, z, SCENE.rightCanopy.x, SCENE.rightCanopy.h, seed, cfg) +
    castThrough(x, z, SCENE.leftCanopy.x, SCENE.leftCanopy.h, seed, cfg);
  const occ = 1 - Math.exp(-cfg.castK * depth);
  let shadow = smoothstep(cfg.shadowLo, cfg.shadowHi, occ);
  // Sun flecks through gaps in the blossoms break the shade into patches.
  const gap = smoothstep(cfg.gapCut[0], cfg.gapCut[1], fbm(x * cfg.gapFreq[0], z * cfg.gapFreq[1], seed + 71, 4));
  shadow *= 1 - gap * cfg.gapStrength;
  return 1 - shadow;
}

/** Horizontal blur width (in u) of the reflection at depth z; grows with distance. */
export function reflectionBlur(z: number, cfg: LightConfig = LIGHT): number {
  return lerp(cfg.blurNear, cfg.blurFar, smoothstep(cfg.blurZ[0], cfg.blurZ[1], z));
}

/** Horizontal ripple offset (in u) for a water row at depth z; |offset| ≤ jitterAmp. */
export function reflectionJitter(z: number, seed: number, cfg: LightConfig = LIGHT): number {
  return (fbm(z * cfg.jitterFreq, 0.5, seed + 83, 2) - 0.5) * 2 * cfg.jitterAmp;
}

export function buildLighting(map: SceneMap, seed = 1, cfg: LightConfig = LIGHT): LightMap {
  const { cols, rows } = map;
  const n = cols * rows;
  const light = new Float32Array(n).fill(1);
  const reflCanopy = new Float32Array(n);
  const reflTrunk = new Float32Array(n);
  const reflLight = new Float32Array(n);
  const reflSky = new Float32Array(n);
  const { vp, eye } = SCENE;
  const S = cfg.reflSamples;

  for (let r = 0; r < rows; r++) {
    const v = rowToV(r + 0.5, rows, map.frame);
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const L = map.layer[i];
      if (L !== Layer.Canopy && L !== Layer.Path && L !== Layer.Water) continue;
      const u = colToU(c + 0.5, cols, map.frame);
      const z = map.depth[i];

      if (L === Layer.Canopy) {
        const side = canopySide(u);
        const x = (u - vp.u) * z;
        const h = eye - (v - vp.v) * z;
        light[i] = canopyLight(x, z, h, side.x, side.h, seed, cfg);
      } else if (L === Layer.Path) {
        light[i] = groundLight((u - vp.u) * z, z, seed, cfg);
      } else {
        // Planar mirror: trace from an eye at −eye through the cell mirrored about the horizon.
        const vm = 2 * vp.v - v;
        const blur = reflectionBlur(z, cfg);
        const u0 = u + reflectionJitter(z, seed, cfg) + (hash3(r, 0, seed + 89) - 0.5) * cfg.jitterAmp * 0.3;
        let can = 0, trunk = 0, lit = 0, litN = 0;
        for (let k = 0; k < S; k++) {
          const uk = u0 + ((k + 0.5) / S - 0.5) * blur;
          const side = canopySide(uk);
          const hit = sampleCanopy(uk, vm, side.x, side.h, seed, -eye);
          if (hit.density > 0.35) {
            can += 1;
            // Lighting is costly: evaluate it for one hit (the first) and reuse.
            if (litN === 0) {
              const hz = hit.z;
              lit = canopyLight((uk - vp.u) * hz, hz, -eye - (vm - vp.v) * hz, side.x, side.h, seed, cfg);
              litN = 1;
            }
            continue;
          }
          const tx = uk < vp.u ? SCENE.leftTrunkX : SCENE.rightTrunkX;
          if (trunkAt(uk, vm, tx, -eye) !== null) trunk += 1;
        }
        reflCanopy[i] = can / S;
        reflTrunk[i] = trunk / S;
        reflLight[i] = litN ? lit : cfg.ambient;
        reflSky[i] = clamp((v - vp.v) / vp.v, 0, 1);
      }
    }
  }
  return { light, reflCanopy, reflTrunk, reflLight, reflSky };
}
