/**
 * The river surface (stage 6): petal rafts drifting with the current, and ripples
 * where petals land.
 *
 * Floating petals live in world space on the water plane (x lateral, z depth) and are
 * projected back to cells every step, so they speed up and slide down the screen as the
 * current carries them toward the viewer. Ripples are world-space circles that read as
 * flattened ellipses in perspective. Pure simulation, no canvas; nothing allocated per step.
 */
import { clamp } from "./math";
import { valueNoise } from "./noise";
import { SCENE, type SceneMap, FULL_FRAME, colToU, uToCol, vToRow, type Frame } from "./scene";

export const WATER = {
  // Current (world units/s, toward the viewer = −z)
  flow: 0.3, // mid-river speed
  edgeFlow: 0.35, // fraction of the mid-river speed at the banks
  bankMargin: 0.08, // keep rafts this far inside the river (banks wobble ~±0.06)
  // Lateral drift: a noise velocity field; where it converges, petals gather into rafts.
  drift: 0.06, // world units/s
  driftScale: [3, 1.2] as const, // noise frequency in (x, z)
  driftTime: 0.15, // noise drift per second
  windDrag: 0.12, // fraction of the air speed a floating petal picks up
  maxFloat: 90, // floating petals (within the 600 pool, leaving room for the air); the oldest sinks beyond this
  // Ripples
  maxRipples: 48,
  rippleLife: 1.8, // s
  rippleSpeed: 0.07, // world units/s (radius growth); max radius ≈ 0.13, a small ring on a 0.9-wide river
  rippleWidth: 0.15, // ring half-width as a fraction of the radius
  rippleMinCells: [1.2, 0.6] as const, // ring half-width at least this many cells (cols, rows)
};

/** Project a point on the ground/water plane to fractional cell coordinates. */
export function projectGround(
  x: number, z: number, cols: number, rows: number, out: Float32Array, frame: Frame = FULL_FRAME,
): void {
  out[0] = uToCol(SCENE.vp.u + x / z, cols, frame);
  out[1] = vToRow(SCENE.vp.v + SCENE.eye / z, rows, frame);
}

/** World point (x, z) on the ground plane behind a cell, using the scene depth. */
export function cellToGround(map: SceneMap, cell: number, out: Float32Array): void {
  const z = map.depth[cell];
  const u = colToU((cell % map.cols) + 0.5, map.cols, map.frame);
  out[0] = (u - SCENE.vp.u) * z;
  out[1] = z;
}

/** Current along the river at lateral position x: fastest mid-stream. */
export function flowSpeed(x: number): number {
  const [r0, r1] = SCENE.river;
  const t = clamp((x - r0) / (r1 - r0), 0, 1);
  const across = 4 * t * (1 - t); // 0 at the banks, 1 mid-stream
  return WATER.flow * (WATER.edgeFlow + (1 - WATER.edgeFlow) * across);
}

export class Ripples {
  readonly x = new Float32Array(WATER.maxRipples);
  readonly z = new Float32Array(WATER.maxRipples);
  readonly age = new Float32Array(WATER.maxRipples);
  readonly alive = new Uint8Array(WATER.maxRipples);
  count = 0;

  clear(): void {
    this.alive.fill(0);
    this.count = 0;
  }

  /** Start a ripple; when all slots are busy the oldest one is replaced. */
  add(x: number, z: number): void {
    let slot = -1;
    for (let k = 0; k < WATER.maxRipples; k++) if (!this.alive[k]) { slot = k; break; }
    if (slot < 0) {
      slot = 0;
      for (let k = 1; k < WATER.maxRipples; k++) if (this.age[k] > this.age[slot]) slot = k;
    } else this.count++;
    this.x[slot] = x;
    this.z[slot] = z;
    this.age[slot] = 0;
    this.alive[slot] = 1;
  }

  update(dt: number): void {
    for (let k = 0; k < WATER.maxRipples; k++) {
      if (!this.alive[k]) continue;
      if ((this.age[k] += dt) >= WATER.rippleLife) { this.alive[k] = 0; this.count--; }
    }
  }

  radius(k: number): number {
    return WATER.rippleSpeed * this.age[k];
  }

  /** 0..1: fades out over the ripple's life. */
  strength(k: number): number {
    return 1 - this.age[k] / WATER.rippleLife;
  }

  /** Screen bounding box [c0, r0, c1, r1] (inclusive cells) of ripple k's ring. */
  bounds(k: number, cols: number, rows: number, out: Int32Array, frame: Frame = FULL_FRAME): void {
    const { vp, eye } = SCENE;
    const x = this.x[k], z = this.z[k];
    const R = this.radius(k) * (1 + WATER.rippleWidth) + 0.02;
    const zn = Math.max(SCENE.nearZ, z - R), zf = z + R;
    const uL = Math.min((vp.u + (x - R) / zn), (vp.u + (x - R) / zf));
    const uR = Math.max((vp.u + (x + R) / zn), (vp.u + (x + R) / zf));
    out[0] = Math.max(0, Math.floor(uToCol(uL, cols, frame)) - 1);
    out[2] = Math.min(cols - 1, Math.ceil(uToCol(uR, cols, frame)) + 1);
    out[1] = Math.max(0, Math.floor(vToRow(vp.v + eye / zf, rows, frame)) - 1);
    out[3] = Math.min(rows - 1, Math.ceil(vToRow(vp.v + eye / zn, rows, frame)) + 1);
  }

  /** How strongly the ring of ripple k covers a ground point (x, z): 0 off the ring.
   *  The ring is at least about a cell wide in both screen directions. `cols` / `rows` are
   *  cells per unit of design u / v (map.cols / frame.uw, map.rows / frame.vh). */
  ringAt(k: number, x: number, z: number, cols: number, rows: number): number {
    const R = this.radius(k);
    const dx = x - this.x[k], dz = z - this.z[k];
    // Cell footprint on the ground at depth z: x spans z/cols, z spans z²/(eye·rows).
    const cw = (z / cols) * WATER.rippleMinCells[0];
    const ch = ((z * z) / (SCENE.eye * rows)) * WATER.rippleMinCells[1];
    const d = Math.hypot(dx, dz);
    if (d < 1e-6) return 0;
    // Half-width along the direction from the centre, never thinner than a cell there.
    const minW = Math.hypot((dx / d) * cw, (dz / d) * ch);
    const w = Math.max(R * WATER.rippleWidth, minW);
    const off = Math.abs(d - R);
    return off < w ? this.strength(k) * (1 - off / w) : 0;
  }
}

/** Advance one floating petal at world (x, z) by dt. `windU` is the air speed in cols/s at
 *  its cell; `cols` is cells per unit of design u (map.cols / frame.uw). Writes the new (x, z) into out; returns false once it has floated off screen. */
export function stepFloat(
  x: number, z: number, dt: number, time: number, windU: number, cols: number, seed: number, out: Float32Array,
): boolean {
  const [r0, r1] = SCENE.river;
  const [fx, fz] = WATER.driftScale;
  const n = valueNoise(x * fx + 13.1, z * fz - time * WATER.driftTime, seed + 601) - 0.5;
  // Screen-space air speed → world lateral speed at this depth (u = vp.u + x/z).
  const air = (windU / cols) * z * WATER.windDrag;
  let nx = x + (n * 2 * WATER.drift + air) * dt;
  const nz = z - flowSpeed(x) * dt;
  nx = clamp(nx, r0 + WATER.bankMargin, r1 - WATER.bankMargin);
  out[0] = nx;
  out[1] = nz;
  return nz > SCENE.nearZ;
}
