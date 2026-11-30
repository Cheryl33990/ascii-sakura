import { SakuraEngine } from "./engine";

const params = new URLSearchParams(location.search);
const canvas = document.getElementById("stage") as HTMLCanvasElement;

const engine = new SakuraEngine(canvas, {
  theme: params.get("theme") === "day" ? "day" : "night",
  debug: params.has("debug"),
});
engine.start();
