import { describe, expect, it } from "vitest";
import { buildLighting } from "../src/light";
import { PETALS, Petals, type WindSample } from "../src/petals";
import { Layer, buildScene } from "../src/scene";
import { WIND, WindField } from "../src/wind";

const STEP = 1 / 60;
const cols = 240, rows = 80;

function field(seed = 1): WindField {
  const w = new WindField(seed);
  w.reset(cols, rows);
  return w;
}

describe("WindField", () => {
  it("is deterministic for a seed", () => {
    const a = field(), b = field();
    for (let k = 0; k < 600; k++) { a.update(STEP); b.update(STEP); }
    expect(Array.from(a.u)).toEqual(Array.from(b.u));
    expect(Array.from(a.sway)).toEqual(Array.from(b.sway));
  });

  it("brings a gust within the longest gap, and gusts stay bounded", () => {
    const w = field();
    // Track the extremes in the loop and assert once: an expect() per step is what made
    // these long simulations slow.
    let peak = 0, firstGust = -1, sMin = Infinity, sMax = -Infinity;
    for (let t = 0; t < 120; t += STEP) {
      w.update(STEP);
      const s = w.strength();
      sMin = Math.min(sMin, s);
      sMax = Math.max(sMax, s);
      if (s > 0.05 && firstGust < 0) firstGust = t;
      peak = Math.max(peak, Math.abs(w.gustSpeed()));
    }
    expect(sMin).toBeGreaterThanOrEqual(0);
    expect(sMax).toBeLessThanOrEqual(1);
    expect(firstGust).toBeGreaterThan(0);
    expect(firstGust).toBeLessThanOrEqual(WIND.gustGap[1] + 0.1);
    expect(peak).toBeGreaterThanOrEqual(WIND.gustStrength[0] * 0.9);
    expect(peak).toBeLessThanOrEqual(WIND.gustStrength[1]);
  });

  it("brings no gusts and keeps the canopy still with reduced motion, but still takes drags", () => {
    const w = field();
    w.reducedMotion = true;
    for (let t = 0; t < 2 * WIND.gustGap[1]; t += STEP) {
      w.update(STEP);
      expect(w.strength()).toBe(0);
      expect(w.sway.every((s) => s === 0)).toBe(true);
    }
    w.inject(cols / 2, rows / 2, 40, 0);
    w.update(STEP);
    expect(w.uAt(cols / 2, rows / 2)).toBeGreaterThan(WIND.breeze * (1 + WIND.turbulence));
  });

  it("is a light breeze when calm", () => {
    const w = field();
    w.update(STEP);
    expect(w.strength()).toBe(0);
    const max = WIND.breeze * (1 + WIND.turbulence) + 1e-4;
    for (let r = 0; r < rows; r += 7) for (let c = 0; c < cols; c += 11) {
      expect(Math.abs(w.uAt(c, r))).toBeLessThanOrEqual(max);
    }
  });

  it("puts dragged air near the pointer only, and lets it fade", () => {
    const w = field();
    w.update(STEP);
    const calmNear = w.uAt(60, 40), calmFar = w.uAt(200, 10);
    w.inject(60, 40, 50, 0);
    w.update(STEP);
    expect(w.uAt(60, 40) - calmNear).toBeGreaterThan(15);
    expect(Math.abs(w.uAt(200, 10) - calmFar)).toBeLessThan(0.5);
    for (let t = 0; t < 5; t += STEP) w.update(STEP);
    expect(Math.abs(w.uAt(60, 40) - w.uAt(64, 40))).toBeLessThan(1); // back to ambient
    expect(Math.abs(w.uAt(60, 40))).toBeLessThan(WIND.breeze * (1 + WIND.turbulence) + 0.5);
  });

  it("sways the canopy by whole cells within ±swayMax, and not at all in a calm", () => {
    const w = field();
    w.update(STEP);
    expect(Array.from(w.sway).every((o) => o === 0)).toBe(true);
    // Same checks as per-row expects, gathered first: 60 s × 80 rows would be ~580k expect() calls.
    let moved = false, allWhole = true, widest = 0;
    for (let t = 0; t < 60; t += STEP) {
      w.update(STEP);
      for (const o of w.sway) {
        if (!Number.isInteger(o)) allWhole = false;
        widest = Math.max(widest, Math.abs(o));
        if (o !== 0) moved = true;
      }
    }
    expect(allWhole).toBe(true);
    expect(widest).toBeLessThanOrEqual(WIND.swayMax);
    expect(moved).toBe(true);
  });
});

describe("petals in the wind", () => {
  const map = buildScene(cols, rows, 1);
  const light = buildLighting(map, 1).light;
  const steady = (u: number, strength = 0): WindSample => ({ uAt: () => u, vAt: () => 0, strength: () => strength });

  it("drift downwind", () => {
    const calm = new Petals(1), windy = new Petals(1);
    calm.reset(map, light);
    windy.reset(map, light);
    for (let t = 0; t < 8; t += STEP) { calm.update(STEP, steady(0)); windy.update(STEP, steady(15)); }
    const meanVx = (p: Petals) => {
      let s = 0, n = 0;
      for (let k = 0; k < PETALS.max; k++) if (p.alive[k]) { s += p.vx[k]; n++; }
      return s / n;
    };
    expect(meanVx(windy)).toBeGreaterThan(meanVx(calm) + 3);
  });

  it("release far more during a gust", () => {
    expect(Petals.releaseFactor(0)).toBe(1);
    expect(Petals.releaseFactor(1)).toBeGreaterThan(5);
    const calm = new Petals(1), gust = new Petals(1);
    calm.reset(map, light);
    gust.reset(map, light);
    for (let t = 0; t < 1; t += STEP) { calm.update(STEP, steady(0)); gust.update(STEP, steady(0, 1)); }
    expect(gust.spawned).toBeGreaterThan(calm.spawned * 4);
  });

  it("shed from the canopy around a drag, and only above the speed threshold", () => {
    const p = new Petals(1);
    p.reset(map, light);
    // A canopy cell in the upper left.
    const i = map.layer.findIndex((L, k) => L === Layer.Canopy && (k % cols) > 20 && (k % cols) < 100);
    const c = i % cols, r = Math.floor(i / cols);
    p.shedAround(c, r, PETALS.dragShedMin * 0.5, 0.5);
    expect(p.spawned).toBe(0);
    p.shedAround(c, r, PETALS.dragShedFull, 0.5);
    expect(p.spawned).toBeGreaterThan(20);
    for (let k = 0; k < PETALS.max; k++) {
      if (!p.alive[k]) continue;
      expect(Math.abs(p.x[k] - c)).toBeLessThanOrEqual(PETALS.dragShedRadius[0] + 1);
      expect(Math.abs(p.y[k] - r)).toBeLessThanOrEqual(PETALS.dragShedRadius[1] + 1);
    }
  });

  it("never exceed the pool in a sustained blizzard", () => {
    const p = new Petals(1);
    p.reset(map, light);
    for (let t = 0; t < 20; t += STEP) {
      p.update(STEP, steady(25, 1));
      p.shedAround(60, 10, 80, STEP);
      expect(p.count).toBeLessThanOrEqual(PETALS.max);
    }
  });
});
