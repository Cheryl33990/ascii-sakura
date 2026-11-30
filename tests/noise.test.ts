import { describe, expect, it } from "vitest";
import { hash3 } from "../src/math";
import { fbm, valueNoise } from "../src/noise";

describe("valueNoise", () => {
  it("hits the lattice hash exactly at integer points", () => {
    for (let x = -3; x <= 3; x++) for (let y = -3; y <= 3; y++) {
      expect(valueNoise(x, y, 9)).toBeCloseTo(hash3(x, y, 9), 12);
    }
  });

  it("stays in [0, 1] and is deterministic", () => {
    for (let x = -5; x < 5; x += 0.37) for (let y = -5; y < 5; y += 0.41) {
      const n = valueNoise(x, y, 3);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
      expect(valueNoise(x, y, 3)).toBe(n);
    }
  });

  it("is continuous: a tiny step makes a tiny change, also across cell borders", () => {
    const eps = 1e-4;
    for (const [x, y] of [[0.5, 0.5], [1 - eps / 2, 2.3], [3.7, 4 - eps / 2], [-2.2, -0.9]]) {
      expect(Math.abs(valueNoise(x + eps, y, 1) - valueNoise(x, y, 1))).toBeLessThan(1e-3);
      expect(Math.abs(valueNoise(x, y + eps, 1) - valueNoise(x, y, 1))).toBeLessThan(1e-3);
    }
  });

  it("depends on the seed", () => {
    let differ = 0;
    for (let i = 0; i < 20; i++) if (valueNoise(i * 0.7, i * 0.3, 1) !== valueNoise(i * 0.7, i * 0.3, 2)) differ++;
    expect(differ).toBeGreaterThan(15);
  });
});

describe("fbm", () => {
  it("equals plain value noise with one octave", () => {
    for (let x = 0; x < 4; x += 0.6) expect(fbm(x, x * 0.5, 4, 1)).toBeCloseTo(valueNoise(x, x * 0.5, 4), 12);
  });

  it("stays in [0, 1] and is deterministic", () => {
    for (let x = -4; x < 4; x += 0.29) for (let y = -4; y < 4; y += 0.33) {
      const n = fbm(x, y, 11);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
      expect(fbm(x, y, 11)).toBe(n);
    }
  });

  it("adds finer detail with more octaves", () => {
    // fbm is normalised, so total change doesn't have to grow; what grows is the share of
    // change at short range: mean |Δ| over a 0.05 step relative to mean |Δ| over a 1.0 step.
    const detail = (octaves: number) => {
      let short = 0, long = 0;
      for (let x = 0; x < 40; x += 0.05) {
        short += Math.abs(fbm(x + 0.05, 1.3, 2, octaves) - fbm(x, 1.3, 2, octaves));
        long += Math.abs(fbm(x + 1, 1.3, 2, octaves) - fbm(x, 1.3, 2, octaves));
      }
      return short / long;
    };
    expect(detail(2)).toBeGreaterThan(detail(1));
    expect(detail(4)).toBeGreaterThan(detail(1) * 1.3);
  });
});
