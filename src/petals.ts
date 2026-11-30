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
 * Stage 6: where a petal lands decides what happens next — on water it floats away
 * with the current (a raft petal) and starts a ripple, on the path (or the ground right
 * beside it) it adds to the pile, anywhere else it is gone.
 *
 * Units are cells (fractional col / row) and seconds. The pool is a fixed set of typed
 * arrays: nothing is allocated per step. Pure simulation — no canvas.
 */
import { clamp, hash3, mulberry32 } from "./math";
import type { Pile } from "./pile";
import { Layer, SCENE, type SceneMap, FULL_FRAME, uToCol, vToRow, type Frame } from "./scene";
import { WATER, cellToGround, projectGround, stepFloat, type Ripples } from "./water";

export enum PetalLayer { Near = 0, Mid = 1, Far = 2 }
export const PETAL_LAYERS = 3;

export const PETALS = {
  max: 600,
  /** Depth thresholds: z < near → Near, z < mid → Mid, else Far. */
  layerZ: { near: 2.5, mid: 6 },
  /** Releases per second per layer, at the reference grid size (scaled by grid area). */
  rate: [17, 15, 13] as readonly number[], // with overhead + rafts ≈ 500–560 live at 1920×1080, under max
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
  reducedRate: 0.4, // release multiplier under prefers-reduced-motion (canopy and overhead)
  // Wind response
  windTumble: 0.08, // extra sway/tumble rate per col/s of wind
  gustRelease: 8, // release multiplier at full gust: 1 + gustRelease · strength²
  /** Dragging through the crown: drag speed above `dragShedMin` tears petals off near the pointer. */
  dragShedMin: 8, // cols/s
  dragShedFull: 60, // cols/s for the full rate
  dragShedRate: 160, // petals/s at full drag speed
  dragShedRadius: [8, 4] as const, // cols, rows (cells are ~2× taller than wide)
  dragShedTries: 6, // random cells tried per release to find canopy
  /** Trees above the frame over the near path (not in the scene map): petals enter from
   *  just above the top edge and fall onto the foreground path, where no visible canopy is. */
  overhead: {
    rate: 14, // releases/s at the reference grid size (scaled like `rate`, and by gusts)
    x: [-0.1, 1.4] as const, // world lateral range (the path is 0..1.3)
    z: [1.0, 3.2] as const, // world depth range: the foreground stretch of the path
    rowsAbove: 3, // start this many rows above the top edge, at most
    tries: 4, // attempts to find a start position that is on screen horizontally
  },
};

/** What petals need from the wind; WindField implements it, tests can stub it. */
export interface WindSample {
  uAt(col: number, row: number): number;
  vAt(col: number, row: number): number;
  /** Gust intensity 0..1. */
  strength(): number;
}

/** Where landed petals go. Without one, petals simply vanish on landing (stage 4). */
export interface Ground {
  ripples: Ripples;
  pile: Pile;
}

const CALM: WindSample = { uAt: () => 0, vAt: () => 0, strength: () => 0 };

/** Which depth layer a z belongs to. */
export function layerForDepth(z: number): PetalLayer {
  return z < PETALS.layerZ.near ? PetalLayer.Near : z < PETALS.layerZ.mid ? PetalLayer.Mid : PetalLayer.Far;
}

