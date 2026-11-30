import { describe, expect, it } from "vitest";
import { buildLighting } from "../src/light";
import { PETALS, PetalLayer, Petals, groundRow, layerForDepth, occludes } from "../src/petals";
import { Layer, buildScene } from "../src/scene";

const cols = 240, rows = 80;
const map = buildScene(cols, rows, 1);
const light = buildLighting(map, 1).light;
const STEP = 1 / 60;

function run(seconds: number, seed = 1): Petals {
  const p = new Petals(seed);
  p.reset(map, light);
  for (let t = 0; t < seconds; t += STEP) p.update(STEP);
  return p;
}

describe("Petals", () => {
  it("is deterministic for a seed", () => {
    const a = run(5), b = run(5);
    expect(a.count).toBe(b.count);
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
    expect(Array.from(a.y)).toEqual(Array.from(b.y));
  });

  it("releases fewer petals with reduced motion, but still some", () => {
    const normal = run(1);
    const calm = new Petals(1);
    calm.reducedMotion = true;
    calm.reset(map, light);
    for (let t = 0; t < 1; t += STEP) calm.update(STEP);
    expect(calm.count).toBeGreaterThan(0);
    expect(calm.count).toBeLessThanOrEqual(Math.ceil(normal.count * PETALS.reducedRate) + 1);
  });

  it("has emitters in every layer", () => {
    const p = new Petals(1);
    p.reset(map, light);
    for (const L of [PetalLayer.Near, PetalLayer.Mid, PetalLayer.Far]) expect(p.emitterCount(L)).toBeGreaterThan(0);
  });

  it("never exceeds the pool and keeps recycling petals", () => {
    const p = new Petals(1);
    p.reset(map, light);
    let peak = 0;
    for (let t = 0; t < 60; t += STEP) {
      p.update(STEP);
      let n = 0;
      for (let k = 0; k < PETALS.max; k++) n += p.alive[k];
      expect(n).toBe(p.count);
      expect(n).toBeLessThanOrEqual(PETALS.max);
      peak = Math.max(peak, n);
    }
    expect(peak).toBeGreaterThan(50);
    expect(p.spawned).toBeGreaterThan(PETALS.max); // slots were reused
  });

  it("releases petals from canopy cells, in the layer matching the cell depth", () => {
    const p = new Petals(3);
    p.reset(map, light);
    // Step until the first release; those petals have moved by exactly one step.
    while (p.count === 0) p.update(STEP);
    let checked = 0;
    for (let k = 0; k < PETALS.max; k++) {
      if (!p.alive[k]) continue;
      // Undo the single step of motion to recover the spawn cell.
      const c = Math.floor(p.x[k] - p.vx[k] * STEP);
      const r = Math.floor(p.y[k] - p.vy[k] * STEP);
      if (r < 0) continue; // from the overhead trees above the frame (tested separately)
      const i = r * cols + c;
      expect(map.layer[i]).toBe(Layer.Canopy);
      expect(p.z[k]).toBe(map.depth[i]);
      expect(p.layer[k]).toBe(layerForDepth(p.z[k]));
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("releases overhead petals above the frame, over the near path, landing in the foreground", () => {
    const p = new Petals(5);
    p.reset(map, light);
    const before = new Uint8Array(PETALS.max);
    let seen = 0;
    const o = PETALS.overhead;
    for (let t = 0; t < 10; t += STEP) {
      before.set(p.alive);
      p.update(STEP);
      for (let k = 0; k < PETALS.max; k++) {
        if (before[k] || !p.alive[k]) continue; // only petals released this step
        if (p.y[k] - p.vy[k] * STEP >= 0) continue; // canopy petal
        seen++;
        expect(p.y[k] - p.vy[k] * STEP).toBeGreaterThanOrEqual(-o.rowsAbove);
        expect(p.x[k]).toBeGreaterThanOrEqual(-1);
        expect(p.x[k]).toBeLessThan(cols + 1);
        expect(p.z[k]).toBeGreaterThanOrEqual(o.z[0]);
        expect(p.z[k]).toBeLessThanOrEqual(o.z[1]);
        // Lands in the foreground: below the middle of the screen.
        expect(p.ground[k]).toBeGreaterThan(rows * 0.6);
      }
    }
    expect(seen).toBeGreaterThan(10);
  });

  it("falls fastest in the near layer and slowest in the far layer", () => {
    const p = run(20);
    const vy: number[][] = [[], [], []];
    for (let k = 0; k < PETALS.max; k++) if (p.alive[k]) vy[p.layer[k]].push(p.vy[k]);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    for (const xs of vy) expect(xs.length).toBeGreaterThan(5);
    expect(mean(vy[0])).toBeGreaterThan(mean(vy[1]));
    expect(mean(vy[1])).toBeGreaterThan(mean(vy[2]));
  });

  it("sways with bounded speed", () => {
    const p = run(20);
    for (let k = 0; k < PETALS.max; k++) {
      if (!p.alive[k]) continue;
      const maxVx = PETALS.speed[p.layer[k]] * PETALS.swayAmp[1] * PETALS.swayOmega[1];
      expect(Math.abs(p.vx[k])).toBeLessThanOrEqual(maxVx + 1e-4);
    }
  });

  it("drops petals once they reach their ground row", () => {
    const p = run(30);
    for (let k = 0; k < PETALS.max; k++) {
      if (p.alive[k]) expect(p.y[k]).toBeLessThan(p.ground[k]);
    }
  });
});

describe("helpers", () => {
  it("places the ground row lower on screen for nearer depths", () => {
    expect(groundRow(1.5, rows)).toBeGreaterThan(groundRow(4, rows));
    expect(groundRow(4, rows)).toBeGreaterThan(groundRow(20, rows));
  });

  it("splits depth into near / mid / far", () => {
    expect(layerForDepth(1.6)).toBe(PetalLayer.Near);
    expect(layerForDepth(4)).toBe(PetalLayer.Mid);
    expect(layerForDepth(12)).toBe(PetalLayer.Far);
  });

  it("hides a petal behind nearer scene cells but not behind sky or farther cells", () => {
    const i = map.layer.findIndex((L) => L === Layer.Canopy);
    const z = map.depth[i];
    expect(occludes(map, i, z * 2)).toBe(true);
    expect(occludes(map, i, z)).toBe(false);
    const sky = map.layer.findIndex((L) => L === Layer.Sky);
    expect(occludes(map, sky, 1000)).toBe(false);
  });
});
