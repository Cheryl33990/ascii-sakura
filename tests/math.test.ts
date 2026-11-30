import { describe, expect, it } from "vitest";
import { clamp, hash3, lerp, mulberry32, smoothstep } from "../src/math";

describe("clamp / lerp / smoothstep", () => {
  it("clamps into the range and leaves values inside it alone", () => {
    expect(clamp(-1, 0, 1)).toBe(0);
    expect(clamp(2, 0, 1)).toBe(1);
    expect(clamp(0.3, 0, 1)).toBe(0.3);
  });

  it("interpolates linearly, including beyond the ends", () => {
    expect(lerp(2, 6, 0)).toBe(2);
    expect(lerp(2, 6, 1)).toBe(6);
    expect(lerp(2, 6, 0.25)).toBe(3);
    expect(lerp(2, 6, 1.5)).toBe(8);
  });

  it("eases from 0 to 1 with flat ends, symmetric about the middle", () => {
    expect(smoothstep(0, 1, -5)).toBe(0);
    expect(smoothstep(0, 1, 5)).toBe(1);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(2, 4, 3)).toBe(0.5);
    for (let x = 0; x < 1; x += 0.05) {
      expect(smoothstep(0, 1, x + 0.05)).toBeGreaterThanOrEqual(smoothstep(0, 1, x));
      expect(smoothstep(0, 1, x) + smoothstep(0, 1, 1 - x)).toBeCloseTo(1, 10);
    }
    // Slope is zero at both ends: tiny steps barely move it.
    expect(smoothstep(0, 1, 1e-3)).toBeLessThan(1e-5);
  });
});

describe("hash3", () => {
  it("is a pure function into [0, 1)", () => {
    for (let x = -20; x < 20; x += 3) for (let y = -20; y < 20; y += 7) for (const z of [0, 1, 999]) {
      const h = hash3(x, y, z);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
      expect(hash3(x, y, z)).toBe(h);
    }
  });

  it("changes with every argument and spreads evenly", () => {
    expect(hash3(1, 2, 3)).not.toBe(hash3(2, 2, 3));
    expect(hash3(1, 2, 3)).not.toBe(hash3(1, 3, 3));
    expect(hash3(1, 2, 3)).not.toBe(hash3(1, 2, 4));
    const bins = new Array(10).fill(0);
    const N = 20000;
    for (let i = 0; i < N; i++) bins[Math.floor(hash3(i % 141, Math.floor(i / 141), 5) * 10)]++;
    for (const b of bins) expect(Math.abs(b - N / 10)).toBeLessThan(N / 10 * 0.1);
  });
});

describe("mulberry32", () => {
  it("replays the same sequence for the same seed", () => {
    const a = mulberry32(42), b = mulberry32(42);
    for (let i = 0; i < 100; i++) expect(a()).toBe(b());
  });

  it("gives a different sequence for a different seed", () => {
    const a = mulberry32(1), b = mulberry32(2);
    let same = 0;
    for (let i = 0; i < 100; i++) if (a() === b()) same++;
    expect(same).toBe(0);
  });

  it("stays in [0, 1) with a mean near 1/2", () => {
    const r = mulberry32(7);
    let sum = 0, lo = Infinity, hi = -Infinity;
    const N = 20000;
    for (let i = 0; i < N; i++) {
      const v = r();
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
      sum += v;
    }
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThan(1);
    expect(Math.abs(sum / N - 0.5)).toBeLessThan(0.01);
  });
});
