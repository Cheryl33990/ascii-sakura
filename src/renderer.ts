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
import { Layer, SCENE, colToU, type SceneMap } from "./scene";
import { WATER, type Ripples } from "./water";
import { BLUEPRINT_COLORS, DAY, DEBUG_COLORS, css, cssAlpha, type RGB, type Theme } from "./theme";
import { BLUEPRINT, BLUEPRINT_STEPS, Look, type BlueprintState } from "./blueprint";

export type { RGB } from "./theme";
export type View = "scene" | "layers" | "light";

/** Flat colours for the ?view=layers debug view. */
// CSS strings built once, not per frame.
const LABEL_BG = cssAlpha(BLUEPRINT_COLORS.labelBg, BLUEPRINT_COLORS.labelBgAlpha);
const LABEL_FG = css(BLUEPRINT_COLORS.label);
const OVERLAY_BG = cssAlpha(DEBUG_COLORS.overlayBg, DEBUG_COLORS.overlayBgAlpha);
const OVERLAY_FG = css(DEBUG_COLORS.overlayText);

const PATH_SHADOW_MIX = 0.8;
const PATH_SHADOW_THIN = 0.35; // extra sparseness in full shade
const REFL_DIM = 0.92; // reflections are a little darker than the source
const FRESNEL_NEAR = 0.62;
const FRESNEL_FAR = 0.95;

/** Tumble glyphs per layer: heavy glyphs read as big petals, dots as distant ones. */
const PETAL_GLYPHS: readonly string[][] = [
  ["*", "%", "@", "o"],
  ["+", "~", ",", "+"],
  [".", "'", "`", "."],
];
const PETAL_BUCKETS = PETAL_LAYERS * PETALS.tones;

// Stage 6: rafts (floating petals) look a little wet and darker than airborne ones.
const FLOAT_GLYPHS: readonly string[][] = [["o", "*"], ["+", ","], ["."]];
const RIPPLE_LEVELS = 3; // ripple ring brightness levels (theme.ripple has one tone each)
const RIPPLE_CAP = 4096; // ring cells per level per frame
// Path pile: one glyph per level; colour follows the baked path light (dappled shade).
const PILE_GLYPHS = ["", ".", "o", "@"];
// Blueprint mode: sunlight level used for the "flat" look before the light step.
const FLAT_LIGHT = 0.65;
const COLOR_Q = 10; // colour quantisation step for baked caches
const NO_GLYPH = 0xffff;
const BLUEPRINT_HATCH: Partial<Record<number, string>> = {
  [Layer.Canopy]: "*", [Layer.Trunk]: "|", [Layer.Grass]: ",", [Layer.Water]: "~",
  [Layer.Stone]: "_", [Layer.Path]: ".",
};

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
export function canopyColor(light: number, density: number, theme: Theme = DAY): RGB {
  const [shadow, mid, lit] = theme.canopy;
  const t = clamp(light * 0.8 + density * 0.2, 0, 1);
  return t < 0.5 ? mix(shadow, mid, t * 2) : mix(mid, lit, (t - 0.5) * 2);
}

