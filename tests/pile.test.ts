import { describe, expect, it } from "vitest";
import { PILE, Pile } from "../src/pile";
import { Layer, SCENE, buildScene } from "../src/scene";

const STEP = 1 / 60;
const cols = 240, rows = 80;
const map = buildScene(cols, rows, 1);

function firstCell(L: Layer, pred: (c: number, r: number) => boolean = () => true): number {
  for (let i = 0; i < map.layer.length; i++) if (map.layer[i] === L && pred(i % cols, Math.floor(i / cols))) return i;
  throw new Error("no such cell");
}

const pathCells: number[] = [];
for (let i = 0; i < map.layer.length; i++) if (map.layer[i] === Layer.Path) pathCells.push(i);

function fresh(seed = 1): Pile {
  const pile = new Pile(seed);
  pile.reset(map);
  return pile;
}

/** `piled` must always equal the number of cells with a pile. */
function countPiled(pile: Pile): number {
  let n = 0;
  for (let i = 0; i < pile.level.length; i++) if (pile.level[i] > 0) n++;
  return n;
}

describe("Pile", () => {
  const pathCell = firstCell(Layer.Path);

  it("grows by one per petal up to the cap and logs every change", () => {
    const pile = fresh();
    for (let k = 0; k < PILE.maxLevel; k++) expect(pile.add(pathCell)).toBe(true);
    expect(pile.add(pathCell)).toBe(false);
    expect(pile.level[pathCell]).toBe(PILE.maxLevel);
    expect(pile.piled).toBe(1);
    expect(pile.head).toBe(PILE.maxLevel);
    expect(pile.log[0]).toBe(pathCell);
  });

  it("sweeps petals landing just beside the path onto it, but not from far away", () => {
    const pile = fresh();
    // Grass right of the path, in a row that has path.
    const worldX = (i: number) => (((i % cols) + 0.5) / cols - SCENE.vp.u) * map.depth[i];
    const near = firstCell(Layer.Grass, (c, r) => {
      const i = r * cols + c;
      const x = worldX(i);
      return x > SCENE.path[1] && x < SCENE.path[1] + PILE.sweepWorld * 0.5 && map.layer[i - 1] === Layer.Path;
    });
    expect(pile.addNear(near)).toBe(true);
    expect(pile.piled).toBe(1);
    const target = pile.log[0];
    expect(map.layer[target]).toBe(Layer.Path);
    expect(Math.floor(target / cols)).toBe(Math.floor(near / cols));
    const far = firstCell(Layer.Grass, (c, r) => worldX(r * cols + c) < SCENE.river[0] - 0.5);
    expect(pile.addNear(far)).toBe(false);
    expect(pile.piled).toBe(1);
  });

  it("does nothing before it has a scene", () => {
    const pile = new Pile(1);
    expect(pile.addNear(0)).toBe(false);
    pile.update(STEP); // no path cells yet: must not throw
    expect(pile.piled).toBe(0);
  });

  it("weathers away over time", () => {
    const pile = fresh();
    for (const i of pathCells) pile.add(i);
    expect(pile.piled).toBe(pathCells.length);
    for (let t = 0; t < PILE.levelLife; t += STEP) pile.update(STEP);
    // Each level lasts levelLife on average, so after that long roughly 1 − e^−1 ≈ 63% are gone.
    expect(pile.piled / pathCells.length).toBeGreaterThan(0.2);
    expect(pile.piled / pathCells.length).toBeLessThan(0.55);
  });

  it("keeps its piled count, level bounds and change log consistent through adds and decay", () => {
    const pile = fresh();
    let pick = 12345;
    const rand = () => (pick = (pick * 1103515245 + 12345) >>> 0) / 4294967296;
    for (let step = 0; step < 3000; step++) {
      for (let k = 0; k < 3; k++) pile.add(pathCells[Math.floor(rand() * pathCells.length)]);
      pile.update(STEP);
      if (step % 500 === 0) expect(pile.piled).toBe(countPiled(pile));
    }
    expect(pile.piled).toBe(countPiled(pile));
    for (const i of pathCells) expect(pile.level[i]).toBeLessThanOrEqual(PILE.maxLevel);
    // Only path cells ever pile up or appear in the log.
    for (let i = 0; i < pile.level.length; i++) if (pile.level[i] > 0) expect(map.layer[i]).toBe(Layer.Path);
    const logged = Math.min(pile.head, PILE.logSize);
    for (let k = 0; k < logged; k++) expect(map.layer[pile.log[k]]).toBe(Layer.Path);
  });

  it("is deterministic for a seed", () => {
    const run = () => {
      const pile = fresh(7);
      for (const i of pathCells) { pile.add(i); pile.add(i); }
      for (let t = 0; t < 30; t += STEP) pile.update(STEP);
      return pile;
    };
    const a = run(), b = run();
    expect(Array.from(a.level)).toEqual(Array.from(b.level));
    expect(a.head).toBe(b.head);
  });

  it("starts over on reset: empty, log rewound and a new epoch for readers", () => {
    const pile = fresh();
    pile.add(pathCell);
    const epoch = pile.epoch;
    pile.reset(map);
    expect(pile.piled).toBe(0);
    expect(pile.head).toBe(0);
    expect(pile.level.every((l) => l === 0)).toBe(true);
    expect(pile.epoch).toBe(epoch + 1);
  });
});
