/**
 * Petals piling up on the path (stage 6).
 *
 * Each path cell holds a pile level 0..maxLevel; a landing petal adds one, and piles
 * slowly weather away so the path keeps changing instead of filling up for good.
 * Every change is appended to a ring log so the renderer can redraw just those cells,
 * keeping its own read position (rendering never mutates this state).
 *
 * Most petals that reach this side fall from the right-bank trees and land on the grass
 * just beyond the path, so petals landing beside the path are swept onto it, spreading
 * over its outer part the way drifts gather at a path's edges.
 */
import { mulberry32 } from "./math";
import { Layer, SCENE, colToU, type SceneMap } from "./scene";

export const PILE = {
  maxLevel: 3,
  levelLife: 150, // s, mean time for one level to weather away
  decayProbes: 30, // random path cells checked per step
  /** Petals landing on grass / stone within this lateral world distance of the path are
   *  swept onto it (same row). */
  sweepWorld: 0.9,
  /** Swept petals settle within this fraction of the row's path width from the near edge. */
  sweepSpread: 0.5,
  logSize: 4096, // change-log ring; a reader further behind than this redraws everything
};

export class Pile {
  level = new Uint8Array(0);
  /** Ring of changed cell indices; `head` counts every write ever made. */
  readonly log = new Int32Array(PILE.logSize);
  head = 0;
  /** Cells with a pile > 0. */
  piled = 0;
  /** Bumped on reset; a reader seeing a new epoch must redraw from scratch. */
  epoch = 0;

  private pathCells = new Int32Array(0);
  /** Per row: first and last path column, −1 when the row has no path. */
  private rowMin = new Int32Array(0);
  private rowMax = new Int32Array(0);
  private map: SceneMap | null = null;
  private rng: () => number;

  constructor(private readonly seed = 1) {
    this.rng = mulberry32(seed ^ 0x9e37);
  }

  reset(map: SceneMap): void {
    this.level = new Uint8Array(map.cols * map.rows);
    const cells: number[] = [];
    for (let i = 0; i < map.layer.length; i++) if (map.layer[i] === Layer.Path) cells.push(i);
    this.pathCells = Int32Array.from(cells);
    this.map = map;
    this.rowMin = new Int32Array(map.rows).fill(-1);
    this.rowMax = new Int32Array(map.rows).fill(-1);
    for (const i of cells) {
      const r = Math.floor(i / map.cols), c = i % map.cols;
      if (this.rowMin[r] < 0 || c < this.rowMin[r]) this.rowMin[r] = c;
      if (c > this.rowMax[r]) this.rowMax[r] = c;
    }
    this.head = 0;
    this.piled = 0;
    this.epoch++;
    this.rng = mulberry32(this.seed ^ 0x9e37);
  }

  /** A petal landed on `cell`. Returns false if the cell is already at the cap. */
  add(cell: number): boolean {
    const l = this.level[cell];
    if (l >= PILE.maxLevel) return false;
    if (l === 0) this.piled++;
    this.level[cell] = l + 1;
    this.record(cell);
    return true;
  }

  /** A petal landed on `cell` (path, or ground beside it). Piles it on that path cell, or,
   *  within `sweepWorld` of the path, on a path cell in the same row near that side.
   *  Returns false if there is no path in reach or the target is already at the cap. */
  addNear(cell: number): boolean {
    const map = this.map;
    if (!map) return false;
    if (map.layer[cell] === Layer.Path) return this.add(cell);
    const r = Math.floor(cell / map.cols), c = cell % map.cols;
    const lo = this.rowMin[r], hi = this.rowMax[r];
    if (lo < 0 || (c >= lo && c <= hi)) return false;
    const x = (colToU(c + 0.5, map.cols, map.frame) - SCENE.vp.u) * map.depth[cell];
    const [p0, p1] = SCENE.path;
    if (x < p0 - PILE.sweepWorld || x > p1 + PILE.sweepWorld) return false;
    // Settle somewhere in the outer part of the path on the side it came from, then walk
    // toward that edge to the first path cell (a row can be broken by trunks).
    const fromLeft = c < lo;
    const inset = Math.floor(this.rng() * PILE.sweepSpread * (hi - lo + 1));
    const step = fromLeft ? -1 : 1;
    for (let t = fromLeft ? lo + inset : hi - inset; t >= lo && t <= hi; t += step) {
      const i = r * map.cols + t;
      if (map.layer[i] === Layer.Path) return this.add(i);
    }
    return false;
  }

  update(dt: number): void {
    const n = this.pathCells.length;
    if (n === 0 || this.piled === 0) return;
    // Each probe that finds a pile lowers it with this chance, so every cell loses a
    // level about once per levelLife seconds on average.
    const chance = Math.min(1, (n * dt) / (PILE.decayProbes * PILE.levelLife));
    for (let k = 0; k < PILE.decayProbes; k++) {
      const cell = this.pathCells[Math.floor(this.rng() * n)];
      const l = this.level[cell];
      if (l === 0 || this.rng() >= chance) continue;
      this.level[cell] = l - 1;
      if (l === 1) this.piled--;
      this.record(cell);
    }
  }

  private record(cell: number): void {
    this.log[this.head % PILE.logSize] = cell;
    this.head++;
  }
}
