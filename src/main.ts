import { SakuraEngine } from "./engine";
import type { View } from "./renderer";

const params = new URLSearchParams(location.search);
const canvas = document.getElementById("stage") as HTMLCanvasElement;

const VIEWS: readonly View[] = ["scene", "layers", "light"];
const view = VIEWS.find((v) => v === params.get("view")) ?? "scene";

const engine = new SakuraEngine(canvas, {
  view,
  seed: Number(params.get("seed")) || 1,
  debug: params.has("debug"),
});
engine.start();