/** Decide glyph + colour for one cell. Returns null for an empty cell. */
export function shadeCell(
  map: SceneMap, lm: LightMap, i: number, c: number, r: number, theme: Theme = DAY,
): { ch: string; rgb: RGB } | null {
  const L = map.layer[i];
  const lt = lm.light[i];
  // Glyph density follows light on a dark ground, shade (ink) on paper.
  const gl = theme.ink ? 1 - lt : lt;
  const T = theme;
  const val = map.value[i];
  const z = map.depth[i];
  const rnd = hash3(c, r, 99);
  let ch: string;
  let rgb: RGB;

  switch (L) {
    case Layer.Sky: {
      // Daylight sky: a soft dither of light-blue strokes, brighter toward the horizon.
      if (rnd > T.sky.density * (0.45 + 0.25 * (1 - val))) return null;
      ch = pick(T.sky.glyphs, hash3(c, r, 5));
      rgb = mix(T.sky.zenith, T.sky.horizon, 1 - val);
      return { ch, rgb };
    }
    case Layer.Canopy: {
      // Petal clusters: sunlit, dense faces get heavy glyphs; shaded undersides go airy.
      ch = glyphFor(0.08 + val * 0.45 + gl * 0.45 + (rnd - 0.5) * 0.12);
      rgb = canopyColor(lt, val, T);
      break;
    }
    case Layer.Trunk: {
      ch = rnd < 0.7 ? "|" : rnd < 0.85 ? "(" : ")";
      rgb = T.trunk;
      break;
    }
    case Layer.Grass: {
      // A few fallen petals already sprinkled on the bank.
      if (rnd < 0.08) { ch = "."; rgb = T.grass.petal; break; }
      ch = pick([",", "'", ";", "\"", "`"], hash3(c, r, 7));
      rgb = mix(T.grass.lo, T.grass.hi, val);
      break;
    }
    case Layer.Water: {
      if (val < 0.35 && rnd < 0.5) return null; // dark gaps read as depth
      ch = val > 0.62 ? "≈" : rnd < 0.6 ? "~" : "-";
      const base = mix(T.water.deep, T.water.light, smoothstep(0.3, 0.8, val));
      const sky = mix(T.water.sky[0], T.water.sky[1], 1 - lm.reflSky[i]);
      let refl = mix(sky, canopyColor(lm.reflLight[i], 0.6, T), lm.reflCanopy[i]);
      refl = scale(mix(refl, T.trunk, lm.reflTrunk[i]), REFL_DIM);
      rgb = mix(base, refl, lerp(FRESNEL_NEAR, FRESNEL_FAR, smoothstep(1, 12, z)));
      break;
    }
    case Layer.Stone: {
      ch = rnd < 0.6 ? "_" : "=";
      rgb = T.stone;
      break;
    }
    case Layer.Path: {
      // Dappled shade: petals there are darker and sparser.
      const shade = 1 - lt;
      if (val < 0.08 + (1 - gl) * PATH_SHADOW_THIN) return null;
      ch = pick([".", ",", ":", "·", "o", "*"], (val * 0.7 + rnd * 0.3) * (0.5 + 0.5 * gl));
      rgb = mix(mix(T.path.dim, T.path.bright, val), T.path.shadow, shade * PATH_SHADOW_MIX);
      break;
    }
    default:
      return null;
  }

  // Aerial perspective: distant things fade toward the haze colour.
  const haze = smoothstep(3, 18, z) * T.hazeMax;
  return { ch, rgb: mix(rgb, T.haze, haze) };
}

