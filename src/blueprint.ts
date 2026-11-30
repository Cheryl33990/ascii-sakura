/**
 * Blueprint mode (stage 7, `?blueprint`): the scene starts as a line drawing and is
 * coloured in one layer at a time, each layer swept far → near.
 *
 * Pure timeline: `blueprintStage(t)` maps elapsed simulation time to the current step and
 * its sweep progress. The engine advances the clock inside update(); the renderer only
 * reads the result, so rendering never drives the reveal.
 */
import { Layer } from "./scene";
import type { RGB } from "./theme";

export enum Look { Blueprint = 0, Flat = 1, Lit = 2 }

export interface BlueprintStep {
  zh: string;
  en: string;
  /** Static scene cells this step recolours (empty for the dynamic steps). */
  layers: readonly Layer[];
  /** What those cells become. */
  look: Look;
}

export const BLUEPRINT_STEPS: readonly BlueprintStep[] = [
  { zh: "天空", en: "sky", layers: [Layer.Sky], look: Look.Flat },
  { zh: "水面", en: "water", layers: [Layer.Water], look: Look.Flat },
  { zh: "石岸", en: "stone", layers: [Layer.Stone], look: Look.Flat },
  { zh: "草地", en: "grass", layers: [Layer.Grass], look: Look.Flat },
  { zh: "小路", en: "path", layers: [Layer.Path], look: Look.Flat },
  { zh: "樹幹", en: "trunks", layers: [Layer.Trunk], look: Look.Flat },
  { zh: "樹冠", en: "canopy", layers: [Layer.Canopy], look: Look.Flat },
  { zh: "光影", en: "light", layers: [Layer.Canopy, Layer.Path], look: Look.Lit },
  { zh: "倒影", en: "reflection", layers: [Layer.Water], look: Look.Lit },
  { zh: "風與花瓣", en: "wind & petals", layers: [], look: Look.Lit },
  { zh: "花筏・漣漪・堆積", en: "rafts, ripples, pile", layers: [], look: Look.Lit },
];

/** Index of the first dynamic step: from here on wind, sway and petals run. */
export const STEP_WIND = 9;
/** From here on petals land: rafts, ripples, pile. */
export const STEP_GROUND = 10;

export const BLUEPRINT = {
  intro: 1.5, // s of pure line drawing before the first step
  step: 2.0, // s per step
  sweep: 1.2, // s of each step spent sweeping far → near (the rest holds)
  bg: [14, 34, 66] as RGB,
  grid: [34, 70, 112] as RGB, // faint construction grid
  gridCell: [8, 4] as const, // grid mark every n cols / rows
  outline: [150, 220, 245] as RGB,
  fill: [70, 130, 175] as RGB, // sparse interior hatching
  fillChance: 0.18,
  label: [180, 230, 250] as RGB,
};

export interface BlueprintState {
  /** −1 during the intro; BLUEPRINT_STEPS.length once everything is revealed. */
  step: number;
  /** 0..1 sweep progress within the step. */
  progress: number;
}

/** Where the reveal is at elapsed time t (seconds). Writes into `out` (no allocation). */
export function blueprintStage(t: number, out: BlueprintState): BlueprintState {
  const n = BLUEPRINT_STEPS.length;
  const s = t - BLUEPRINT.intro;
  if (s < 0) { out.step = -1; out.progress = 0; return out; }
  const k = Math.floor(s / BLUEPRINT.step);
  if (k >= n) { out.step = n; out.progress = 1; return out; }
  out.step = k;
  out.progress = Math.min(1, (s - k * BLUEPRINT.step) / BLUEPRINT.sweep);
  return out;
}

/** Total length of the reveal in seconds. */
export const BLUEPRINT_LENGTH = BLUEPRINT.intro + BLUEPRINT_STEPS.length * BLUEPRINT.step;
