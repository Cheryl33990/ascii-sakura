import { describe, expect, it } from "vitest";
import { DEFAULT_GRID } from "../src/grid";
import { buildLighting } from "../src/light";
import { PETALS, Petals, groundRow } from "../src/petals";
import { Pile } from "../src/pile";
import {
  FULL_FRAME, Layer, SCENE, buildScene, colToU, computeFrame, layerCounts, rowToV, uToCol, vToRow,
} from "../src/scene";
import { Ripples, cellToGround, projectGround } from "../src/water";

const cellW = DEFAULT_GRID.fontSize * DEFAULT_GRID.cellAspect;
const cellH = DEFAULT_GRID.fontSize * DEFAULT_GRID.lineHeight;
const gridFor = (w: number, h: number) => ({ cols: Math.floor(w / cellW), rows: Math.floor(h / cellH) });

describe("computeFrame", () => {
  it("draws desktop and phone-landscape screens exactly as designed", () => {
    for (const [w, h] of [[1920, 1080], [1440, 900], [844, 390], [1366, 1024 * 1.0]]) {
      expect(computeFrame(w, h)).toEqual(FULL_FRAME);
    }
  });

  it("keeps portrait screens in proportion instead of squeezing them", () => {
    const lo = SCENE.frame.aspect[0];
    for (const [w, h] of [[390, 844], [768, 1024], [1000, 1000]]) {
      const f = computeFrame(w, h);
      const A = w / h;
      // Same design units per pixel across and down as at the narrowest designed aspect.
      expect(f.uw / f.vh).toBeCloseTo(A / lo, 6);
      expect(f.uw).toBeGreaterThanOrEqual(SCENE.frame.minWidth - 1e-9);
      expect(f.uw).toBeLessThanOrEqual(1);
      expect(f.vh).toBeGreaterThanOrEqual(1);
      // The vanishing point stays on screen.
      const su = (SCENE.vp.u - f.u0) / f.uw, sv = (SCENE.vp.v - f.v0) / f.vh;
      expect(su).toBeGreaterThan(0.3);
      expect(su).toBeLessThan(0.9);
      expect(sv).toBeGreaterThan(0.2);
      expect(sv).toBeLessThan(0.8);
    }
  });

  it("is continuous at the edges of the designed range", () => {
    const [lo, hi] = SCENE.frame.aspect;
    const a = computeFrame(lo * 1000 - 0.01, 1000), b = computeFrame(hi * 1000 + 0.01, 1000);
    for (const f of [a, b]) {
      expect(f.u0).toBeCloseTo(0, 4);
      expect(f.uw).toBeCloseTo(1, 4);
      expect(f.v0).toBeCloseTo(0, 4);
      expect(f.vh).toBeCloseTo(1, 4);
    }
  });

  it("shows more of both banks on ultra-wide screens, same height", () => {
    const f = computeFrame(3440, 1000);
    expect(f.uw).toBeGreaterThan(1);
    expect(f.u0).toBeLessThan(0);
    expect(f.u0 + f.uw).toBeGreaterThan(1);
    expect([f.v0, f.vh]).toEqual([0, 1]);
  });
});

describe("frame conversions", () => {
  it("round-trip between cells and the design plane", () => {
    const f = computeFrame(390, 844), cols = 63, rows = 73;
    for (const x of [0, 0.5, 17.25, 63]) expect(uToCol(colToU(x, cols, f), cols, f)).toBeCloseTo(x, 9);
    for (const y of [0, 0.5, 40.75, 73]) expect(vToRow(rowToV(y, rows, f), rows, f)).toBeCloseTo(y, 9);
  });
});

describe("portrait scene (390 × 844)", () => {
  const { cols, rows } = gridFor(390, 844);
  const frame = computeFrame(390, 844);
  const map = buildScene(cols, rows, 1, { frame });
  const at = (su: number, sv: number) => map.layer[Math.floor(sv * rows) * cols + Math.floor(su * cols)];

  it("still has every layer, with sky above and ground below", () => {
    const n = layerCounts(map);
    for (const name of Object.keys(n)) expect(n[name]).toBeGreaterThan(0);
    expect(at(0.95, 0.02)).toBe(Layer.Sky);
    const bottom = at(0.3, 0.98);
    expect([Layer.Water, Layer.Stone, Layer.Path, Layer.Grass]).toContain(bottom);
  });

  it("puts the river left of the vanishing point and the path right of it", () => {
    let waterL = 0, waterR = 0, pathL = 0, pathR = 0;
    const vpCol = uToCol(SCENE.vp.u, cols, frame);
    for (let i = 0; i < map.layer.length; i++) {
      const left = (i % cols) + 0.5 < vpCol;
      if (map.layer[i] === Layer.Water) left ? waterL++ : waterR++;
      if (map.layer[i] === Layer.Path) left ? pathL++ : pathR++;
    }
    expect(waterL).toBeGreaterThan(waterR * 10);
    expect(pathR).toBeGreaterThan(pathL * 10);
  });

  it("projects water cells back onto themselves", () => {
    const tmp = new Float32Array(2);
    let checked = 0;
    for (let i = 0; i < map.layer.length; i += 7) {
      if (map.layer[i] !== Layer.Water) continue;
      cellToGround(map, i, tmp);
      projectGround(tmp[0], tmp[1], cols, rows, tmp, frame);
      expect(Math.floor(tmp[0])).toBe(i % cols);
      expect(Math.abs(tmp[1] - (Math.floor(i / cols) + 0.5))).toBeLessThan(0.6);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it("lands petals on screen and piles them on the path", () => {
    expect(groundRow(1, rows, frame)).toBeLessThan(rows);
    const light = buildLighting(map, 1).light;
    const p = new Petals(1);
    p.reset(map, light);
    const pile = new Pile(1);
    pile.reset(map);
    const g = { ripples: new Ripples(), pile };
    for (let t = 0; t < 30; t += 1 / 60) { g.ripples.update(1 / 60); pile.update(1 / 60); p.update(1 / 60, undefined, g); }
    expect(p.spawned).toBeGreaterThan(50);
    expect(p.count).toBeLessThanOrEqual(PETALS.max);
    expect(pile.piled).toBeGreaterThan(0);
  });
});
