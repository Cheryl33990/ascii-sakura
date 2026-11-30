/**
 * Draws the scene to a canvas.
 *
 * The static scene (stages 2–3: composition + baked lighting) is rasterised once per resize into an offscreen
 * canvas and blitted every frame; dynamic layers (petals, wind, ripples) will
 * draw on top of it. Cells are bucketed by quantised colour so each colour
 * sets fillStyle once.
 */
import { Grid } from "./grid";
import { clamp, hash3, lerp, smoothstep } from "./math";
import type { LightMap } from "./light";
import { PETALS, PETAL_LAYERS, occludes, type Petals } from "./petals";
import { Layer, type SceneMap } from "./scene";

export type RGB = [number, number, number];
export type View = "scene" | "layers" | "light";

const BG = "#0b0a10";
const HAZE: RGB = [196, 210, 228];

/** Flat colours for the ?view=layers debug view. */
const LAYER_DEBUG: RGB[] = [
  [110, 160, 230], [255, 150, 190], [140, 100, 80], [80, 170, 80],
  [60, 110, 220], [160, 160, 160], [240, 220, 200],
];

// Canopy: a three-stop ramp that stays rose-pink in the shade instead of going grey.
const CANOPY_SHADOW: RGB = [150, 70, 118];
const CANOPY_MID: RGB = [214, 112, 158];
const CANOPY_LIT: RGB = [255, 228, 238];
// Petal path: sunlit petals vs petals in dappled shade (dusty mauve).
const PATH_DIM: RGB = [200, 150, 175];
const PATH_BRIGHT: RGB = [255, 232, 240];
const PATH_SHADOW: RGB = [150, 95, 125];
const PATH_SHADOW_MIX = 0.8;
const PATH_SHADOW_THIN = 0.35; // extra sparseness in full shade
// Sky gradient (zenith → horizon), shared by the sky and its reflection.
const SKY_ZENITH: RGB = [96, 150, 215];
const SKY_HORIZON: RGB = [180, 210, 238];
const TRUNK: RGB = [120, 92, 90];
// Water: base colour ramp, and how much of the mirror image shows (near → far).
const WATER_DEEP: RGB = [58, 112, 180];
const WATER_LIGHT: RGB = [156, 208, 246];
const REFL_DIM = 0.92; // reflections are a little darker than the source
const FRESNEL_NEAR = 0.62;
const FRESNEL_FAR = 0.95;

// Falling petals: per layer, a few tones. Near petals are near-white so they read against the
// pink canopy; far ones are pale and drift toward the haze.
const PETAL_TONES: readonly RGB[][] = [
  [[255, 244, 248], [255, 220, 232], [255, 204, 222]],
  [[248, 214, 228], [240, 196, 216], [250, 228, 236]],
  [[222, 206, 222], [212, 198, 216], [230, 218, 230]],
];
/** Tumble glyphs per layer: heavy glyphs read as big petals, dots as distant ones. */
const PETAL_GLYPHS: readonly string[][] = [
  ["*", "%", "@", "o"],
  ["+", "~", ",", "+"],
  [".", "'", "`", "."],
];
const PETAL_BUCKETS = PETAL_LAYERS * PETALS.tones;

/** Glyph ramp from sparse to dense, shared by canopy and path. */
export const RAMP = [" ", ".", ":", "-", "=", "+", "*", "%", "#", "@"] as const;

export function glyphFor(brightness: number): string {
  const i = Math.min(RAMP.length - 1, Math.max(0, Math.floor(brightness * RAMP.length)));
  return RAMP[i];
}

const pick = <T>(arr: readonly T[], t: number): T => arr[Math.min(arr.length - 1, Math.floor(t * arr.length))];
const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const scale = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];

/** Canopy colour for a light level 0..1 (and cluster density); always pink. */
export function canopyColor(light: number, density: number): RGB {
  const t = clamp(light * 0.8 + density * 0.2, 0, 1);
  return t < 0.5 ? mix(CANOPY_SHADOW, CANOPY_MID, t * 2) : mix(CANOPY_MID, CANOPY_LIT, (t - 0.5) * 2);
}

const skyColor = (zenith: number): RGB => mix(SKY_ZENITH, SKY_HORIZON, 1 - zenith);

