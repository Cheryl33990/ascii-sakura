/**
 * Colour themes (stage 7): every colour the renderer uses, plus lighting overrides.
 *
 * `day` is the original sunny palette. `night` is yozakura — blossoms lit up from below
 * against a dark sky. `paper` is a light, ink-on-paper look: glyph density means ink, so
 * where `ink` is set the brightness → glyph mapping is flipped (sunlit = sparse paper).
 * Themes are picked once at load (`?theme=`), so they only cost a normal bake.
 */
import { LIGHT, norm, type LightConfig } from "./light";

export type RGB = [number, number, number];

export interface Theme {
  /** Canvas background, also painted under dynamic glyphs so they don't overprint. */
  bg: RGB;
  /** Light background: denser glyphs mean darker ink, so the brightness → glyph ramp flips. */
  ink: boolean;
  /** Aerial perspective: distant cells fade toward `haze` by up to `hazeMax`. */
  haze: RGB;
  hazeMax: number;
  sky: {
    zenith: RGB;
    horizon: RGB;
    /** Fraction of the daylight stroke dither kept (night: just a few stars). */
    density: number;
    glyphs: readonly string[];
  };
  /** Three-stop canopy ramp: shade, mid, lit. */
  canopy: readonly [RGB, RGB, RGB];
  path: { dim: RGB; bright: RGB; shadow: RGB };
  trunk: RGB;
  grass: { lo: RGB; hi: RGB; petal: RGB };
  stone: RGB;
  water: {
    deep: RGB;
    light: RGB;
    /** Sky as seen mirrored in the river (zenith, horizon). */
    sky: readonly [RGB, RGB];
  };
  /** Airborne petals: per depth layer (near, mid, far), PETALS.tones tones each. */
  petals: readonly (readonly RGB[])[];
  /** Floating rafts, per depth layer. */
  float: readonly RGB[];
  /** Ripple ring tones, weakest → freshest. */
  ripple: readonly RGB[];
  pile: { lit: RGB; shade: RGB };
  /** Lighting overrides merged over LIGHT. */
  light: Partial<LightConfig>;
  /** Page chrome (nav links, key hints) drawn over the scene. */
  ui: RGB;
}

const DAY_SKY_ZENITH: RGB = [96, 150, 215];
const DAY_SKY_HORIZON: RGB = [180, 210, 238];

export const DAY: Theme = {
  bg: [11, 10, 16],
  ink: false,
  haze: [196, 210, 228],
  hazeMax: 0.75,
  sky: { zenith: DAY_SKY_ZENITH, horizon: DAY_SKY_HORIZON, density: 1, glyphs: ["·", "-", "~", "."] },
  canopy: [[150, 70, 118], [214, 112, 158], [255, 228, 238]],
  path: { dim: [200, 150, 175], bright: [255, 232, 240], shadow: [150, 95, 125] },
  trunk: [120, 92, 90],
  grass: { lo: [52, 130, 64], hi: [136, 204, 104], petal: [255, 196, 214] },
  stone: [150, 142, 140],
  water: { deep: [58, 112, 180], light: [156, 208, 246], sky: [DAY_SKY_ZENITH, DAY_SKY_HORIZON] },
  petals: [
    [[255, 244, 248], [255, 220, 232], [255, 204, 222]],
    [[248, 214, 228], [240, 196, 216], [250, 228, 236]],
    [[222, 206, 222], [212, 198, 216], [230, 218, 230]],
  ],
  float: [[236, 176, 200], [214, 172, 198], [192, 176, 204]],
  ripple: [[120, 170, 220], [160, 205, 240], [210, 235, 255]],
  pile: { lit: [255, 214, 228], shade: [170, 110, 140] },
  light: {},
  ui: [236, 214, 226],
};

