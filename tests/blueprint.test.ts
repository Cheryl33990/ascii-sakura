import { describe, expect, it } from "vitest";
import {
  BLUEPRINT, BLUEPRINT_LENGTH, BLUEPRINT_STEPS, STEP_GROUND, STEP_WIND, blueprintStage, type BlueprintState,
} from "../src/blueprint";
import { Layer } from "../src/scene";

const st = (): BlueprintState => ({ step: 0, progress: 0 });

describe("blueprintStage", () => {
  it("holds the line drawing during the intro", () => {
    expect(blueprintStage(0, st())).toEqual({ step: -1, progress: 0 });
    expect(blueprintStage(BLUEPRINT.intro - 0.01, st()).step).toBe(-1);
  });

  it("walks through every step in order with progress in 0..1, then stays done", () => {
    const out = st();
    let prev = -1, prevP = 0;
    const seen = new Set<number>();
    for (let t = 0; t < BLUEPRINT_LENGTH + 3; t += 1 / 60) {
      blueprintStage(t, out);
      expect(out.step).toBeGreaterThanOrEqual(prev);
      if (out.step === prev) expect(out.progress).toBeGreaterThanOrEqual(prevP);
      expect(out.progress).toBeGreaterThanOrEqual(0);
      expect(out.progress).toBeLessThanOrEqual(1);
      seen.add(out.step);
      prev = out.step;
      prevP = out.progress;
    }
    for (let k = 0; k < BLUEPRINT_STEPS.length; k++) expect(seen.has(k)).toBe(true);
    expect(out).toEqual({ step: BLUEPRINT_STEPS.length, progress: 1 });
  });

  it("finishes each sweep before the step ends", () => {
    const t = BLUEPRINT.intro + 2 * BLUEPRINT.step + BLUEPRINT.sweep + 0.01;
    expect(blueprintStage(t, st())).toEqual({ step: 2, progress: 1 });
  });
});

describe("BLUEPRINT_STEPS", () => {
  it("colours in every scene layer before the dynamic steps", () => {
    const covered = new Set(BLUEPRINT_STEPS.slice(0, STEP_WIND).flatMap((s) => s.layers));
    for (const L of [Layer.Sky, Layer.Canopy, Layer.Trunk, Layer.Grass, Layer.Water, Layer.Stone, Layer.Path]) {
      expect(covered.has(L)).toBe(true);
    }
  });

  it("starts wind before landing effects, both after the static layers", () => {
    expect(STEP_GROUND).toBeGreaterThan(STEP_WIND);
    expect(BLUEPRINT_STEPS[STEP_WIND].layers.length).toBe(0);
    expect(BLUEPRINT_STEPS[STEP_GROUND].layers.length).toBe(0);
  });
});