/** Decide glyph + colour for one cell. Returns null for an empty cell. */
export function shadeCell(map: SceneMap, lm: LightMap, i: number, c: number, r: number): { ch: string; rgb: RGB } | null {
  const L = map.layer[i];
  const lt = lm.light[i];
  const val = map.value[i];
  const z = map.depth[i];
  const rnd = hash3(c, r, 99);
  let ch: string;
  let rgb: RGB;

  switch (L) {
    case Layer.Sky: {
      // Daylight sky: a soft dither of light-blue strokes, brighter toward the horizon.
      if (rnd > 0.45 + 0.25 * (1 - val)) return null;
      ch = pick(["·", "-", "~", "."], hash3(c, r, 5));
      rgb = skyColor(val);
      return { ch, rgb };
    }
    case Layer.Canopy: {
      // Petal clusters: sunlit, dense faces get heavy glyphs; shaded undersides go airy.
      ch = glyphFor(0.08 + val * 0.45 + lt * 0.45 + (rnd - 0.5) * 0.12);
      rgb = canopyColor(lt, val);
      break;
    }
    case Layer.Trunk: {
      ch = rnd < 0.7 ? "|" : rnd < 0.85 ? "(" : ")";
      rgb = TRUNK;
      break;
    }
    case Layer.Grass: {
      // A few fallen petals already sprinkled on the bank.
      if (rnd < 0.08) { ch = "."; rgb = [255, 196, 214]; break; }
      ch = pick([",", "'", ";", "\"", "`"], hash3(c, r, 7));
      rgb = mix([52, 130, 64], [136, 204, 104], val);
      break;
    }
    case Layer.Water: {
      if (val < 0.35 && rnd < 0.5) return null; // dark gaps read as depth
      ch = val > 0.62 ? "≈" : rnd < 0.6 ? "~" : "-";
      const base = mix(WATER_DEEP, WATER_LIGHT, smoothstep(0.3, 0.8, val));
      let refl = mix(skyColor(lm.reflSky[i]), canopyColor(lm.reflLight[i], 0.6), lm.reflCanopy[i]);
      refl = scale(mix(refl, TRUNK, lm.reflTrunk[i]), REFL_DIM);
      rgb = mix(base, refl, lerp(FRESNEL_NEAR, FRESNEL_FAR, smoothstep(1, 12, z)));
      break;
    }
    case Layer.Stone: {
      ch = rnd < 0.6 ? "_" : "=";
      rgb = [150, 142, 140];
      break;
    }
    case Layer.Path: {
      // Dappled shade: petals there are darker and sparser.
      const shade = 1 - lt;
      if (val < 0.08 + shade * PATH_SHADOW_THIN) return null;
      ch = pick([".", ",", ":", "·", "o", "*"], (val * 0.7 + rnd * 0.3) * (0.5 + 0.5 * lt));
      rgb = mix(mix(PATH_DIM, PATH_BRIGHT, val), PATH_SHADOW, shade * PATH_SHADOW_MIX);
      break;
    }
    default:
      return null;
  }

  // Aerial perspective: distant things fade toward the haze colour.
  const haze = smoothstep(3, 18, z) * 0.75;
  return { ch, rgb: mix(rgb, HAZE, haze) };
}

