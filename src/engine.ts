/**
 * Owns the main loop: fixed-timestep simulation, variable-rate rendering.
 * Simulation code must only read `dt` from here so behaviour is frame-rate independent.
 */
import { Grid, type GridSpec, DEFAULT_GRID } from "./grid";
import { Renderer, type View } from "./renderer";
import { buildLighting, type LightMap } from "./light";
import { PETALS, Petals, type Ground } from "./petals";
import { Pile } from "./pile";
import { LAYER_NAMES, buildScene, computeFrame, layerCounts, type SceneMap } from "./scene";
import { Ripples } from "./water";
import { WindField } from "./wind";
import { DAY, lightFor, type Theme } from "./theme";
import { BLUEPRINT_LENGTH, BLUEPRINT_STEPS, STEP_GROUND, STEP_WIND, blueprintStage, type BlueprintState } from "./blueprint";
import type { LightConfig } from "./light";

export interface EngineOptions {
  grid?: Partial<GridSpec>;
  view?: View;
  seed?: number;
  debug?: boolean;
  theme?: Theme;
  /** Stage 7: start as a line drawing and colour the scene in layer by layer. */
  blueprint?: boolean;
  /** prefers-reduced-motion: no gusts or canopy sway, fewer petals. Drags still blow. */
  reducedMotion?: boolean;
}

const STEP = 1 / 60; // simulation step in seconds
const MAX_FRAME = 0.25; // clamp long frames (tab switch) to avoid a spiral of death
const DEBUG_LIVE = 11; // debug overlay lines that change every frame (see render)
const DRAG_QUEUE = 128; // pointer samples buffered between simulation steps
const DRAG_MAX_DT = 0.1; // s; longer pauses between pointer samples don't count as a fling
const RESIZE_SETTLE = 150; // ms; a phone rotation fires a burst of resizes — re-bake once it settles

