import { describe, expect, it } from "vitest";
import { Grid } from "../src/grid";
import { hash3, mulberry32 } from "../src/math";
import { RAMP, glyphFor } from "../src/renderer";

describe("Grid", () => {
  const spec = { fontSize: 10, cellAspect: 0.6, lineHeight: 1.2 }; // cell = 6 x 12

  it("derives cols/rows from viewport and allocates the field", () => {
    const g = new Grid(spec);
    expect(g.resize(600, 120)).toBe(true);
    expect([g.cols, g.rows]).toEqual([100, 10]);
    expect(g.field.length).toBe(1000);
  });

  it("reports no change when the cell count is the same", () => {
    const g = new Grid(spec);
    g.resize(600, 120);
    expect(g.resize(603, 125)).toBe(false);
  });

  it("round-trips pixel <-> cell", () => {
    const g = new Grid(spec);
    g.resize(600, 120);
    expect(g.toCell(13, 25)).toEqual([2, 2]);
    expect(g.toPx(2, 2)).toEqual([12, 24]);
    expect(g.inBounds(99, 9)).toBe(true);
    expect(g.inBounds(100, 0)).toBe(false);
  });
});

describe("math", () => {
  it("hash3 is deterministic and in [0,1)", () => {
    expect(hash3(1, 2, 3)).toBe(hash3(1, 2, 3));
    for (let i = 0; i < 200; i++) {
      const v = hash3(i, i * 7, 3);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("mulberry32 is reproducible per seed", () => {
    const a = mulberry32(42), b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

describe("glyphFor", () => {
  it("maps 0 to blank and 1 to the densest glyph", () => {
    expect(glyphFor(0)).toBe(" ");
    expect(glyphFor(1)).toBe(RAMP[RAMP.length - 1]);
  });
});