/** ?view=light: grey = sunlight (canopy, path); water shows reflected canopy (pink) vs sky (blue). */
function lightDebugCell(map: SceneMap, lm: LightMap, i: number): { ch: string; rgb: RGB } {
  const L = map.layer[i];
  if (L === Layer.Canopy || L === Layer.Path) {
    const g = 30 + 225 * lm.light[i];
    return { ch: "█", rgb: [g, g, g] };
  }
  if (L === Layer.Water) return { ch: "█", rgb: mix([40, 80, 200], [255, 120, 180], lm.reflCanopy[i]) };
  return { ch: "█", rgb: [20, 20, 24] };
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private cache: HTMLCanvasElement = document.createElement("canvas");
  private font = "";
  // Per-frame petal buckets, allocated once: bucket b holds petal ids in [b*max, b*max + n).
  private petalIds = new Int32Array(PETAL_BUCKETS * PETALS.max);
  private petalN = new Int32Array(PETAL_BUCKETS);
  private petalColor = PETAL_TONES.flat().map((c) => `rgb(${c.map(Math.round).join(",")})`);

  constructor(private canvas: HTMLCanvasElement, private grid: Grid, private view: View = "scene") {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas not supported");
    this.ctx = ctx;
  }

  /** Match the backing store to the CSS size so glyphs stay crisp on HiDPI. */
  resize(widthPx: number, heightPx: number): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const cv of [this.canvas, this.cache]) {
      cv.width = Math.round(widthPx * this.dpr);
      cv.height = Math.round(heightPx * this.dpr);
    }
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.font = `bold ${this.grid.spec.fontSize}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
    this.ctx.font = this.font;
    this.ctx.textBaseline = "top";
  }

  /** Rasterise the static scene once into the offscreen cache. */
  bakeScene(map: SceneMap, lm: LightMap): void {
    const cx = this.cache.getContext("2d")!;
    cx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    cx.fillStyle = BG;
    cx.fillRect(0, 0, this.cache.width, this.cache.height);
    cx.font = this.font;
    cx.textBaseline = "top";

    const { cellW, cellH } = this.grid;
    const buckets = new Map<string, number[]>(); // colour -> [c, r, glyphIndex...]
    const glyphs: string[] = [];
    const glyphIdx = new Map<string, number>();
    const Q = 10; // colour quantisation step

    for (let r = 0; r < map.rows; r++) {
      for (let c = 0; c < map.cols; c++) {
        const i = r * map.cols + c;
        let cell: { ch: string; rgb: RGB } | null;
        if (this.view === "layers") cell = { ch: "█", rgb: LAYER_DEBUG[map.layer[i]] };
        else if (this.view === "light") cell = lightDebugCell(map, lm, i);
        else cell = shadeCell(map, lm, i, c, r);
        if (!cell) continue;
        const key = `rgb(${cell.rgb.map((x) => Math.round(x / Q) * Q).join(",")})`;
        let g = glyphIdx.get(cell.ch);
        if (g === undefined) { g = glyphs.length; glyphs.push(cell.ch); glyphIdx.set(cell.ch, g); }
        let list = buckets.get(key);
        if (!list) buckets.set(key, (list = []));
        list.push(c, r, g);
      }
    }
    for (const [color, list] of buckets) {
      cx.fillStyle = color;
      for (let k = 0; k < list.length; k += 3) {
        cx.fillText(glyphs[list[k + 2]], list[k] * cellW, list[k + 1] * cellH);
      }
    }
  }

  draw(): void {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.drawImage(this.cache, 0, 0);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  /** Draw live petals over the blitted scene, one fillStyle per colour bucket.
   *  A petal is hidden where the scene cell is nearer than the petal. */
  drawPetals(petals: Petals, map: SceneMap): void {
    if (this.view !== "scene") return;
    const { ctx, petalIds, petalN } = this;
    const max = PETALS.max;
    petalN.fill(0);
    for (let p = 0; p < max; p++) {
      if (!petals.alive[p]) continue;
      const c = Math.floor(petals.x[p]), r = Math.floor(petals.y[p]);
      if (!this.grid.inBounds(c, r) || occludes(map, r * map.cols + c, petals.z[p])) continue;
      const b = petals.layer[p] * PETALS.tones + petals.tone[p];
      petalIds[b * max + petalN[b]++] = p;
    }
    // Clear the scene glyph under each petal so the two characters don't overprint.
    const { cellW, cellH } = this.grid;
    ctx.fillStyle = BG;
    for (let b = 0; b < PETAL_BUCKETS; b++) {
      for (let k = 0; k < petalN[b]; k++) {
        const p = petalIds[b * max + k];
        const [px, py] = this.grid.toPx(Math.floor(petals.x[p]), Math.floor(petals.y[p]));
        ctx.fillRect(px, py, cellW, cellH);
      }
    }
    const quarter = Math.PI / 2;
    for (let b = 0; b < PETAL_BUCKETS; b++) {
      if (petalN[b] === 0) continue;
      ctx.fillStyle = this.petalColor[b];
      for (let k = 0; k < petalN[b]; k++) {
        const p = petalIds[b * max + k];
        const glyphs = PETAL_GLYPHS[petals.layer[p]];
        const g = glyphs[((Math.floor(petals.theta[p] / quarter) % glyphs.length) + glyphs.length) % glyphs.length];
        const [px, py] = this.grid.toPx(Math.floor(petals.x[p]), Math.floor(petals.y[p]));
        ctx.fillText(g, px, py);
      }
    }
  }

  drawDebug(lines: string[]): void {
    const { ctx } = this;
    ctx.fillStyle = "rgba(0,0,0,0.7)";
    ctx.fillRect(8, 8, 260, 12 + lines.length * 14);
    ctx.fillStyle = "#9fe";
    lines.forEach((l, i) => ctx.fillText(l, 16, 14 + i * 14));
  }
}
