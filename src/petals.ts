/**
 * Falling petals in three depth layers (stage 4).
 *
 * Petals are released from canopy cells, fall under gravity + drag toward a terminal
 * speed, and sway sideways. Each petal keeps the depth z of the cell it left, which
 * sets its layer (near / mid / far), its on-screen speed (∝ 1/z) and the ground row
 * where it lands and disappears.
 *
 * Units are cells (fractional col / row) and seconds. The pool is a fixed set of typed
 * arrays: nothing is allocated per step. Pure simulation — no canvas.
 */
import { clamp, hash3, mulberry32 } from "./math";
import { Layer, SCENE, type SceneMap } from "./scene";

export enum PetalLayer { Near = 0, Mid = 1, Far = 2 }
export const PETAL_LAYERS = 3;

export const PETALS = {
  max: 600,
  /** Depth thresholds: z < near → Near, z < mid → Mid, else Far. */
  layerZ: { near: 2.5, mid: 6 },
  /** Releases per second per layer, at the reference grid size (scaled by grid area). */
  rate: [20, 18, 15] as readonly number[], // ≈ 450 live at 1920×1080, headroom under max
  refCells: 309 * 93, // 1920×1080 at 10px
  /** On-screen speed multiplier per layer (≈ 1/z): near fast, far slow. */
  speed: [1, 0.55, 0.3] as readonly number[],
  terminal: 6, // rows/s at speed 1
  drag: 1.5, // 1/s, vertical
  flutter: 0.35, // vertical speed modulation over a sway cycle
  swayAmp: [1.5, 3.5] as const, // cols at speed 1
  swayOmega: [1.4, 3.0] as const, // rad/s
  swayFollow: 4, // 1/s, how fast vx tracks the sway velocity
  /** Release weights: blossom edges and sunlit faces shed more. */
  edgeWeight: 3,
  litWeight: 1.5,
  tones: 3, // colour tones per layer (render buckets = layers × tones)
};

/** Which depth layer a z belongs to. */
export function layerForDepth(z: number): PetalLayer {
  return z < PETALS.layerZ.near ? PetalLayer.Near : z < PETALS.layerZ.mid ? PetalLayer.Mid : PetalLayer.Far;
}

/** Fractional row where the ground at depth z sits on screen. */
export function groundRow(z: number, rows: number): number {
  return (SCENE.vp.v + SCENE.eye / z) * rows;
}

/** True when the scene cell is nearer than a petal at depth z, so it hides the petal. */
export function occludes(map: SceneMap, i: number, z: number): boolean {
  return map.layer[i] !== Layer.Sky && map.depth[i] < z * 0.9;
}

export class Petals {
  readonly x = new Float32Array(PETALS.max);
  readonly y = new Float32Array(PETALS.max);
  readonly vx = new Float32Array(PETALS.max);
  readonly vy = new Float32Array(PETALS.max);
  readonly z = new Float32Array(PETALS.max);
  readonly theta = new Float32Array(PETALS.max); // sway phase, also drives the tumble glyph
  readonly omega = new Float32Array(PETALS.max);
  readonly amp = new Float32Array(PETALS.max);
  readonly ground = new Float32Array(PETALS.max);
  readonly layer = new Uint8Array(PETALS.max);
  readonly tone = new Uint8Array(PETALS.max);
  readonly alive = new Uint8Array(PETALS.max);
  count = 0;
  /** Total petals released since the last reset. */
  spawned = 0;

  private free = new Int32Array(PETALS.max);
  private freeTop = 0;
  private rng: () => number;
  private map: SceneMap | null = null;
  /** Per layer: emitter cell indices and cumulative weights for weighted picking. */
  private emit: Int32Array[] = [];
  private cum: Float32Array[] = [];
  private spawnAcc = new Float32Array(PETAL_LAYERS);
  private rateScale = 1;

  constructor(private readonly seed = 1) {
    this.rng = mulberry32(seed);
    this.clear();
  }

