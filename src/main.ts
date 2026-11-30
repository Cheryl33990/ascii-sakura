import { SakuraEngine } from "./engine";

const params = new URLSearchParams(location.search);
const canvas = document.getElementById("stage") as HTMLCanvasElement;

const engine = new SakuraEngine(canvas, {
  view: params.get("view") === "layers" ? "layers" : "scene",
  seed: Number(params.get("seed")) || 1,
  debug: params.has("debug"),
});
engine.start();