/** Fractional row where the ground at depth z sits on screen. */
export function groundRow(z: number, rows: number, frame: Frame = FULL_FRAME): number {
  return vToRow(SCENE.vp.v + SCENE.eye / z, rows, frame);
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
  /** 1 while the petal floats on the river; x/y then follow its world position (wx, z). */
  readonly floating = new Uint8Array(PETALS.max);
  readonly wx = new Float32Array(PETALS.max);
  /** Time the petal landed on the water (oldest sinks first when there are too many). */
  readonly landedAt = new Float32Array(PETALS.max);
  count = 0;
  floatCount = 0;
  private time = 0;
  private tmp = new Float32Array(2);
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
  private overheadAcc = 0;
  private rateScale = 1;
  /** prefers-reduced-motion: release fewer petals (PETALS.reducedRate). */
  reducedMotion = false;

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

  update(dt: number, wind: WindSample = CALM, ground?: Ground): void {
    const map = this.map;
    if (!map) return;
    this.time += dt;
    const factor = Petals.releaseFactor(wind.strength()) * (this.reducedMotion ? PETALS.reducedRate : 1);
    for (let L = 0; L < PETAL_LAYERS; L++) {
      if (this.emit[L].length === 0) continue;
      this.spawnAcc[L] += PETALS.rate[L] * this.rateScale * factor * dt;
      while (this.spawnAcc[L] >= 1) {
        this.spawnAcc[L] -= 1;
        if (this.freeTop === 0) { this.spawnAcc[L] = 0; break; }
        this.spawnAt(this.pick(L), map);
      }
    }
    this.overheadAcc += PETALS.overhead.rate * this.rateScale * factor * dt;
    while (this.overheadAcc >= 1) {
      this.overheadAcc -= 1;
      if (this.freeTop === 0) { this.overheadAcc = 0; break; }
      this.spawnOverhead(map);
    }

    const { drag, flutter, swayFollow, terminal, windTumble } = PETALS;
    for (let p = 0; p < PETALS.max; p++) {
      if (!this.alive[p]) continue;
      if (this.floating[p]) { this.drift(p, dt, wind, map); continue; }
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
      if (this.x[p] < -2 || this.x[p] > map.cols + 2) this.kill(p);
      else if (this.y[p] >= this.ground[p]) this.land(p, map, ground);
    }
  }

  /** The petal reached the ground row for its depth: float, pile up or vanish. */
  private land(p: number, map: SceneMap, ground?: Ground): void {
    const c = Math.floor(this.x[p]);
    const r = Math.min(map.rows - 1, Math.floor(this.y[p]));
    if (!ground || c < 0 || c >= map.cols) { this.kill(p); return; }
    const cell = r * map.cols + c;
    const L = map.layer[cell];
    if (L === Layer.Water) {
      cellToGround(map, cell, this.tmp);
      if (this.floatCount >= WATER.maxFloat) this.sinkOldest();
      this.floating[p] = 1;
      this.floatCount++;
      this.wx[p] = this.tmp[0];
      this.z[p] = this.tmp[1];
      this.landedAt[p] = this.time;
      this.vx[p] = 0;
      this.vy[p] = 0;
      ground.ripples.add(this.tmp[0], this.tmp[1]);
      return;
    }
    // On the path — or the grass / stone right beside it — the petal joins the pile.
    if (L === Layer.Path || L === Layer.Grass || L === Layer.Stone) ground.pile.addNear(cell);
    this.kill(p);
  }

  /** Carry a floating petal with the current; it leaves once it floats off screen. */
  private drift(p: number, dt: number, wind: WindSample, map: SceneMap): void {
    const ok = stepFloat(this.wx[p], this.z[p], dt, this.time, wind.uAt(this.x[p], this.y[p]), map.cols / map.frame.uw, this.seed, this.tmp);
    this.wx[p] = this.tmp[0];
    this.z[p] = this.tmp[1];
    projectGround(this.tmp[0], this.tmp[1], map.cols, map.rows, this.tmp, map.frame);
    this.x[p] = this.tmp[0];
    this.y[p] = this.tmp[1];
    if (!ok || this.y[p] >= map.rows || this.x[p] < 0 || this.x[p] >= map.cols) this.kill(p);
  }

  private sinkOldest(): void {
    let oldest = -1;
    for (let k = 0; k < PETALS.max; k++) {
      if (this.floating[k] && (oldest < 0 || this.landedAt[k] < this.landedAt[oldest])) oldest = k;
    }
    if (oldest >= 0) this.kill(oldest);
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

  /** Release one petal from a canopy cell now. Returns its slot, or −1 if the pool is full
   *  or there is no scene yet. Must be called from the simulation step (or tests). */
  releaseAt(cell: number): number {
    if (!this.map || this.freeTop === 0) return -1;
    return this.spawnAt(cell, this.map);
  }

  private spawnAt(cell: number, map: SceneMap): number {
    const x = (cell % map.cols) + this.rng();
    const y = Math.floor(cell / map.cols) + this.rng();
    return this.place(x, y, map.depth[cell], cell, map);
  }

  /** A petal from the trees above the frame: start just above the top edge at a depth over
   *  the near path, so it lands on the foreground path. Skipped if no try lands on screen. */
  private spawnOverhead(map: SceneMap): void {
    const o = PETALS.overhead;
    for (let t = 0; t < o.tries; t++) {
      const z = o.z[0] + this.rng() * (o.z[1] - o.z[0]);
      const x = o.x[0] + this.rng() * (o.x[1] - o.x[0]);
      const col = uToCol(SCENE.vp.u + x / z, map.cols, map.frame);
      if (col < 0 || col >= map.cols) continue;
      const y = -this.rng() * o.rowsAbove;
      this.place(col, y, z, -1 - Math.floor(col), map);
      return;
    }
  }

  /** Fill a free slot with a new airborne petal at cell position (x, y), depth z.
   *  `key` only varies the colour tone. */
  private place(x: number, y: number, z: number, key: number, map: SceneMap): number {
    const p = this.free[--this.freeTop];
    const L = layerForDepth(z);
    const s = PETALS.speed[L];
    this.x[p] = x;
    this.y[p] = y;
    this.vx[p] = 0;
    this.vy[p] = 0;
    this.z[p] = z;
    this.layer[p] = L;
    this.theta[p] = this.rng() * Math.PI * 2;
    this.omega[p] = PETALS.swayOmega[0] + this.rng() * (PETALS.swayOmega[1] - PETALS.swayOmega[0]);
    this.amp[p] = s * (PETALS.swayAmp[0] + this.rng() * (PETALS.swayAmp[1] - PETALS.swayAmp[0]));
    this.ground[p] = Math.min(map.rows, groundRow(z, map.rows, map.frame));
    this.tone[p] = Math.floor(hash3(p, key, this.seed) * PETALS.tones);
    this.alive[p] = 1;
    this.count++;
    this.spawned++;
    return p;
  }

  private kill(p: number): void {
    if (this.floating[p]) { this.floating[p] = 0; this.floatCount--; }
    this.alive[p] = 0;
    this.free[this.freeTop++] = p;
    this.count--;
  }

  private clear(): void {
    this.alive.fill(0);
    this.floating.fill(0);
    this.count = 0;
    this.floatCount = 0;
    this.time = 0;
    this.spawned = 0;
    this.dragAcc = 0;
    this.spawnAcc.fill(0);
    this.overheadAcc = 0;
    for (let k = 0; k < PETALS.max; k++) this.free[k] = PETALS.max - 1 - k;
    this.freeTop = PETALS.max;
  }
}
