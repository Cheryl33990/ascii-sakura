import { describe, expect, it } from "vitest";
import { buildLighting } from "../src/light";
import { PETALS, PETAL_LAYERS } from "../src/petals";
import { RAMP, shadeCell } from "../src/renderer";
import { Layer, SCENE, buildScene, canopySide } from "../src/scene";
import { DAY, THEMES, lightFor, type RGB, type Theme } from "../src/theme";

const cols = 240, rows = 80;
const map = buildScene(cols, rows, 1);
const dayLm = buildLighting(map, 1);

/** WCAG relative luminance and contrast ratio. */
function luminance([r, g, b]: RGB): number {
  const f = (x: number) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a: RGB, b: RGB): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

function allColors(t: Theme): RGB[] {
  return [
    t.bg, t.haze, t.sky.zenith, t.sky.horizon, ...t.canopy, t.path.dim, t.path.bright, t.path.shadow,
    t.trunk, t.grass.lo, t.grass.hi, t.grass.petal, t.stone, t.water.deep, t.water.light, ...t.water.sky,
    ...t.petals.flat(), ...t.float, ...t.ripple, t.pile.lit, t.pile.shade, t.ui,
  ];
}

describe("themes", () => {
  for (const [name, t] of Object.entries(THEMES)) {
    it(`${name}: has every tone, all colours in range`, () => {
      expect(t.petals.length).toBe(PETAL_LAYERS);
      for (const tones of t.petals) expect(tones.length).toBe(PETALS.tones);
      expect(t.float.length).toBe(PETAL_LAYERS);
      expect(t.ripple.length).toBe(3); // renderer RIPPLE_LEVELS
      for (const c of allColors(t)) for (const x of c) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(255);
      }
    });

    it(`${name}: petals and blossoms stand out from the background`, () => {
      for (const tone of t.petals[0]) expect(contrast(tone, t.bg)).toBeGreaterThan(3);
      expect(contrast(t.canopy[1], t.bg)).toBeGreaterThan(2);
      expect(contrast(t.ui, t.bg)).toBeGreaterThan(4.5); // nav text stays readable
    });
  }
});

describe("day theme", () => {
  it("renders exactly as before themes existed", () => {
    // Fingerprint of shadeCell over the whole map, recorded before the theme refactor.
    let h = 2166136261;
    const mixIn = (x: number) => { h = Math.imul(h ^ x, 16777619) >>> 0; };
    for (let i = 0; i < map.layer.length; i++) {
      const s = shadeCell(map, dayLm, i, i % cols, Math.floor(i / cols), DAY);
      if (!s) { mixIn(0); continue; }
      mixIn(s.ch.charCodeAt(0));
      for (const v of s.rgb) mixIn(Math.round(v * 100));
    }
    expect(h).toBe(1970381610);
  });
});

/** Mean canopy light in the lower vs upper half of each crown (world height). */
function crownHalves(lm: { light: Float32Array }): [number, number] {
  const s = [0, 0, 0, 0];
  for (let i = 0; i < map.layer.length; i++) {
    if (map.layer[i] !== Layer.Canopy) continue;
    const u = ((i % cols) + 0.5) / cols, v = (Math.floor(i / cols) + 0.5) / rows, z = map.depth[i];
    const hr = canopySide(u).h, h = SCENE.eye - (v - SCENE.vp.v) * z;
    const k = (h - hr[0]) / (hr[1] - hr[0]) < 0.5 ? 0 : 2;
    s[k] += lm.light[i];
    s[k + 1]++;
  }
  return [s[0] / s[1], s[2] / s[3]];
}

describe("night lighting", () => {
  it("lights the crowns from below, unlike the day", () => {
    const [dayLo, dayHi] = crownHalves(dayLm);
    expect(dayHi).toBeGreaterThan(dayLo);
    const [lo, hi] = crownHalves(buildLighting(map, 1, lightFor(THEMES.night)));
    expect(lo).toBeGreaterThan(hi + 0.1);
  });
});

describe("paper ink", () => {
  /** Mean glyph-ramp index of canopy cells in shade vs in light. */
  function density(t: Theme): [number, number] {
    const s = [0, 0, 0, 0];
    for (let i = 0; i < map.layer.length; i++) {
      if (map.layer[i] !== Layer.Canopy) continue;
      const lt = dayLm.light[i];
      if (lt > 0.3 && lt < 0.7) continue;
      const cell = shadeCell(map, dayLm, i, i % cols, Math.floor(i / cols), t);
      const k = lt <= 0.3 ? 0 : 2;
      s[k] += RAMP.indexOf(cell!.ch as (typeof RAMP)[number]);
      s[k + 1]++;
    }
    return [s[0] / s[1], s[2] / s[3]];
  }

  it("puts dense glyphs in the light on a dark ground, in the shade on paper", () => {
    const [dayShade, dayLit] = density(DAY);
    expect(dayLit).toBeGreaterThan(dayShade);
    const [paperShade, paperLit] = density(THEMES.paper);
    expect(paperShade).toBeGreaterThan(paperLit);
  });
});