  /** Rebuild emitters for a new scene (on resize) and drop all petals. */
  reset(map: SceneMap, light?: Float32Array): void {
    this.map = map;
    this.rng = mulberry32(this.seed);
    this.clear();
    const { cols, rows } = map;
    const lists: number[][] = [[], [], []];
    const weights: number[][] = [[], [], []];
    const isCanopy = (c: number, r: number) =>
      c >= 0 && r >= 0 && c < cols && r < rows && map.layer[r * cols + c] === Layer.Canopy;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (map.layer[i] !== Layer.Canopy) continue;
      const edge = !isCanopy(c - 1, r) || !isCanopy(c + 1, r) || !isCanopy(c, r - 1) || !isCanopy(c, r + 1);
      const w = 1 + (edge ? PETALS.edgeWeight : 0) + (light ? light[i] * PETALS.litWeight : 0);
      const L = layerForDepth(map.depth[i]);
      lists[L].push(i);
      weights[L].push(w);
    }
    this.emit = lists.map((l) => Int32Array.from(l));
    this.cum = weights.map((ws) => {
      const out = new Float32Array(ws.length);
      let s = 0;
      ws.forEach((w, k) => (out[k] = s += w));
      return out;
    });
    this.rateScale = (cols * rows) / PETALS.refCells;
  }

  /** Number of emitter cells per layer (for tests / debug). */
  emitterCount(L: PetalLayer): number {
    return this.emit[L]?.length ?? 0;
  }

  update(dt: number): void {
    const map = this.map;
    if (!map) return;
    for (let L = 0; L < PETAL_LAYERS; L++) {
      if (this.emit[L].length === 0) continue;
      this.spawnAcc[L] += PETALS.rate[L] * this.rateScale * dt;
      while (this.spawnAcc[L] >= 1) {
        this.spawnAcc[L] -= 1;
        if (this.freeTop === 0) { this.spawnAcc[L] = 0; break; }
        this.spawn(L, map);
      }
    }

    const { drag, flutter, swayFollow, terminal } = PETALS;
    for (let p = 0; p < PETALS.max; p++) {
      if (!this.alive[p]) continue;
      const s = PETALS.speed[this.layer[p]];
      const th = (this.theta[p] += this.omega[p] * dt);
      // Vertical: gravity balanced by drag; slows at the ends of each swing like a real petal.
      const g = terminal * s * drag * (1 + flutter * Math.sin(2 * th));
      this.vy[p] += (g - drag * this.vy[p]) * dt;
      // Horizontal: follow the sway velocity of a pendulum-like oscillation.
      const target = this.amp[p] * this.omega[p] * Math.cos(th);
      this.vx[p] += (target - this.vx[p]) * clamp(swayFollow * dt, 0, 1);
      this.x[p] += this.vx[p] * dt;
      this.y[p] += this.vy[p] * dt;
      if (this.y[p] >= this.ground[p] || this.x[p] < -2 || this.x[p] > map.cols + 2) this.kill(p);
    }
  }

  private spawn(L: PetalLayer, map: SceneMap): void {
    const cum = this.cum[L];
    const target = this.rng() * cum[cum.length - 1];
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < target) lo = mid + 1; else hi = mid;
    }
    const cell = this.emit[L][lo];
    const p = this.free[--this.freeTop];
    const s = PETALS.speed[L];
    const z = map.depth[cell];
    this.x[p] = (cell % map.cols) + this.rng();
    this.y[p] = Math.floor(cell / map.cols) + this.rng();
    this.vx[p] = 0;
    this.vy[p] = 0;
    this.z[p] = z;
    this.layer[p] = L;
    this.theta[p] = this.rng() * Math.PI * 2;
    this.omega[p] = PETALS.swayOmega[0] + this.rng() * (PETALS.swayOmega[1] - PETALS.swayOmega[0]);
    this.amp[p] = s * (PETALS.swayAmp[0] + this.rng() * (PETALS.swayAmp[1] - PETALS.swayAmp[0]));
    this.ground[p] = Math.min(map.rows, groundRow(z, map.rows));
    this.tone[p] = Math.floor(hash3(p, cell, this.seed) * PETALS.tones);
    this.alive[p] = 1;
    this.count++;
    this.spawned++;
  }

  private kill(p: number): void {
    this.alive[p] = 0;
    this.free[this.freeTop++] = p;
    this.count--;
  }

  private clear(): void {
    this.alive.fill(0);
    this.count = 0;
    this.spawned = 0;
    this.spawnAcc.fill(0);
    for (let k = 0; k < PETALS.max; k++) this.free[k] = PETALS.max - 1 - k;
    this.freeTop = PETALS.max;
  }
}
