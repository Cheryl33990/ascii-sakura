import { describe, expect, it } from "vitest";
import { BLUEPRINT_COLORS, DEBUG_COLORS, cssAlpha } from "../src/theme";
import { LAYER_NAMES } from "../src/scene";

/** Every source file as text (Vite's raw import; no Node APIs needed). */
const sources = import.meta.glob("../src/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** Things that look like colours: an [r, g, b] triple, a CSS rgb()/rgba() with numbers,
 *  a hex colour string, or anything typed as RGB. */
const COLOUR_PATTERNS = [
  /\[\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\]/,
  /rgba?\(\s*\d/,
  /["'`]#[0-9a-fA-F]{3,8}["'`]/,
  /\bas RGB\b/,
];

/** Number triples outside theme.ts that are not colours. Add one only with a reason. */
const NOT_COLOURS = new Set([
  "[17, 15, 13]", // petals.ts PETALS.rate: releases per second per depth layer
]);

describe("colours", () => {
  it("are all defined in theme.ts (CLAUDE.md rule)", () => {
    const files = Object.keys(sources);
    expect(files.length).toBeGreaterThan(10);
    const found: string[] = [];
    for (const [file, text] of Object.entries(sources)) {
      if (file.endsWith("/theme.ts")) continue;
      text.split("\n").forEach((line, k) => {
        const code = line.replace(/\/\/.*$/, ""); // comments may mention colours
        for (const re of COLOUR_PATTERNS) {
          const m = code.match(re);
          if (m && !NOT_COLOURS.has(m[0])) found.push(`${file}:${k + 1}  ${line.trim()}`);
        }
      });
    }
    expect(found).toEqual([]);
  });

  it("keep shared palettes in range, with one layer colour per scene layer", () => {
    expect(DEBUG_COLORS.layers.length).toBe(LAYER_NAMES.length);
    const rgbs = [
      ...DEBUG_COLORS.layers, ...DEBUG_COLORS.lightWater, DEBUG_COLORS.lightOther,
      DEBUG_COLORS.overlayBg, DEBUG_COLORS.overlayText,
      BLUEPRINT_COLORS.bg, BLUEPRINT_COLORS.grid, BLUEPRINT_COLORS.outline,
      BLUEPRINT_COLORS.fill, BLUEPRINT_COLORS.label, BLUEPRINT_COLORS.labelBg,
    ];
    for (const c of rgbs) for (const v of c) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(255); }
    for (const a of [BLUEPRINT_COLORS.labelBgAlpha, DEBUG_COLORS.overlayBgAlpha]) { expect(a).toBeGreaterThan(0); expect(a).toBeLessThanOrEqual(1); }
    expect(cssAlpha([10, 26.4, 52], 0.82)).toBe("rgba(10,26,52,0.82)");
  });
});
