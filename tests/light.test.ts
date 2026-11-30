import { describe, expect, it } from "vitest";
import { LIGHT, buildLighting, reflectionBlur, reflectionJitter } from "../src/light";
import { canopyColor, shadeCell } from "../src/renderer";
import { Layer, buildScene } from "../src/scene";

const cols = 240, rows = 80;
const map = buildScene(cols, rows, 1);
const lm = buildLighting(map, 1);
const idx = (c: number, r: number) => r * cols + c;
const isL = (c: number, r: number, L: Layer) =>
  c >= 0 && r >= 0 && c < cols && r < rows && map.layer[idx(c, r)] === L;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe("buildLighting", () => {
  it("is reproducible for a seed and bounded", () => {
    const again = buildLighting(map, 1);
    expect(again.light).toEqual(lm.light);
    expect(again.reflCanopy).toEqual(lm.reflCanopy);
    for (const v of lm.light) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});

describe("canopy light", () => {
  it("is brighter on upper-right edges than on lower edges", () => {
    const upRight: number[] = [], lower: number[] = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (!isL(c, r, Layer.Canopy)) continue;
      const exposedUR = !isL(c + 1, r - 1, Layer.Canopy) && !isL(c + 1, r, Layer.Canopy);
      const exposedBelow = !isL(c, r + 1, Layer.Canopy) && isL(c, r - 1, Layer.Canopy);
      if (exposedUR) upRight.push(lm.light[idx(c, r)]);
      if (exposedBelow) lower.push(lm.light[idx(c, r)]);
    }
    expect(upRight.length).toBeGreaterThan(20);
    expect(lower.length).toBeGreaterThan(20);
    expect(mean(upRight)).toBeGreaterThan(mean(lower) + 0.08);
  });

  it("has a real spread of light and shade", () => {
    const vals: number[] = [];
    for (let i = 0; i < map.layer.length; i++) if (map.layer[i] === Layer.Canopy) vals.push(lm.light[i]);
    const lit = vals.filter((v) => v > 0.6).length / vals.length;
    const dark = vals.filter((v) => v < 0.35).length / vals.length;
    expect(lit).toBeGreaterThan(0.1);
    expect(dark).toBeGreaterThan(0.1);
  });

  it("stays pink in the deepest shade instead of going grey", () => {
    for (const d of [0, 0.5, 1]) {
      const [r, g, b] = canopyColor(0, d);
      expect(r - g).toBeGreaterThan(50);
      expect(r).toBeGreaterThanOrEqual(b);
    }
    // And through the full shading path, for an actual shaded canopy cell.
    for (let i = 0; i < map.layer.length; i++) {
      if (map.layer[i] !== Layer.Canopy || lm.light[i] > 0.2 || map.depth[i] > 3) continue;
      const cell = shadeCell(map, lm, i, i % cols, Math.floor(i / cols))!;
      expect(cell.rgb[0] - cell.rgb[1]).toBeGreaterThan(40);
      break;
    }
  });
});

describe("path dappled shade", () => {
  const shaded = (c: number, r: number) => isL(c, r, Layer.Path) && lm.light[idx(c, r)] < 0.5;

  it("covers a moderate share of the path", () => {
    let path = 0, shade = 0;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (!isL(c, r, Layer.Path)) continue;
      path++;
      if (shaded(c, r)) shade++;
    }
    expect(shade / path).toBeGreaterThan(0.15);
    expect(shade / path).toBeLessThan(0.6);
  });

  it("forms several separate patches", () => {
    const seen = new Uint8Array(cols * rows);
    let patches = 0;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (!shaded(c, r) || seen[idx(c, r)]) continue;
      let size = 0;
      const stack = [[c, r]];
      seen[idx(c, r)] = 1;
      while (stack.length) {
        const [x, y] = stack.pop()!;
        size++;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (shaded(nx, ny) && !seen[idx(nx, ny)]) { seen[idx(nx, ny)] = 1; stack.push([nx, ny]); }
        }
      }
      if (size >= 4) patches++;
    }
    expect(patches).toBeGreaterThanOrEqual(5);
  });

  it("is blotchy, not striped: most rows and columns mix sun and shade", () => {
    const mixed = (cells: [number, number][]) => {
      const p = cells.filter(([c, r]) => isL(c, r, Layer.Path));
      if (p.length < 6) return null;
      const s = p.filter(([c, r]) => shaded(c, r)).length;
      return s > 0 && s < p.length;
    };
    const tally = (results: (boolean | null)[]) => {
      const real = results.filter((x) => x !== null && x !== undefined) as boolean[];
      return real.filter(Boolean).length / real.length;
    };
    const rowsMixed = tally(Array.from({ length: rows }, (_, r) =>
      mixed(Array.from({ length: cols }, (_, c) => [c, r] as [number, number]))));
    const colsMixed = tally(Array.from({ length: cols }, (_, c) =>
      mixed(Array.from({ length: rows }, (_, r) => [c, r] as [number, number]))));
    expect(rowsMixed).toBeGreaterThan(0.5);
    expect(colsMixed).toBeGreaterThan(0.5);
  });
});

describe("water reflection", () => {
  // Per-cell comparison with the screen cell mirrored about the horizon is not valid here:
  // the canopy is close (z ≈ 1.5–3), so the reflected ray sees it from below with large parallax.
  it("reflects both pink canopy and blue sky over sizeable areas", () => {
    const vals: number[] = [];
    for (let i = 0; i < map.layer.length; i++) if (map.layer[i] === Layer.Water) vals.push(lm.reflCanopy[i]);
    expect(vals.filter((v) => v >= 0.75).length / vals.length).toBeGreaterThan(0.2);
    expect(vals.filter((v) => v === 0).length / vals.length).toBeGreaterThan(0.1);
  });

  it("blurs more with distance", () => {
    let prev = -Infinity;
    for (let z = 0.5; z < 40; z += 0.5) {
      const b = reflectionBlur(z);
      expect(b).toBeGreaterThanOrEqual(prev);
      prev = b;
    }
    expect(reflectionBlur(30)).toBeGreaterThan(reflectionBlur(1) * 5);
  });

  it("jitters horizontally within a bounded amplitude", () => {
    const offs: number[] = [];
    for (let z = 1; z < 30; z += 0.1) offs.push(reflectionJitter(z, 1));
    for (const o of offs) expect(Math.abs(o)).toBeLessThanOrEqual(LIGHT.jitterAmp);
    expect(Math.max(...offs) - Math.min(...offs)).toBeGreaterThan(LIGHT.jitterAmp * 0.3);
  });
});
