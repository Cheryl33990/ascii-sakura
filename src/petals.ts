/**
 * Falling petals in three depth layers (stage 4).
 *
 * Petals are released from canopy cells, fall under gravity + drag toward a terminal
 * speed, and sway sideways. Each petal keeps the depth z of the cell it left, which
 * sets its layer (near / mid / far), its on-screen speed (∝ 1/z) and the ground row
 * where it lands and disappears.
 *
 * Stage 5: petals ride the wind (sampled per petal), sway harder in strong air, and
 * the canopy sheds far more in gusts or where the viewer drags wind through it.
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
  swayFollow: 4, // 1/s, how fast vx tracks the air speed + sway velocity
  /** Release weights: blossom edges and sunlit faces shed more. */
  edgeWeight: 3,
  litWeight: 1.5,
  tones: 3, // colour tones per layer (render buckets = layers × tones)
  // Wind response
  windTumble: 0.08, // extra sway/tumble rate per col/s of wind
  gustRelease: 8, // release multiplier at full gust: 1 + gustRelease · strength²
  /** Dragging through the crown: drag speed above `dragShedMin` tears petals off near the pointer. */
  dragShedMin: 8, // cols/s
  dragShedFull: 60, // cols/s for the full rate
  dragShedRate: 160, // petals/s at full drag speed
  dragShedRadius: [8, 4] as const, // cols, rows (cells are ~2× taller than wide)
  dragShedTries: 6, // random cells tried per release to find canopy
};

/** What petals need from the wind; WindField implements it, tests can stub it. */
export interface WindSample {
  uAt(col: number, row: number): number;
  vAt(col: number, row: number): number;
  /** Gust intensity 0..1. */
  strength(): number;
}

const CALM: WindSample = { uAt: () => 0, vAt: () => 0, strength: () => 0 };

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
  private dragAcc = 0;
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

  /** Release multiplier for the current gust strength. */
  static releaseFactor(strength: number): number {
    return 1 + PETALS.gustRelease * strength * strength;
  }

  update(dt: number, wind: WindSample = CALM): void {
    const map = this.map;
    if (!map) return;
    const factor = Petals.releaseFactor(wind.strength());
    for (let L = 0; L < PETAL_LAYERS; L++) {
      if (this.emit[L].length === 0) continue;
      this.spawnAcc[L] += PETALS.rate[L] * this.rateScale * factor * dt;
      while (this.spawnAcc[L] >= 1) {
        this.spawnAcc[L] -= 1;
        if (this.freeTop === 0) { this.spawnAcc[L] = 0; break; }
        this.spawnAt(this.pick(L), map);
      }
    }

    const { drag, flutter, swayFollow, terminal, windTumble } = PETALS;
    for (let p = 0; p < PETALS.max; p++) {
      if (!this.alive[p]) continue;
      const s = PETALS.speed[this.layer[p]];
      const wu = wind.uAt(this.x[p], this.y[p]);
      const wv = wind.vAt(this.x[p], this.y[p]);
      const th = (this.theta[p] += this.omega[p] * (1 + Math.abs(wu) * windTumble) * dt);
      // Vertical: gravity balanced by drag (plus updrafts); slows at the ends of each swing.
      const g = terminal * s * drag * (1 + flutter * Math.sin(2 * th));
      this.vy[p] += (g + drag * wv * s - drag * this.vy[p]) * dt;
      // Horizontal: ride the wind (scaled by depth like every on-screen speed) plus the sway.
      const sway = this.amp[p] * this.omega[p] * Math.cos(th);
      this.vx[p] += (wu * s + sway - this.vx[p]) * clamp(swayFollow * dt, 0, 1);
      this.x[p] += this.vx[p] * dt;
      this.y[p] += this.vy[p] * dt;
      if (this.y[p] >= this.ground[p] || this.x[p] < -2 || this.x[p] > map.cols + 2) this.kill(p);
    }
  }

  /** Weighted random emitter cell of a layer. */
  private pick(L: PetalLayer): number {
    const cum = this.cum[L];
    const target = this.rng() * cum[cum.length - 1];
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < target) lo = mid + 1; else hi = mid;
    }
    return this.emit[L][lo];
  }

  /** Wind dragged through the crown at (col, row) with `speed` cols/s for `dt` seconds:
   *  tear petals off canopy cells around that point. Call from the simulation step only. */
  shedAround(col: number, row: number, speed: number, dt: number): void {
    const map = this.map;
    if (!map) return;
    const { dragShedMin, dragShedFull, dragShedRate, dragShedRadius, dragShedTries } = PETALS;
    this.dragAcc += clamp((speed - dragShedMin) / (dragShedFull - dragShedMin), 0, 1) * dragShedRate * dt;
    while (this.dragAcc >= 1 && this.freeTop > 0) {
      this.dragAcc -= 1;
      for (let t = 0; t < dragShedTries; t++) {
        const a = this.rng() * Math.PI * 2, d = Math.sqrt(this.rng());
        const c = Math.floor(col + Math.cos(a) * d * dragShedRadius[0]);
        const r = Math.floor(row + Math.sin(a) * d * dragShedRadius[1]);
        if (c < 0 || r < 0 || c >= map.cols || r >= map.rows) continue;
        const cell = r * map.cols + c;
        if (map.layer[cell] === Layer.Canopy) { this.spawnAt(cell, map); break; }
      }
    }
    if (this.freeTop === 0) this.dragAcc = 0;
  }

  private spawnAt(cell: number, map: SceneMap): void {
    const p = this.free[--this.freeTop];
    const z = map.depth[cell];
    const L = layerForDepth(z);
    const s = PETALS.speed[L];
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
    this.dragAcc = 0;
    this.spawnAcc.fill(0);
    for (let k = 0; k < PETALS.max; k++) this.free[k] = PETALS.max - 1 - k;
    this.freeTop = PETALS.max;
  }
}
