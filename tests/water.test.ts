import { describe, expect, it } from "vitest";
import { buildLighting } from "../src/light";
import { PETALS, Petals, type Ground, type WindSample } from "../src/petals";
import { PILE, Pile } from "../src/pile";
import { Layer, SCENE, buildScene } from "../src/scene";
import { Ripples, WATER, cellToGround, flowSpeed, projectGround, stepFloat } from "../src/water";

const STEP = 1 / 60;
const cols = 240, rows = 80;
const map = buildScene(cols, rows, 1);
const light = buildLighting(map, 1).light;
const tmp = new Float32Array(2);
const CALM: WindSample = { uAt: () => 0, vAt: () => 0, strength: () => 0 };

function ground(): Ground {
  const pile = new Pile(1);
  pile.reset(map);
  return { ripples: new Ripples(), pile };
}

function firstCell(L: Layer, pred: (c: number, r: number) => boolean = () => true): number {
  for (let i = 0; i < map.layer.length; i++) if (map.layer[i] === L && pred(i % cols, Math.floor(i / cols))) return i;
  throw new Error("no such cell");
}

describe("river current", () => {
  it("is fastest mid-stream and slower at the banks", () => {
    const [r0, r1] = SCENE.river;
    const mid = flowSpeed((r0 + r1) / 2);
    expect(mid).toBeCloseTo(WATER.flow, 5);
    expect(flowSpeed(r0)).toBeLessThan(mid);
    expect(flowSpeed(r1)).toBeLessThan(mid);
  });

  it("carries floating petals toward the viewer and keeps them inside the river", () => {
    let x = -0.5, z = 6;
    for (let t = 0; t < 10; t += STEP) {
      const zPrev = z;
      expect(stepFloat(x, z, STEP, t, 40, cols, 1, tmp)).toBe(true);
      [x, z] = [tmp[0], tmp[1]];
      expect(z).toBeLessThan(zPrev);
      expect(x).toBeGreaterThanOrEqual(SCENE.river[0] + WATER.bankMargin);
      expect(x).toBeLessThanOrEqual(SCENE.river[1] - WATER.bankMargin);
    }
  });

  it("projects water cells back onto themselves", () => {
    let checked = 0;
    for (let i = 0; i < map.layer.length; i += 37) {
      if (map.layer[i] !== Layer.Water) continue;
      cellToGround(map, i, tmp);
      projectGround(tmp[0], tmp[1], cols, rows, tmp);
      expect(Math.floor(tmp[0])).toBe(i % cols);
      expect(Math.abs(tmp[1] - (Math.floor(i / cols) + 0.5))).toBeLessThan(0.6);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe("Ripples", () => {
  it("grow, fade and expire", () => {
    const rp = new Ripples();
    rp.add(-0.5, 4);
    expect(rp.count).toBe(1);
    const r1 = rp.radius(0);
    rp.update(0.5);
    expect(rp.radius(0)).toBeGreaterThan(r1);
    expect(rp.strength(0)).toBeLessThan(1);
    rp.update(WATER.rippleLife);
    expect(rp.count).toBe(0);
    expect(rp.alive[0]).toBe(0);
  });

  it("never hold more than maxRipples, replacing the oldest", () => {
    const rp = new Ripples();
    for (let k = 0; k < WATER.maxRipples * 3; k++) { rp.add(-0.5, 3 + k * 0.01); rp.update(0.01); }
    expect(rp.count).toBeLessThanOrEqual(WATER.maxRipples);
    let alive = 0;
    for (const a of rp.alive) alive += a;
    expect(alive).toBe(rp.count);
  });

  it("draw a ring around the landing point, not a filled disc", () => {
    const rp = new Ripples();
    rp.add(-0.5, 3);
    rp.update(0.8);
    const R = rp.radius(0);
    expect(rp.ringAt(0, -0.5 + R, 3, cols, rows)).toBeGreaterThan(0);
    expect(rp.ringAt(0, -0.5, 3 + R, cols, rows)).toBeGreaterThan(0);
    expect(rp.ringAt(0, -0.5 + R * 0.2, 3, cols, rows)).toBe(0);
    expect(rp.ringAt(0, -0.5 + R * 2, 3, cols, rows)).toBe(0);
  });
});

describe("Pile", () => {
  const pathCell = firstCell(Layer.Path);

  it("grows by one per petal up to the cap and logs every change", () => {
    const pile = new Pile(1);
    pile.reset(map);
    for (let k = 0; k < PILE.maxLevel; k++) expect(pile.add(pathCell)).toBe(true);
    expect(pile.add(pathCell)).toBe(false);
    expect(pile.level[pathCell]).toBe(PILE.maxLevel);
    expect(pile.piled).toBe(1);
    expect(pile.head).toBe(PILE.maxLevel);
    expect(pile.log[0]).toBe(pathCell);
  });

  it("sweeps petals landing just beside the path onto it, but not from far away", () => {
    const pile = new Pile(1);
    pile.reset(map);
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

  it("weathers away over time", () => {
    const pile = new Pile(1);
    pile.reset(map);
    let n = 0;
    for (let i = 0; i < map.layer.length; i++) if (map.layer[i] === Layer.Path) { pile.add(i); n++; }
    expect(pile.piled).toBe(n);
    for (let t = 0; t < PILE.levelLife; t += STEP) pile.update(STEP);
    // Each level lasts levelLife on average, so after that long roughly 1 − e^−1 ≈ 63% are gone.
    expect(pile.piled / n).toBeGreaterThan(0.2);
    expect(pile.piled / n).toBeLessThan(0.55);
  });
});

describe("landing", () => {
  /** Release one petal, aim it to land on `cell` (same column, that cell's ground row,
   *  no sway) and step until it is no longer airborne. Returns its slot. */
  function dropOnto(p: Petals, cell: number, g: Ground): number {
    const k = p.releaseAt(firstCell(Layer.Canopy));
    expect(k).toBeGreaterThanOrEqual(0);
    const c = cell % cols, r = Math.floor(cell / cols);
    p.x[k] = c + 0.5;
    p.y[k] = r - 0.5;
    p.ground[k] = r + 0.01;
    p.z[k] = map.depth[cell];
    p.amp[k] = 0;
    for (let t = 0; t < 2 && p.alive[k] && !p.floating[k]; t += STEP) p.update(STEP, CALM, g);
    return k;
  }

  function fresh(): Petals {
    const p = new Petals(1);
    p.reset(map, light);
    return p;
  }

  it("turns a petal landing on water into a floating petal with a ripple", () => {
    const g = ground(), p = fresh();
    const water = firstCell(Layer.Water, (c, r) => r > rows * 0.75 && c > cols * 0.3);
    const k = dropOnto(p, water, g);
    expect(p.floating[k]).toBe(1);
    expect(p.floatCount).toBeGreaterThanOrEqual(1);
    expect(g.ripples.count).toBeGreaterThanOrEqual(1);
  });

  it("adds a petal landing on the path to the pile", () => {
    const g = ground(), p = fresh();
    const path = firstCell(Layer.Path, (_, r) => r > rows * 0.75);
    const k = dropOnto(p, path, g);
    expect(p.alive[k]).toBe(0);
    expect(g.pile.level[path]).toBeGreaterThanOrEqual(1);
  });

  it("lets a petal landing on grass simply vanish", () => {
    const g = ground(), p = fresh();
    const grass = firstCell(Layer.Grass, (_, r) => r > rows * 0.6);
    const k = dropOnto(p, grass, g);
    expect(p.alive[k]).toBe(0);
    expect(p.floating[k]).toBe(0);
    expect(g.pile.level[grass]).toBe(0);
  });

  it("caps floating petals and the whole pool in a long run", () => {
    const g = ground();
    const p = new Petals(1);
    p.reset(map, light);
    const gust: WindSample = { uAt: () => 6, vAt: () => 0, strength: () => 0.6 };
    let sawFloat = false;
    for (let t = 0; t < 60; t += STEP) {
      g.ripples.update(STEP);
      g.pile.update(STEP);
      p.update(STEP, gust, g);
      expect(p.floatCount).toBeLessThanOrEqual(WATER.maxFloat);
      expect(p.count).toBeLessThanOrEqual(PETALS.max);
      if (p.floatCount > 0) sawFloat = true;
    }
    expect(sawFloat).toBe(true);
    expect(g.pile.piled).toBeGreaterThan(0);
    let floating = 0;
    for (let k = 0; k < PETALS.max; k++) {
      if (!p.floating[k]) continue;
      floating++;
      expect(p.alive[k]).toBe(1);
    }
    expect(floating).toBe(p.floatCount);
  });

  it("piles petals on the foreground path too (fed by the overhead trees)", () => {
    const g = ground();
    const p = new Petals(1);
    p.reset(map, light);
    for (let t = 0; t < 60; t += STEP) { g.ripples.update(STEP); g.pile.update(STEP); p.update(STEP, CALM, g); }
    let fg = 0, fgPath = 0;
    for (let i = 0; i < map.layer.length; i++) {
      if (map.layer[i] !== Layer.Path || Math.floor(i / cols) < rows * 0.55) continue;
      fgPath++;
      if (g.pile.level[i] > 0) fg++;
    }
    expect(fg / fgPath).toBeGreaterThan(0.03);
  });

  it("is deterministic with ground effects", () => {
    const run = () => {
      const g = ground();
      const p = new Petals(1);
      p.reset(map, light);
      for (let t = 0; t < 20; t += STEP) { g.ripples.update(STEP); g.pile.update(STEP); p.update(STEP, CALM, g); }
      return [Array.from(p.x), p.floatCount, g.pile.head] as const;
    };
    expect(run()).toEqual(run());
  });
});
