import { SakuraEngine } from "./engine";
import type { View } from "./renderer";
import { THEMES, css, type ThemeName } from "./theme";

const params = new URLSearchParams(location.search);
const canvas = document.getElementById("stage") as HTMLCanvasElement;

const VIEWS: readonly View[] = ["scene", "layers", "light"];
const view = VIEWS.find((v) => v === params.get("view")) ?? "scene";
const themeName = (Object.keys(THEMES) as ThemeName[]).find((t) => t === params.get("theme")) ?? "day";
const theme = THEMES[themeName];
document.body.style.background = css(theme.bg);

const engine = new SakuraEngine(canvas, {
  view,
  theme,
  seed: Number(params.get("seed")) || 1,
  debug: params.has("debug"),
  blueprint: params.has("blueprint"),
});
engine.start();