export class SakuraEngine {
  readonly grid: Grid;
  readonly renderer: Renderer;
  scene!: SceneMap;
  lighting!: LightMap;
  readonly petals: Petals;
  readonly wind: WindField;
  /** Stage 6: where landed petals go — ripples on the river, piles on the path. */
  readonly ground: Ground;
  /** Pointer drag samples [col, row, vcol, vrow, dt] queued by input handlers and
   *  applied inside update(), so the simulation stays in the fixed step. */
  private dragQ = new Float32Array(DRAG_QUEUE * 5);
  private dragN = 0;
  private dragging = false;
  private lastPtr = new Float32Array(3); // col, row, time (s)
  private ptrCell = new Float32Array(2);
  private readonly seed: number;
  private time = 0;
  private acc = 0;
  private last = 0;
  private raf = 0;
  private fps = 0;
  private fpsFrames = 0;
  private fpsTimer = 0;
  private costSum = 0; // ms of update + render work over the current fps window
  private frameMs = 0; // average work per frame: the headroom left under 16.7 ms
  private bakeMs = 0;
  /** Debug overlay text, allocated once: DEBUG_LIVE lines rewritten each frame, then the
   *  layer counts, which only change on resize (so they are filled in there). */
  private readonly debugLines: string[] = new Array<string>(DEBUG_LIVE + LAYER_NAMES.length).fill("");
  private readonly debug: boolean;
  private lightCfg: LightConfig;
  private behind!: SceneMap; // the scene without canopy, the backdrop the sway uncovers
  // Blueprint reveal clock (simulation time) and its derived state; Space replays.
  private blueprint: boolean;
  private bpTime = 0;
  private bpEpoch = 0;
  private bpReplay = false;
  private readonly bp: BlueprintState = { step: -1, progress: 0 };
  private readonly onKey = (e: KeyboardEvent) => {
    if (this.blueprint && e.code === "Space") { this.bpReplay = true; e.preventDefault(); }
  };
  private resizeTimer = 0;
  private readonly onResize = () => {
    clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => this.resize(), RESIZE_SETTLE);
  };
  private readonly isScene: boolean;
  private readonly onDown = (e: PointerEvent) => {
    this.dragging = true;
    this.canvas.setPointerCapture?.(e.pointerId);
    this.grid.toCellExact(e.offsetX, e.offsetY, this.ptrCell);
    this.lastPtr[0] = this.ptrCell[0];
    this.lastPtr[1] = this.ptrCell[1];
    this.lastPtr[2] = e.timeStamp / 1000;
  };
  private readonly onMove = (e: PointerEvent) => {
    if (!this.dragging) return;
    this.grid.toCellExact(e.offsetX, e.offsetY, this.ptrCell);
    const t = e.timeStamp / 1000;
    const dt = t - this.lastPtr[2];
    if (dt > 1e-3 && this.dragN < DRAG_QUEUE) {
      const k = this.dragN++ * 5;
      const dtc = Math.min(dt, DRAG_MAX_DT);
      this.dragQ[k] = this.ptrCell[0];
      this.dragQ[k + 1] = this.ptrCell[1];
      this.dragQ[k + 2] = (this.ptrCell[0] - this.lastPtr[0]) / dt;
      this.dragQ[k + 3] = (this.ptrCell[1] - this.lastPtr[1]) / dt;
      this.dragQ[k + 4] = dtc;
    }
    this.lastPtr[0] = this.ptrCell[0];
    this.lastPtr[1] = this.ptrCell[1];
    this.lastPtr[2] = t;
  };
  private readonly onUp = () => { this.dragging = false; };

  constructor(private canvas: HTMLCanvasElement, opts: EngineOptions = {}) {
    this.grid = new Grid({ ...DEFAULT_GRID, ...opts.grid });
    const theme = opts.theme ?? DAY;
    this.lightCfg = lightFor(theme);
    const view = opts.view ?? "scene";
    this.blueprint = (opts.blueprint ?? false) && view === "scene";
    this.isScene = view === "scene";
    this.renderer = new Renderer(canvas, this.grid, view, theme, this.blueprint);
    this.seed = opts.seed ?? 1;
    this.debug = opts.debug ?? false;
    this.petals = new Petals(this.seed);
    this.wind = new WindField(this.seed);
    this.ground = { ripples: new Ripples(), pile: new Pile(this.seed) };
    this.setReducedMotion(opts.reducedMotion ?? false);
    this.resize();
    window.addEventListener("resize", this.onResize);
    window.addEventListener("keydown", this.onKey);
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", this.onDown);
    canvas.addEventListener("pointermove", this.onMove);
    canvas.addEventListener("pointerup", this.onUp);
    canvas.addEventListener("pointercancel", this.onUp);
  }

  start(): void {
    this.last = performance.now();
    const frame = (now: number) => {
      const t0 = performance.now();
      const elapsed = Math.min((now - this.last) / 1000, MAX_FRAME);
      this.last = now;
      this.acc += elapsed;
      while (this.acc >= STEP) {
        this.update(STEP);
        this.acc -= STEP;
      }
      // A 0×0 viewport (hidden iframe, collapsed pane) has nothing to draw, and drawImage of a
      // 0-sized cache throws, which would end this loop for good. Skip until a resize gives area.
      if (this.canvas.width > 0 && this.canvas.height > 0) this.render();
      this.costSum += performance.now() - t0;
      this.trackFps(elapsed);
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.onResize);
    clearTimeout(this.resizeTimer);
    window.removeEventListener("keydown", this.onKey);
    this.canvas.removeEventListener("pointerdown", this.onDown);
    this.canvas.removeEventListener("pointermove", this.onMove);
    this.canvas.removeEventListener("pointerup", this.onUp);
    this.canvas.removeEventListener("pointercancel", this.onUp);
  }

  private resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.grid.resize(w, h);
    this.renderer.resize(w, h);
    // Portrait / ultra-wide screens see a proportionate window of the design, not a squeezed one.
    const frame = computeFrame(w, h);
    this.scene = buildScene(this.grid.cols, this.grid.rows, this.seed, { frame });
    this.behind = buildScene(this.grid.cols, this.grid.rows, this.seed, { canopy: false, frame });
    if (this.debug) {
      const counts = layerCounts(this.scene);
      LAYER_NAMES.forEach((name, k) => (this.debugLines[DEBUG_LIVE + k] = `${name.padEnd(6)} ${counts[name]}`));
    }
    this.bake();
    this.petals.reset(this.scene, this.lighting.light);
    this.wind.reset(this.grid.cols, this.grid.rows);
    this.ground.ripples.clear();
    this.ground.pile.reset(this.scene);
    this.dragN = 0;
    this.bpTime = 0;
    this.bpEpoch++;
    blueprintStage(0, this.bp);
  }

  /** Light and rasterise the current scene in the current theme (scene maps are theme-free). */
  private bake(): void {
    const t0 = performance.now();
    this.lighting = buildLighting(this.scene, this.seed, this.lightCfg);
    const behind = { map: this.behind, lm: buildLighting(this.behind, this.seed, this.lightCfg) };
    this.renderer.bakeScene(this.scene, this.lighting, behind);
    this.bakeMs = performance.now() - t0;
  }

  /** Switch theme in place: re-light and re-bake; petals, wind and piles carry on. */
  setTheme(theme: Theme): void {
    this.lightCfg = lightFor(theme);
    this.renderer.setTheme(theme);
    this.bake();
  }

  /** Follow prefers-reduced-motion; takes effect at the next simulation step. */
  setReducedMotion(on: boolean): void {
    this.wind.reducedMotion = on;
    this.petals.reducedMotion = on;
  }

  /** Start (or restart) the blueprint reveal. Applied at the next simulation step. */
  playBlueprint(): void {
    if (!this.isScene) return;
    this.renderer.enableBlueprint();
    this.blueprint = true;
    this.bpReplay = true;
  }

  /** Leave the blueprint reveal: the next frame draws the full scene again. Petals, wind and
   *  piles carry on from wherever the reveal had brought them. */
  stopBlueprint(): void {
    this.blueprint = false;
    this.bpReplay = false;
  }

  private update(dt: number): void {
    this.time += dt;
    let wind = true, ground = true;
    if (this.blueprint) {
      if (this.bpReplay) {
        this.bpReplay = false;
        this.bpTime = 0;
        this.bpEpoch++;
        this.petals.reset(this.scene, this.lighting.light);
        this.wind.reset(this.grid.cols, this.grid.rows);
        this.ground.ripples.clear();
        this.ground.pile.reset(this.scene);
      }
      this.bpTime = Math.min(this.bpTime + dt, BLUEPRINT_LENGTH + 1);
      blueprintStage(this.bpTime, this.bp);
      // Air and petals stay still until their step; landing effects until theirs.
      wind = this.bp.step >= STEP_WIND;
      ground = this.bp.step >= STEP_GROUND;
      if (!wind) { this.dragN = 0; return; }
    }
    // Apply queued drags: blow air there and shake petals loose from the crown.
    for (let k = 0; k < this.dragN; k++) {
      const q = k * 5;
      const Q = this.dragQ, c = Q[q], r = Q[q + 1], vc = Q[q + 2], vr = Q[q + 3];
      this.wind.inject(c, r, vc, vr);
      this.petals.shedAround(c, r, Math.hypot(vc, vr), Q[q + 4]);
    }
    this.dragN = 0;
    this.wind.update(dt);
    if (ground) {
      this.ground.ripples.update(dt);
      this.ground.pile.update(dt);
    }
    this.petals.update(dt, this.wind, ground ? this.ground : undefined);
  }

  private render(): void {
    // Back to front: backdrop, things on the ground/water, the swaying canopy, petals in the air.
    const bp = this.blueprint ? this.bp.step : BLUEPRINT_STEPS.length;
    if (bp < STEP_WIND) {
      this.renderer.drawReveal(this.bp, this.bpEpoch);
    } else {
      this.renderer.drawBackdrop();
      if (bp >= STEP_GROUND) {
        this.renderer.drawGround(this.petals, this.ground.ripples, this.ground.pile, this.scene, this.lighting);
      }
      this.renderer.drawCanopy(this.wind.sway);
      this.renderer.drawPetals(this.petals, this.scene);
    }
    if (this.blueprint) this.renderer.drawBlueprintLabel(this.bp);
    if (this.debug) {
      // Rewrite the live lines in place: no per-frame arrays (layer counts come from resize).
      const L = this.debugLines;
      L[0] = `fps    ${this.fps.toFixed(0)}`;
      L[1] = `frame  ${this.frameMs.toFixed(1)} ms`;
      L[2] = `grid   ${this.grid.cols} x ${this.grid.rows}`;
      L[3] = `bake   ${this.bakeMs.toFixed(0)} ms`;
      L[4] = `petals ${this.petals.count}/${PETALS.max}`;
      L[5] = `float  ${this.petals.floatCount}`;
      L[6] = `ripple ${this.ground.ripples.count}`;
      L[7] = `piled  ${this.ground.pile.piled}`;
      L[8] = `wind   ${this.wind.uAt(this.grid.cols * 0.5, this.grid.rows * 0.3).toFixed(1)} c/s`;
      L[9] = `gust   ${this.wind.strength().toFixed(2)}`;
      L[10] = `motion ${this.wind.reducedMotion ? "reduced" : "full"}`;
      this.renderer.drawDebug(L);
    }
  }

  private trackFps(elapsed: number): void {
    this.fpsFrames++;
    this.fpsTimer += elapsed;
    if (this.fpsTimer >= 0.5) {
      this.fps = this.fpsFrames / this.fpsTimer;
      this.frameMs = this.costSum / this.fpsFrames;
      this.costSum = 0;
      this.fpsFrames = 0;
      this.fpsTimer = 0;
    }
  }
}
