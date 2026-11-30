/**
 * Owns the main loop: fixed-timestep simulation, variable-rate rendering.
 * Simulation code must only read `dt` from here so behaviour is frame-rate independent.
 */
import { Grid, type GridSpec, DEFAULT_GRID } from "./grid";
import { Renderer, type View } from "./renderer";
import { buildLighting, type LightMap } from "./light";
import { PETALS, Petals } from "./petals";
import { buildScene, layerCounts, type SceneMap } from "./scene";

export interface EngineOptions {
  grid?: Partial<GridSpec>;
  view?: View;
  seed?: number;
  debug?: boolean;
}

const STEP = 1 / 60; // simulation step in seconds
const MAX_FRAME = 0.25; // clamp long frames (tab switch) to avoid a spiral of death

export class SakuraEngine {
  readonly grid: Grid;
  readonly renderer: Renderer;
  scene!: SceneMap;
  lighting!: LightMap;
  readonly petals: Petals;
  private readonly seed: number;
  private time = 0;
  private acc = 0;
  private last = 0;
  private raf = 0;
  private fps = 0;
  private fpsFrames = 0;
  private fpsTimer = 0;
  private bakeMs = 0;
  private readonly debug: boolean;
  private readonly onResize = () => this.resize();

  constructor(private canvas: HTMLCanvasElement, opts: EngineOptions = {}) {
    this.grid = new Grid({ ...DEFAULT_GRID, ...opts.grid });
    this.renderer = new Renderer(canvas, this.grid, opts.view ?? "scene");
    this.seed = opts.seed ?? 1;
    this.debug = opts.debug ?? false;
    this.petals = new Petals(this.seed);
    this.resize();
    window.addEventListener("resize", this.onResize);
  }

  start(): void {
    this.last = performance.now();
    const frame = (now: number) => {
      const elapsed = Math.min((now - this.last) / 1000, MAX_FRAME);
      this.last = now;
      this.acc += elapsed;
      while (this.acc >= STEP) {
        this.update(STEP);
        this.acc -= STEP;
      }
      this.trackFps(elapsed);
      this.render();
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.onResize);
  }

  private resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.grid.resize(w, h);
    this.renderer.resize(w, h);
    const t0 = performance.now();
    this.scene = buildScene(this.grid.cols, this.grid.rows, this.seed);
    this.lighting = buildLighting(this.scene, this.seed);
    this.renderer.bakeScene(this.scene, this.lighting);
    this.bakeMs = performance.now() - t0;
    this.petals.reset(this.scene, this.lighting.light);
  }

  private update(dt: number): void {
    this.time += dt;
    this.petals.update(dt);
    // Stage 5+: wind.update(dt) goes here.
  }

  private render(): void {
    this.renderer.draw();
    this.renderer.drawPetals(this.petals, this.scene);
    if (this.debug) {
      const counts = layerCounts(this.scene);
      this.renderer.drawDebug([
        `fps    ${this.fps.toFixed(0)}`,
        `grid   ${this.grid.cols} x ${this.grid.rows}`,
        `bake   ${this.bakeMs.toFixed(0)} ms`,
        `petals ${this.petals.count}/${PETALS.max}`,
        ...Object.entries(counts).map(([k, n]) => `${k.padEnd(6)} ${n}`),
      ]);
    }
  }

  private trackFps(elapsed: number): void {
    this.fpsFrames++;
    this.fpsTimer += elapsed;
    if (this.fpsTimer >= 0.5) {
      this.fps = this.fpsFrames / this.fpsTimer;
      this.fpsFrames = 0;
      this.fpsTimer = 0;
    }
  }
}
