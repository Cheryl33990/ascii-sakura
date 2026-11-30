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
import { PETALS, PETAL_LAYERS, layerForDepth, occludes, type Petals } from "./petals";
import { PILE, type Pile } from "./pile";
import { Layer, SCENE, type SceneMap } from "./scene";
import { WATER, type Ripples } from "./water";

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

// Stage 6: rafts (floating petals) look a little wet and darker than airborne ones.
const FLOAT_TONES: readonly RGB[] = [[236, 176, 200], [214, 172, 198], [192, 176, 204]]; // near, mid, far
const FLOAT_GLYPHS: readonly string[][] = [["o", "*"], ["+", ","], ["."]];
// Ripple rings: water highlights, brightest when fresh.
const RIPPLE_TONES: readonly RGB[] = [[120, 170, 220], [160, 205, 240], [210, 235, 255]];
const RIPPLE_LEVELS = RIPPLE_TONES.length;
const RIPPLE_CAP = 4096; // ring cells per level per frame
// Path pile: one glyph per level; colour follows the baked path light (dappled shade).
const PILE_GLYPHS = ["", ".", "o", "@"];
const PILE_LIT: RGB = [255, 214, 228];
const PILE_SHADE: RGB = [170, 110, 140];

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
  /** Stage 5: canopy glyphs on a transparent layer, drawn row by row with a wind offset. */
  private canopyCache: HTMLCanvasElement = document.createElement("canvas");
  private split = false;
  private font = "";
  // Per-frame petal buckets, allocated once: bucket b holds petal ids in [b*max, b*max + n).
  private petalIds = new Int32Array(PETAL_BUCKETS * PETALS.max);
  private petalN = new Int32Array(PETAL_BUCKETS);
  private petalColor = PETAL_TONES.flat().map((c) => `rgb(${c.map(Math.round).join(",")})`);
  /** Stage 6: pile glyphs, updated incrementally from the Pile change log. */
  private pileCache: HTMLCanvasElement = document.createElement("canvas");
  private pileRead = 0; // renderer-side read position in pile.log (never written back)
  private pileEpoch = -1;
  private rippleCells = new Int32Array(RIPPLE_LEVELS * RIPPLE_CAP * 2); // per level: c, r pairs
  private rippleN = new Int32Array(RIPPLE_LEVELS);
  private rippleColor = RIPPLE_TONES.map((c) => `rgb(${c.join(",")})`);
  private floatColor = FLOAT_TONES.map((c) => `rgb(${c.join(",")})`);
  private box = new Int32Array(4);

  constructor(private canvas: HTMLCanvasElement, private grid: Grid, private view: View = "scene") {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas not supported");
    this.ctx = ctx;
  }

  /** Match the backing store to the CSS size so glyphs stay crisp on HiDPI. */
  resize(widthPx: number, heightPx: number): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.pileEpoch = -1; // the pile cache is redrawn at the new size
    for (const cv of [this.canvas, this.cache, this.canopyCache, this.pileCache]) {
      cv.width = Math.round(widthPx * this.dpr);
      cv.height = Math.round(heightPx * this.dpr);
    }
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.font = `bold ${this.grid.spec.fontSize}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
    this.ctx.font = this.font;
    this.ctx.textBaseline = "top";
  }

  /** Rasterise the static scene once. In the scene view with a `behind` map (the scene
   *  without canopy), the backdrop and the canopy go to separate caches so the canopy
   *  can sway over what it normally hides. */
  bakeScene(map: SceneMap, lm: LightMap, behind?: { map: SceneMap; lm: LightMap }): void {
    this.split = this.view === "scene" && behind !== undefined;
    const bg = this.split ? behind! : { map, lm };
    this.rasterize(this.cache, true, bg.map, (i, c, r) => {
      if (this.view === "layers") return { ch: "█", rgb: LAYER_DEBUG[bg.map.layer[i]] };
      if (this.view === "light") return lightDebugCell(bg.map, bg.lm, i);
      return shadeCell(bg.map, bg.lm, i, c, r);
    });
    this.rasterize(this.canopyCache, false, map, (i, c, r) =>
      this.split && map.layer[i] === Layer.Canopy ? shadeCell(map, lm, i, c, r) : null);
  }

  /** Draw every cell `cellAt` returns into a cache, bucketed by quantised colour. */
  private rasterize(
    target: HTMLCanvasElement, opaque: boolean, map: SceneMap,
    cellAt: (i: number, c: number, r: number) => { ch: string; rgb: RGB } | null,
  ): void {
    const cx = target.getContext("2d")!;
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.clearRect(0, 0, target.width, target.height);
    cx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (opaque) {
      cx.fillStyle = BG;
      cx.fillRect(0, 0, target.width, target.height);
    }
    cx.font = this.font;
    cx.textBaseline = "top";

    const buckets = new Map<string, number[]>(); // colour -> [c, r, glyphIndex...]
    const glyphs: string[] = [];
    const glyphIdx = new Map<string, number>();
    const Q = 10; // colour quantisation step

    for (let r = 0; r < map.rows; r++) {
      for (let c = 0; c < map.cols; c++) {
        const cell = cellAt(r * map.cols + c, c, r);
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
        const [px, py] = this.grid.toPx(list[k], list[k + 1]);
        cx.fillText(glyphs[list[k + 2]], px, py);
      }
    }
  }

  /** Blit the backdrop (in the scene view: the scene without its canopy). */
  drawBackdrop(): void {
    const { ctx, dpr } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.cache, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Blit the canopy with each row shifted by `sway[row]` whole cells.
   *  Consecutive rows with the same offset go out as one drawImage. */
  drawCanopy(sway?: Int8Array): void {
    if (!this.split) return;
    const { ctx, dpr } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const W = this.canopyCache.width, H = this.canopyCache.height;
    const rows = this.grid.rows;
    let still = !sway || sway.length !== rows;
    if (!still) { still = true; for (let r = 0; r < rows; r++) if (sway![r] !== 0) { still = false; break; } }
    if (still || !sway) {
      ctx.drawImage(this.canopyCache, 0, 0);
    } else {
      let r0 = 0;
      for (let r = 1; r <= rows; r++) {
        if (r < rows && sway[r] === sway[r0]) continue;
        const y0 = Math.round(this.grid.toPx(0, r0)[1] * dpr);
        const y1 = r === rows ? H : Math.round(this.grid.toPx(0, r)[1] * dpr);
        const dx = Math.round(this.grid.toPx(sway[r0], 0)[0] * dpr);
        if (y1 > y0) ctx.drawImage(this.canopyCache, 0, y0, W, y1 - y0, dx, y0, W, y1 - y0);
        r0 = r;
      }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Everything on the ground / water plane, drawn between the backdrop and the canopy so
   *  the crown covers it: the path pile, ripple rings and floating petals. */
  drawGround(petals: Petals, ripples: Ripples, pile: Pile, map: SceneMap, lm: LightMap): void {
    if (this.view !== "scene") return;
    this.syncPile(pile, map, lm);
    const { ctx, dpr } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.pileCache, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawRipples(ripples, map);
    this.drawFloats(petals, map);
  }

  /** Bring the pile cache up to date: only cells logged since the last read are redrawn.
   *  Reads the Pile, never writes to it. */
  private syncPile(pile: Pile, map: SceneMap, lm: LightMap): void {
    const cx = this.pileCache.getContext("2d")!;
    if (this.pileEpoch !== pile.epoch || pile.head - this.pileRead > PILE.logSize) {
      cx.setTransform(1, 0, 0, 1, 0, 0);
      cx.clearRect(0, 0, this.pileCache.width, this.pileCache.height);
      this.prepare(cx);
      for (let i = 0; i < pile.level.length; i++) if (pile.level[i] > 0) this.drawPileCell(cx, pile, map, lm, i);
      this.pileEpoch = pile.epoch;
      this.pileRead = pile.head;
      return;
    }
    if (this.pileRead === pile.head) return;
    this.prepare(cx);
    for (; this.pileRead < pile.head; this.pileRead++) {
      this.drawPileCell(cx, pile, map, lm, pile.log[this.pileRead % PILE.logSize]);
    }
  }

  private prepare(cx: CanvasRenderingContext2D): void {
    cx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    cx.font = this.font;
    cx.textBaseline = "top";
  }

  private drawPileCell(cx: CanvasRenderingContext2D, pile: Pile, map: SceneMap, lm: LightMap, cell: number): void {
    const { cellW, cellH } = this.grid;
    const [px, py] = this.grid.toPx(cell % map.cols, Math.floor(cell / map.cols));
    const lvl = pile.level[cell];
    if (lvl === 0) { cx.clearRect(px, py, cellW, cellH); return; }
    cx.fillStyle = BG;
    cx.fillRect(px, py, cellW, cellH);
    const rgb = mix(PILE_SHADE, PILE_LIT, lm.light[cell]);
    cx.fillStyle = `rgb(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])})`;
    cx.fillText(PILE_GLYPHS[lvl], px, py);
  }

  /** Ripple rings: water cells within each ripple's screen box whose ground point lies on
   *  the ring, bucketed into a few brightness levels. */
  private drawRipples(ripples: Ripples, map: SceneMap): void {
    const { ctx, rippleCells, rippleN, box } = this;
    rippleN.fill(0);
    for (let k = 0; k < WATER.maxRipples; k++) {
      if (!ripples.alive[k]) continue;
      ripples.bounds(k, map.cols, map.rows, box);
      for (let r = box[1]; r <= box[3]; r++) for (let c = box[0]; c <= box[2]; c++) {
        const i = r * map.cols + c;
        if (map.layer[i] !== Layer.Water) continue;
        const z = map.depth[i];
        const x = ((c + 0.5) / map.cols - SCENE.vp.u) * z;
        const s = ripples.ringAt(k, x, z, map.cols, map.rows);
        if (s <= 0) continue;
        const lvl = Math.min(RIPPLE_LEVELS - 1, Math.floor(s * RIPPLE_LEVELS));
        if (rippleN[lvl] >= RIPPLE_CAP) continue;
        const o = (lvl * RIPPLE_CAP + rippleN[lvl]++) * 2;
        rippleCells[o] = c;
        rippleCells[o + 1] = r;
      }
    }
    const { cellW, cellH } = this.grid;
    for (let lvl = 0; lvl < RIPPLE_LEVELS; lvl++) {
      if (rippleN[lvl] === 0) continue;
      ctx.fillStyle = BG;
      for (let k = 0; k < rippleN[lvl]; k++) {
        const o = (lvl * RIPPLE_CAP + k) * 2;
        const [px, py] = this.grid.toPx(rippleCells[o], rippleCells[o + 1]);
        ctx.fillRect(px, py, cellW, cellH);
      }
      ctx.fillStyle = this.rippleColor[lvl];
      for (let k = 0; k < rippleN[lvl]; k++) {
        const o = (lvl * RIPPLE_CAP + k) * 2;
        const c = rippleCells[o], r = rippleCells[o + 1];
        const [px, py] = this.grid.toPx(c, r);
        ctx.fillText(hash3(c, r, 3) < 0.5 ? "~" : "-", px, py);
      }
    }
  }

  /** Floating petals, by depth band: clear their cells, then one fillStyle per band. */
  private drawFloats(petals: Petals, map: SceneMap): void {
    if (petals.floatCount === 0) return;
    const { ctx } = this;
    const { cellW, cellH } = this.grid;
    for (let L = 0; L < PETAL_LAYERS; L++) {
      for (let pass = 0; pass < 2; pass++) {
        ctx.fillStyle = pass === 0 ? BG : this.floatColor[L];
        for (let p = 0; p < PETALS.max; p++) {
          if (!petals.floating[p] || layerForDepth(petals.z[p]) !== L) continue;
          const c = Math.floor(petals.x[p]), r = Math.floor(petals.y[p]);
          if (!this.grid.inBounds(c, r) || occludes(map, r * map.cols + c, petals.z[p])) continue;
          const [px, py] = this.grid.toPx(c, r);
          if (pass === 0) ctx.fillRect(px, py, cellW, cellH);
          else {
            const g = FLOAT_GLYPHS[L];
            ctx.fillText(g[petals.tone[p] % g.length], px, py);
          }
        }
      }
    }
  }

  /** Draw live petals over the blitted scene, one fillStyle per colour bucket.
   *  A petal is hidden where the scene cell is nearer than the petal. */
  drawPetals(petals: Petals, map: SceneMap): void {
    if (this.view !== "scene") return;
    const { ctx, petalIds, petalN } = this;
    const max = PETALS.max;
    petalN.fill(0);
    for (let p = 0; p < max; p++) {
      if (!petals.alive[p] || petals.floating[p]) continue;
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
