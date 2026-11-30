/**
 * Static scene composition: a cherry-blossom canal in one-point perspective.
 *
 * Screen space uses normalised (u, v): u = 0..1 left→right, v = 0..1 top→bottom.
 * The ground is a plane seen from eye height EYE; a ground point at depth z
 * (distance from the viewer) and lateral offset x projects to
 *     u = VP.u + x / z,    v = VP.v + EYE / z
 * and a point at height h above the ground to v = VP.v + (EYE - h) / z.
 *
 * Every cell is classified into exactly one Layer, plus two scalars:
 *   value — 0..1 intensity within the layer (canopy density, petal cover…)
 *   depth — world depth z, used for haze and, later, for petal parallax.
 * This module is pure (no canvas) so it can be unit-tested.
 */
import { fbm } from "./noise";
import { clamp, hash3, smoothstep } from "./math";

export enum Layer {
  Sky = 0,
  Canopy = 1,
  Trunk = 2,
  Grass = 3,
  Water = 4,
  Stone = 5,
  Path = 6,
}
export const LAYER_NAMES = ["sky", "canopy", "trunk", "grass", "water", "stone", "path"];

/** Composition parameters. All lateral values are world units on the ground plane. */
export const SCENE = {
  vp: { u: 0.72, v: 0.42 },
  eye: 0.58, // = 1 - vp.v, so the nearest ground row (z = 1) lands on v = 1
  river: [-0.95, -0.07] as const,
  stone: [-0.07, 0.0] as const,
  path: [0.0, 1.3] as const,
  // Left bank: trunks stand on the grass, canopy leans out over the water.
  leftTrunkX: -1.15,
  leftCanopy: { x: [-1.6, -0.4] as const, h: [0.26, 1.8] as const },
  // Right bank (beyond the path): smaller, farther trees so the sky shows top-right.
  rightTrunkX: 1.6,
  rightCanopy: { x: [1.3, 2.3] as const, h: [0.5, 1.15] as const },
  trunkHeight: 0.68,
  trunkWidth: 0.07,
  trunkSpacing: 1.05, // world depth between trees
  firstTrunkZ: 1.5,
  nearZ: 0.35,
  farZ: 60,
  /** Which part of the design plane (u, v) the screen shows, by screen aspect (W / H px). */
  frame: {
    /** Aspects drawn exactly as designed (desktop, phone landscape). */
    aspect: [1.3, 2.4] as const,
    /** Narrowest design width a portrait screen shows; below this it sees more sky and foreground instead. */
    minWidth: 0.55,
    /** At the narrowest: where the vanishing point sits across the screen, and the horizon down it. */
    vpScreen: { u: 0.74, v: 0.52 },
  },
};

/** The design-plane window shown on screen: column c ↦ u = u0 + (c + ½)/cols · uw, row r likewise. */
export interface Frame {
  u0: number;
  uw: number;
  v0: number;
  vh: number;
}

export const FULL_FRAME: Frame = { u0: 0, uw: 1, v0: 0, vh: 1 };

/**
 * Frame for a screen of `widthPx` × `heightPx`. Within SCENE.frame.aspect the design fills the
 * screen as before. Narrower screens keep proportions (no squeeze): they show a slice of the
 * width — never less than minWidth — and, once at that limit, extra sky and foreground, easing
 * the vanishing point toward vpScreen. Wider screens show more of both banks.
 */
export function computeFrame(widthPx: number, heightPx: number): Frame {
  const A = widthPx / Math.max(1, heightPx);
  const { aspect: [lo, hi], minWidth, vpScreen } = SCENE.frame;
  const { vp } = SCENE;
  if (A > hi) {
    const uw = A / hi;
    return { u0: vp.u - vp.u * uw, uw, v0: 0, vh: 1 };
  }
  if (A >= lo) return { ...FULL_FRAME };
  const uw = Math.max(A / lo, minWidth);
  const vh = (uw * lo) / A; // same design-units-per-pixel ratio as at A = lo
  // 0 at the edge of the designed range … 1 at the narrowest crop.
  const t = clamp((1 - uw) / (1 - minWidth), 0, 1);
  const fu = vp.u + (vpScreen.u - vp.u) * t;
  const fv = vp.v + (vpScreen.v - vp.v) * t;
  return { u0: vp.u - fu * uw, uw, v0: vp.v - fv * vh, vh };
}

/** Design u of a (fractional) column coordinate x; cell c's centre is x = c + 0.5. */
export const colToU = (x: number, cols: number, f: Frame): number => f.u0 + (x / cols) * f.uw;
/** Design v of a (fractional) row coordinate y; cell r's centre is y = r + 0.5. */
export const rowToV = (y: number, rows: number, f: Frame): number => f.v0 + (y / rows) * f.vh;
/** Column coordinate of design u. */
export const uToCol = (u: number, cols: number, f: Frame): number => ((u - f.u0) / f.uw) * cols;
/** Row coordinate of design v. */
export const vToRow = (v: number, rows: number, f: Frame): number => ((v - f.v0) / f.vh) * rows;

export interface SceneMap {
  cols: number;
  rows: number;
  /** The design-plane window these cells cover. */
  frame: Frame;
  layer: Uint8Array;
  value: Float32Array;
  depth: Float32Array;
}

const CANOPY_SAMPLES = 10;

/** Canopy density at a world point; clusters come from fBm in world space,
 *  so blossoms shrink naturally with distance. */
