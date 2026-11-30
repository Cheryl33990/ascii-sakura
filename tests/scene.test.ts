import { describe, expect, it } from "vitest";
import { fbm, valueNoise } from "../src/noise";
import { Layer, buildScene, layerCounts } from "../src/scene";

describe("noise", () => {
  it("is deterministic and bounded", () => {
    for (let i = 0; i < 300; i++) {
      const x = i * 0.37, y = i * 0.91;
      const v = fbm(x, y, 3);
      expect(v).toBe(fbm(x, y, 3));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
  it("is continuous (small step, small change)", () => {
    expect(Math.abs(valueNoise(1.5, 2.5) - valueNoise(1.501, 2.5))).toBeLessThan(0.01);
  });
});

describe("buildScene", () => {
  const cols = 240, rows = 80;
  const map = buildScene(cols, rows, 1);
  const at = (u: number, v: number) => map.layer[Math.floor(v * rows) * cols + Math.floor(u * cols)];

  it("is reproducible for a seed", () => {
    expect(buildScene(cols, rows, 1).layer).toEqual(map.layer);
  });

  it("places the big landmarks where the composition says", () => {
    expect(at(0.98, 0.03)).toBe(Layer.Sky); // top-right shows sky
    expect(at(0.3, 0.98)).toBe(Layer.Water); // river runs through the lower left
    expect(at(0.9, 0.98)).toBe(Layer.Path); // petal path in the lower right foreground
  });

  it("has every layer and a canopy-heavy upper left", () => {
    const counts = layerCounts(map);
    for (const [name, n] of Object.entries(counts)) expect(n, name).toBeGreaterThan(0);
    let canopy = 0, total = 0;
    for (let r = 0; r < rows * 0.35; r++) for (let c = 0; c < cols * 0.5; c++) {
      total++;
      if (map.layer[r * cols + c] === Layer.Canopy) canopy++;
    }
    expect(canopy / total).toBeGreaterThan(0.4);
  });

  it("projects depth: nearer rows on the ground have smaller z", () => {
    const zNear = map.depth[(rows - 1) * cols + Math.floor(cols * 0.9)];
    const zFar = map.depth[Math.floor(rows * 0.5) * cols + Math.floor(cols * 0.9)];
    expect(zNear).toBeLessThan(zFar);
  });
});

describe("buildScene without canopy (sway backdrop)", () => {
  const cols = 160, rows = 50;
  const full = buildScene(cols, rows, 1);
  const behind = buildScene(cols, rows, 1, { canopy: false });

  it("has no canopy and matches the full scene wherever the canopy wasn't", () => {
    for (let i = 0; i < full.layer.length; i++) {
      expect(behind.layer[i]).not.toBe(Layer.Canopy);
      if (full.layer[i] !== Layer.Canopy) expect(behind.layer[i]).toBe(full.layer[i]);
    }
  });
});