/** ?view=light: grey = sunlight (canopy, path); water shows reflected canopy (pink) vs sky (blue). */
function lightDebugCell(map: SceneMap, lm: LightMap, i: number): { ch: string; rgb: RGB } {
  const L = map.layer[i];
  if (L === Layer.Canopy || L === Layer.Path) {
    const [lo, hi] = DEBUG_COLORS.lightGrey;
    const g = lo + (hi - lo) * lm.light[i];
    return { ch: "█", rgb: [g, g, g] };
  }
  if (L === Layer.Water) return { ch: "█", rgb: mix(DEBUG_COLORS.lightWater[0], DEBUG_COLORS.lightWater[1], lm.reflCanopy[i]) };
  return { ch: "█", rgb: DEBUG_COLORS.lightOther };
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
  /** Stage 6: pile glyphs, updated incrementally from the Pile change log. */
  private pileCache: HTMLCanvasElement = document.createElement("canvas");
  private pileRead = 0; // renderer-side read position in pile.log (never written back)
  private pileEpoch = -1;
  private rippleCells = new Int32Array(RIPPLE_LEVELS * RIPPLE_CAP * 2); // per level: c, r pairs
  private rippleN = new Int32Array(RIPPLE_LEVELS);
  private box = new Int32Array(4);
  // Blueprint reveal (stage 7): per-cell glyph / colour for each Look, and the reveal order.
  private revealCache: HTMLCanvasElement | null = null;
  private looks: { glyph: Uint16Array; color: Uint16Array }[] = [];
  private glyphTable: string[] = [];
  private colorTable: string[] = [];
  private revOrder = new Int32Array(0); // cell per reveal entry
  private revLook = new Uint8Array(0); // Look per reveal entry
  private revStart = new Int32Array(0); // entry offset per step (+ total at the end)
  private revDone = 0; // renderer-side cursor (entries already drawn)
  private revEpoch = -1;

  private theme: Theme = DAY;
  private bg = "";
  private petalColor: string[] = [];
  private rippleColor: string[] = [];
  private floatColor: string[] = [];
  /** Safe-area insets (CSS px) the caption keeps clear of: left, bottom. */
  private insets = [0, 0];
  /** Last baked scene, kept so blueprint mode can be switched on without a resize. */
  private baked: { map: SceneMap; lm: LightMap } | null = null;

  constructor(
    private canvas: HTMLCanvasElement, private grid: Grid, private view: View = "scene",
    theme: Theme = DAY, blueprint = false,
  ) {
    this.setTheme(theme);
    if (blueprint) this.enableBlueprint();
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas not supported");
    this.ctx = ctx;
  }

  /** Swap the palette. The caller re-bakes the scene; dynamic layers pick it up next frame. */
  setTheme(theme: Theme): void {
    this.theme = theme;
    this.bg = css(theme.bg);
    this.petalColor = theme.petals.flat().map(css);
    this.rippleColor = theme.ripple.map(css);
    this.floatColor = theme.float.map(css);
    this.pileEpoch = -1; // pile glyphs are redrawn in the new colours
  }

  /** Keep canvas captions clear of a notch / home indicator. */
  setInsets(left: number, bottom: number): void {
    this.insets[0] = left;
    this.insets[1] = bottom;
  }

  /** Blueprint mode needs its own cache and per-cell looks; build them on first use. */
  enableBlueprint(): void {
    if (this.revealCache || this.view !== "scene") return;
    this.revealCache = document.createElement("canvas");
    this.revealCache.width = this.canvas.width;
    this.revealCache.height = this.canvas.height;
    if (this.baked) this.bakeReveal(this.baked.map, this.baked.lm);
  }

  /** Match the backing store to the CSS size so glyphs stay crisp on HiDPI. */
  resize(widthPx: number, heightPx: number): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.pileEpoch = -1; // the pile cache is redrawn at the new size
    this.revEpoch = -1;
    const caches = [this.canvas, this.cache, this.canopyCache, this.pileCache];
    if (this.revealCache) caches.push(this.revealCache);
    for (const cv of caches) {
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
      if (this.view === "layers") return { ch: "█", rgb: DEBUG_COLORS.layers[bg.map.layer[i]] };
      if (this.view === "light") return lightDebugCell(bg.map, bg.lm, i);
      return shadeCell(bg.map, bg.lm, i, c, r, this.theme);
    });
    this.rasterize(this.canopyCache, false, map, (i, c, r) =>
      this.split && map.layer[i] === Layer.Canopy ? shadeCell(map, lm, i, c, r, this.theme) : null);
    this.baked = { map, lm };
    if (this.revealCache) this.bakeReveal(map, lm);
  }

  /** Blueprint mode: precompute every cell's glyph + colour in each Look and the order the
   *  steps recolour them (far → near), so the reveal only draws a few cells per frame. */
  private bakeReveal(map: SceneMap, lm: LightMap): void {
    const { cols, rows } = map;
    const n = cols * rows;
    // "Flat": evenly lit, no reflections yet (the river shows only its own colour and the sky).
    const flat: LightMap = {
      light: new Float32Array(n).fill(FLAT_LIGHT),
      reflCanopy: new Float32Array(n), reflTrunk: new Float32Array(n),
      reflLight: new Float32Array(n), reflSky: lm.reflSky,
    };
    const glyphIdx = new Map<string, number>(), colorIdx = new Map<string, number>();
    const glyphs: string[] = [], colors: string[] = [];
    const glyphOf = (ch: string): number => {
      let g = glyphIdx.get(ch);
      if (g === undefined) { g = glyphs.length; glyphs.push(ch); glyphIdx.set(ch, g); }
      return g;
    };
    const colorOf = (rgb: RGB): number => {
      const key = `rgb(${rgb.map((x) => Math.round(x / COLOR_Q) * COLOR_Q).join(",")})`;
      let k = colorIdx.get(key);
      if (k === undefined) { k = colors.length; colors.push(key); colorIdx.set(key, k); }
      return k;
    };
    const mk = () => ({ glyph: new Uint16Array(n).fill(NO_GLYPH), color: new Uint16Array(n) });
    const bp = mk(), fl = mk(), li = mk();
    const [gc, gr] = BLUEPRINT.gridCell;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c, L = map.layer[i];
      // Blueprint: outlines where the layer changes, sparse hatching inside, a faint grid.
      const dv = (r > 0 && map.layer[i - cols] !== L) || (r < rows - 1 && map.layer[i + cols] !== L);
      const dh = (c > 0 && map.layer[i - 1] !== L) || (c < cols - 1 && map.layer[i + 1] !== L);
      if (dv || dh) {
        bp.glyph[i] = glyphOf(dv && dh ? "+" : dv ? "-" : "|");
        bp.color[i] = colorOf(BLUEPRINT_COLORS.outline);
      } else if (L !== Layer.Sky && hash3(c, r, 41) < BLUEPRINT.fillChance) {
        bp.glyph[i] = glyphOf(BLUEPRINT_HATCH[L] ?? ".");
        bp.color[i] = colorOf(BLUEPRINT_COLORS.fill);
      } else if (c % gc === 0 && r % gr === 0) {
        bp.glyph[i] = glyphOf("+");
        bp.color[i] = colorOf(BLUEPRINT_COLORS.grid);
      }
      const f = shadeCell(map, flat, i, c, r, this.theme);
      if (f) { fl.glyph[i] = glyphOf(f.ch); fl.color[i] = colorOf(f.rgb); }
      const l = shadeCell(map, lm, i, c, r, this.theme);
      if (l) { li.glyph[i] = glyphOf(l.ch); li.color[i] = colorOf(l.rgb); }
    }
    this.looks = [];
    this.looks[Look.Blueprint] = bp;
    this.looks[Look.Flat] = fl;
    this.looks[Look.Lit] = li;
    this.glyphTable = glyphs;
    this.colorTable = colors;

    // Reveal order: per step, its layers' cells from far to near.
    const order: number[] = [], looks: number[] = [];
    this.revStart = new Int32Array(BLUEPRINT_STEPS.length + 1);
    const d = (i: number) => (Number.isFinite(map.depth[i]) ? map.depth[i] : 1e9);
    BLUEPRINT_STEPS.forEach((st, s) => {
      this.revStart[s] = order.length;
      const cells: number[] = [];
      for (let i = 0; i < n; i++) if (st.layers.includes(map.layer[i])) cells.push(i);
      cells.sort((a, b) => d(b) - d(a) || a - b);
      for (const i of cells) { order.push(i); looks.push(st.look); }
    });
    this.revStart[BLUEPRINT_STEPS.length] = order.length;
    this.revOrder = Int32Array.from(order);
    this.revLook = Uint8Array.from(looks);
    this.revEpoch = -1;
  }

  /** Blueprint mode before the wind step: the whole static scene from the reveal cache,
   *  brought up to `state` by drawing only the cells revealed since the last frame.
   *  `epoch` changes on a replay. Reads the state, never writes it. */
  drawReveal(state: BlueprintState, epoch: number): void {
    const cv = this.revealCache;
    if (!cv) return;
    const cx = cv.getContext("2d")!;
    const { cellW, cellH, cols } = this.grid;
    if (this.revEpoch !== epoch) {
      cx.setTransform(1, 0, 0, 1, 0, 0);
      cx.fillStyle = css(BLUEPRINT_COLORS.bg);
      cx.fillRect(0, 0, cv.width, cv.height);
      this.prepare(cx);
      const bp = this.looks[Look.Blueprint];
      for (let k = 0; k < this.colorTable.length; k++) {
        cx.fillStyle = this.colorTable[k];
        for (let i = 0; i < bp.glyph.length; i++) {
          if (bp.glyph[i] === NO_GLYPH || bp.color[i] !== k) continue;
          const [px, py] = this.grid.toPx(i % cols, Math.floor(i / cols));
          cx.fillText(this.glyphTable[bp.glyph[i]], px, py);
        }
      }
      this.revEpoch = epoch;
      this.revDone = 0;
    }
    const steps = BLUEPRINT_STEPS.length;
    let target = this.revStart[steps];
    if (state.step < 0) target = 0;
    else if (state.step < steps) {
      const a = this.revStart[state.step], b = this.revStart[state.step + 1];
      target = a + Math.floor(state.progress * (b - a));
    }
    if (target > this.revDone) {
      this.prepare(cx);
      for (; this.revDone < target; this.revDone++) {
        const i = this.revOrder[this.revDone];
        const look = this.looks[this.revLook[this.revDone]];
        const [px, py] = this.grid.toPx(i % cols, Math.floor(i / cols));
        cx.fillStyle = this.bg;
        cx.fillRect(px, py, cellW, cellH);
        if (look.glyph[i] === NO_GLYPH) continue;
        cx.fillStyle = this.colorTable[look.color[i]];
        cx.fillText(this.glyphTable[look.glyph[i]], px, py);
      }
    }
    const { ctx, dpr } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(cv, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Blueprint caption, bottom left: step number, name and a sweep bar. */
  drawBlueprintLabel(state: BlueprintState): void {
    const steps = BLUEPRINT_STEPS;
    if (state.step >= steps.length) return;
    const { ctx } = this;
    const st = steps[state.step];
    const text = state.step < 0
      ? "BLUEPRINT"
      : `${String(state.step + 1).padStart(2, "0")}/${steps.length}  ${st.zh}  ${st.en}`;
    const x = 16 + this.insets[0], y = this.canvas.clientHeight - 44 - this.insets[1];
    ctx.font = `bold ${Math.round(this.grid.spec.fontSize * 1.6)}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
    const w = Math.max(ctx.measureText(text).width, 160) + 24;
    ctx.fillStyle = LABEL_BG;
    ctx.fillRect(x - 8, y - 8, w, 38);
    ctx.fillStyle = LABEL_FG;
    ctx.fillText(text, x, y);
    ctx.fillRect(x, y + 24, (w - 24) * (state.step < 0 ? 0 : state.progress), 2);
    ctx.font = this.font;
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
      cx.fillStyle = this.bg;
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
    cx.fillStyle = this.bg;
    cx.fillRect(px, py, cellW, cellH);
    const rgb = mix(this.theme.pile.shade, this.theme.pile.lit, lm.light[cell]);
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
      ripples.bounds(k, map.cols, map.rows, box, map.frame);
      for (let r = box[1]; r <= box[3]; r++) for (let c = box[0]; c <= box[2]; c++) {
        const i = r * map.cols + c;
        if (map.layer[i] !== Layer.Water) continue;
        const z = map.depth[i];
        const x = (colToU(c + 0.5, map.cols, map.frame) - SCENE.vp.u) * z;
        const s = ripples.ringAt(k, x, z, map.cols / map.frame.uw, map.rows / map.frame.vh);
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
      ctx.fillStyle = this.bg;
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
        ctx.fillStyle = pass === 0 ? this.bg : this.floatColor[L];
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
    ctx.fillStyle = this.bg;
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

  drawDebug(lines: readonly string[]): void {
    const { ctx } = this;
    ctx.fillStyle = OVERLAY_BG;
    ctx.fillRect(8, 8, 260, 12 + lines.length * 14);
    ctx.fillStyle = OVERLAY_FG;
    for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], 16, 14 + i * 14);
  }
}