/** Raw (un-thresholded) canopy field; smooth everywhere, so its gradient gives a surface normal. */
export function canopyField(x: number, z: number, h: number, hRange: readonly [number, number], seed: number): number {
  const n = fbm(z * 3.0 + x * 1.5, h * 2.6 + x * 0.6, seed, 5);
  const [h0, h1] = hRange;
  const t = (h - h0) / (h1 - h0);
  // Thin out at the bottom and top of the crown so the silhouette is ragged, not boxy.
  const edge = smoothstep(0, 0.18, t) * (1 - smoothstep(0.75, 1, t));
  return n * (0.55 + 0.55 * edge);
}

export function canopyDensity(x: number, z: number, h: number, hRange: readonly [number, number], seed: number): number {
  return smoothstep(0.5, 0.74, canopyField(x, z, h, hRange, seed));
}

/** Canopy volume (lateral and height range) covering screen column u. */
export function canopySide(u: number): { x: readonly [number, number]; h: readonly [number, number] } {
  return u < SCENE.vp.u ? SCENE.leftCanopy : SCENE.rightCanopy;
}

/** Sample a canopy volume along the cell's view ray; return the nearest dense hit.
 *  `eye` is the camera height; pass -SCENE.eye with a mirrored v to trace a water reflection. */
export function sampleCanopy(
  u: number, v: number,
  xr: readonly [number, number], hr: readonly [number, number],
  seed: number,
  eye: number = SCENE.eye,
): { density: number; z: number } {
  const { vp, nearZ } = SCENE;
  let best = 0, bestZ = Infinity;
  for (let i = 0; i < CANOPY_SAMPLES; i++) {
    const x = xr[0] + ((i + 0.5) / CANOPY_SAMPLES) * (xr[1] - xr[0]);
    const d = (u - vp.u) / x; // = 1/z
    if (d <= 0) continue;
    const z = 1 / d;
    if (z < nearZ) continue;
    const h = eye - (v - vp.v) * z;
    if (h < hr[0] || h > hr[1]) continue;
    const dens = canopyDensity(x, z, h, hr, seed);
    // Nearest blossom cluster along the ray occludes everything behind it.
    if (dens > 0.35 && z < bestZ) { bestZ = z; best = dens; }
  }
  return { density: best, z: bestZ };
}

export function trunkAt(u: number, v: number, x: number, eye: number = SCENE.eye): number | null {
  const { vp, trunkHeight, trunkWidth, trunkSpacing, firstTrunkZ, farZ } = SCENE;
  for (let z = firstTrunkZ; z < farZ * 0.5; z += trunkSpacing) {
    const cu = vp.u + x / z;
    if (Math.abs(u - cu) > (trunkWidth * 0.5) / z) continue;
    const h = eye - (v - vp.v) * z;
    if (h >= 0 && h <= trunkHeight) return z;
  }
  return null;
}

export interface SceneOptions {
  /** false: leave the canopy out and show what lies behind it (used as the backdrop
   *  that a swaying canopy uncovers). Default true. */
  canopy?: boolean;
  /** Design-plane window to cover (see computeFrame). Default: the whole design. */
  frame?: Frame;
}

export function buildScene(cols: number, rows: number, seed = 1, opts: SceneOptions = {}): SceneMap {
  const withCanopy = opts.canopy !== false;
  const n = cols * rows;
  const layer = new Uint8Array(n);
  const value = new Float32Array(n);
  const depth = new Float32Array(n);
  const { vp, eye, river, stone, path, farZ } = SCENE;
  const frame = opts.frame ?? FULL_FRAME;

  for (let r = 0; r < rows; r++) {
    const v = rowToV(r + 0.5, rows, frame);
    for (let c = 0; c < cols; c++) {
      const u = colToU(c + 0.5, cols, frame);
      const i = r * cols + c;

      // 1. Canopy occludes everything behind it.
      if (withCanopy) {
        const side = canopySide(u);
        const can = sampleCanopy(u, v, side.x, side.h, seed);
        if (can.density > 0.35) {
          layer[i] = Layer.Canopy; value[i] = can.density; depth[i] = can.z;
          continue;
        }
      }

      // 2. Trunks.
      const tz = trunkAt(u, v, u < vp.u ? SCENE.leftTrunkX : SCENE.rightTrunkX);
      if (tz !== null) { layer[i] = Layer.Trunk; value[i] = 1; depth[i] = tz; continue; }

      // 3. Above the horizon with nothing in front: sky.
      if (v <= vp.v) {
        layer[i] = Layer.Sky; value[i] = clamp((vp.v - v) / vp.v, 0, 1); depth[i] = farZ;
        continue;
      }

      // 4. Ground plane.
      const z = Math.min(farZ, eye / (v - vp.v));
      const x = (u - vp.u) * z;
      depth[i] = z;
      const wobble = (fbm(z * 0.6, 3.1, seed + 5, 2) - 0.5) * 0.12; // irregular banks
      if (x >= river[0] + wobble && x < river[1]) {
        layer[i] = Layer.Water;
        value[i] = fbm(x * 3, z * 0.8, seed + 11, 3);
      } else if (x >= stone[0] && x < stone[1]) {
        layer[i] = Layer.Stone; value[i] = hash3(c, r, seed);
      } else if (x >= path[0] && x < path[1]) {
        layer[i] = Layer.Path;
        // Petal carpet: thicker under the canopy side and in drifts.
        value[i] = clamp(fbm(x * 4, z * 1.5, seed + 23, 3) * 1.3 - 0.15, 0, 1);
      } else {
        layer[i] = Layer.Grass; value[i] = fbm(x * 5, z * 2, seed + 31, 3);
      }
    }
  }
  return { cols, rows, frame, layer, value, depth };
}

export function layerCounts(map: SceneMap): Record<string, number> {
  const out: Record<string, number> = {};
  LAYER_NAMES.forEach((n) => (out[n] = 0));
  for (let i = 0; i < map.layer.length; i++) out[LAYER_NAMES[map.layer[i]]]++;
  return out;
}
