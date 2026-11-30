/**
 * Petals piling up on the path (stage 6).
 *
 * Each path cell holds a pile level 0..maxLevel; a landing petal adds one, and piles
 * slowly weather away so the path keeps changing instead of filling up for good.
 * Every change is appended to a ring log so the renderer can redraw just those cells,
 * keeping its own read position (rendering never mutates this state).
 */
import { mulberry32 } from "./math";
import { Layer, type SceneMap } from "./scene";

export const PILE = {
  maxLevel: 3,
  levelLife: 60, // s, mean time for one level to weather away
  decayProbes: 30, // random path cells checked per step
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
  private rng: () => number;

  constructor(private readonly seed = 1) {
    this.rng = mulberry32(seed ^ 0x9e37);
  }

  reset(map: SceneMap): void {
    this.level = new Uint8Array(map.cols * map.rows);
    const cells: number[] = [];
    for (let i = 0; i < map.layer.length; i++) if (map.layer[i] === Layer.Path) cells.push(i);
    this.pathCells = Int32Array.from(cells);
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