/** Yozakura: light-up from below (lanterns along the path), a starry dark sky. */
export const NIGHT: Theme = {
  bg: [8, 8, 18],
  ink: false,
  haze: [30, 32, 66],
  hazeMax: 0.55,
  sky: { zenith: [120, 130, 190], horizon: [150, 140, 200], density: 0.09, glyphs: [".", "·", ".", "+"] },
  canopy: [[104, 44, 98], [206, 92, 154], [255, 222, 238]],
  path: { dim: [156, 100, 130], bright: [255, 210, 200], shadow: [62, 40, 70] },
  trunk: [70, 46, 56],
  grass: { lo: [32, 70, 54], hi: [74, 124, 88], petal: [220, 160, 188] },
  stone: [96, 94, 116],
  water: { deep: [18, 30, 66], light: [64, 92, 156], sky: [[22, 28, 60], [44, 44, 84]] },
  petals: [
    [[255, 236, 244], [255, 214, 230], [250, 200, 222]],
    [[224, 184, 212], [206, 172, 206], [232, 198, 222]],
    [[156, 136, 176], [146, 128, 170], [166, 146, 184]],
  ],
  float: [[214, 152, 184], [174, 134, 174], [124, 114, 156]],
  ripple: [[44, 64, 116], [74, 104, 164], [134, 164, 214]],
  pile: { lit: [255, 200, 204], shade: [92, 58, 88] },
  ui: [206, 196, 236],
  light: {
    // Toward the light: below and slightly toward the viewer, so crowns glow from underneath.
    sun: norm([0.2, -1, -0.45]),
    diffuse: 0.95,
    wrap: 0.5,
    undersideAO: 1, // the underside is the lit side now
    topFade: 0.75,
    ambient: 0.16,
    groundSun: LIGHT.groundSun, // moonlight dapples the path from where the sun was
  },
};

/** Ink and pale washes on warm paper. */
export const PAPER: Theme = {
  bg: [242, 234, 220],
  ink: true,
  haze: [242, 234, 220],
  hazeMax: 0.7,
  sky: { zenith: [140, 162, 196], horizon: [186, 196, 212], density: 0.6, glyphs: ["·", "-", "~", "."] },
  canopy: [[150, 36, 78], [210, 100, 142], [238, 176, 198]],
  path: { dim: [190, 120, 150], bright: [214, 150, 176], shadow: [140, 70, 104] },
  trunk: [88, 58, 54],
  grass: { lo: [78, 120, 70], hi: [124, 158, 96], petal: [210, 100, 146] },
  stone: [136, 126, 120],
  water: { deep: [36, 66, 128], light: [106, 136, 188], sky: [[116, 146, 196], [166, 186, 212]] },
  petals: [
    [[206, 48, 110], [220, 80, 132], [194, 62, 114]],
    [[218, 110, 152], [212, 120, 162], [226, 130, 168]],
    [[214, 160, 182], [208, 166, 188], [220, 176, 196]],
  ],
  float: [[194, 80, 122], [206, 122, 154], [206, 162, 184]],
  ripple: [[106, 136, 188], [76, 106, 166], [36, 66, 136]],
  pile: { lit: [226, 140, 172], shade: [172, 70, 110] },
  light: {},
  ui: [96, 56, 70],
};

export const THEMES = { day: DAY, night: NIGHT, paper: PAPER } as const;
export type ThemeName = keyof typeof THEMES;

/** LIGHT with a theme's overrides applied. */
export function lightFor(theme: Theme): LightConfig {
  return { ...LIGHT, ...theme.light };
}

export const css = (c: RGB): string => `rgb(${c.map(Math.round).join(",")})`;
export const cssAlpha = (c: RGB, a: number): string => `rgba(${c.map(Math.round).join(",")},${a})`;

/** Colours that stay the same in every theme: the blueprint reveal (always drafting blue)
 *  and the diagnostic views. They live here too, so every colour is in this one module. */
export const BLUEPRINT_COLORS = {
  bg: [14, 34, 66] as RGB,
  grid: [34, 70, 112] as RGB, // faint construction grid
  outline: [150, 220, 245] as RGB,
  fill: [70, 130, 175] as RGB, // sparse interior hatching
  label: [180, 230, 250] as RGB,
  labelBg: [10, 26, 52] as RGB, // caption panel, drawn at labelBgAlpha
  labelBgAlpha: 0.82,
};

export const DEBUG_COLORS = {
  /** `?view=layers`, indexed by Layer: sky, canopy, trunk, grass, water, stone, path. */
  layers: [
    [110, 160, 230], [255, 150, 190], [140, 100, 80], [80, 170, 80],
    [60, 110, 220], [160, 160, 160], [240, 220, 200],
  ] as readonly RGB[],
  /** `?view=light`: grey from no light to full light on canopy and path… */
  lightGrey: [30, 255] as const,
  /** …water from no canopy reflection to full… */
  lightWater: [[40, 80, 200], [255, 120, 180]] as [RGB, RGB],
  /** …and everything else. */
  lightOther: [20, 20, 24] as RGB,
  /** `?debug` overlay panel and text. */
  overlayBg: [0, 0, 0] as RGB,
  overlayBgAlpha: 0.7,
  overlayText: [153, 255, 238] as RGB,
};
