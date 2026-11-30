import { SakuraEngine } from "./engine";
import type { View } from "./renderer";
import { BLUEPRINT_ROUTE, nextTheme, parseRoute, routeChange, themePath, type Route } from "./routes";
import { THEMES, css, type ThemeName } from "./theme";
import { STRINGS, pickLang } from "./i18n";

const base = import.meta.env.BASE_URL;
const params = new URLSearchParams(location.search);
const canvas = document.getElementById("stage") as HTMLCanvasElement;
const nav = document.querySelector("nav")!;
const safe = document.getElementById("safe")!;
const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');

const VIEWS: readonly View[] = ["scene", "layers", "light"];
const view = VIEWS.find((v) => v === params.get("view")) ?? "scene";
const route = parseRoute(location.pathname, location.search, base);
/** What the canvas is showing. The address bar and the nav mark are always written from it. */
let current: Route = route;

// prefers-reduced-motion, followed live; ?motion=reduce|full overrides it (for testing).
const motionParam = params.get("motion");
const reduceQuery = matchMedia("(prefers-reduced-motion: reduce)");
const reducedMotion = () => (motionParam === "reduce" ? true : motionParam === "full" ? false : reduceQuery.matches);

const engine = new SakuraEngine(canvas, {
  view,
  theme: THEMES[route.theme],
  seed: Number(params.get("seed")) || 1,
  debug: params.has("debug"),
  blueprint: route.blueprint,
  reducedMotion: reducedMotion(),
});
reduceQuery.addEventListener("change", () => engine.setReducedMotion(reducedMotion()));

/** Nav text in the browser's language (?lang= overrides). */
function localizeChrome(): void {
  const t = STRINGS[pickLang(location.search, navigator.languages ?? [navigator.language])];
  document.documentElement.lang = t.htmlLang;
  nav.setAttribute("aria-label", t.navLabel);
  canvas.setAttribute("aria-label", t.sceneLabel);
  for (const a of nav.querySelectorAll<HTMLAnchorElement>("a")) {
    a.textContent = a.hasAttribute("data-blueprint") ? t.blueprint : t.themes[a.dataset.theme as ThemeName];
  }
  nav.querySelector(".keys")!.textContent = t.keysHint;
  nav.querySelector(".touch")!.textContent = t.touchHint;
  nav.dataset.ready = ""; // reveal it now that it speaks the right language (see index.html)
}

/** Page colours and the nav's current-page mark follow the theme. */
function paintChrome({ theme, blueprint }: Route): void {
  const t = THEMES[theme];
  document.body.style.background = css(t.bg);
  themeColor?.setAttribute("content", css(t.bg)); // mobile browser bars match the scene
  document.documentElement.style.setProperty("--ui", css(t.ui));
  document.documentElement.style.setProperty("--bg", css(t.bg));
  for (const a of nav.querySelectorAll<HTMLAnchorElement>("a")) {
    const here = blueprint ? a.hasAttribute("data-blueprint") : a.dataset.theme === theme;
    if (here) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

/** Address for a route, keeping unrelated query flags (?debug, ?seed, ?view). */
function urlFor(r: Route): string {
  const q = new URLSearchParams(location.search);
  q.delete("theme");
  q.delete("blueprint");
  let path = themePath(r.theme, base);
  if (r.blueprint) {
    path = `${base}${BLUEPRINT_ROUTE}`;
    if (r.theme !== "day") q.set("theme", r.theme);
  }
  const qs = q.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * Show a route: bring the engine in line (theme and blueprint on/off), mark the nav and,
 * unless the browser already moved (popstate), write the address. `replay` restarts a
 * reveal that is already playing (B key, the Blueprint link).
 */
function show(to: Route, opts: { replay?: boolean; history?: "push" | "replace" | "none" } = {}): void {
  const change = routeChange(current, to, opts.replay);
  if (change.theme) engine.setTheme(THEMES[change.theme]);
  if (change.blueprint === "play") engine.playBlueprint();
  else if (change.blueprint === "stop") engine.stopBlueprint();
  current = to;
  paintChrome(current);
  const url = urlFor(current);
  if (opts.history === "push") history.pushState(null, "", url);
  else if (opts.history === "replace") history.replaceState(null, "", url);
}

// Nav links switch in place (no reload); they still work as plain links without JS.
for (const a of nav.querySelectorAll<HTMLAnchorElement>("a")) {
  a.href = a.hasAttribute("data-blueprint") ? `${base}${BLUEPRINT_ROUTE}` : themePath(a.dataset.theme as ThemeName, base);
  a.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // new tab etc.
    e.preventDefault();
    if (a.hasAttribute("data-blueprint")) show({ theme: current.theme, blueprint: true }, { replay: true, history: "push" });
    else show({ theme: a.dataset.theme as ThemeName, blueprint: false }, { history: "push" });
  });
}

window.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  if (e.code === "KeyT") show({ theme: nextTheme(current.theme), blueprint: false }, { history: "replace" });
  else if (e.code === "KeyB") show({ theme: current.theme, blueprint: true }, { replay: true, history: "replace" });
});

// Back / forward: the browser has already changed the address; follow it.
window.addEventListener("popstate", () => show(parseRoute(location.pathname, location.search, base)));

/** Hand the notch / home-bar insets (probed through CSS env()) to the canvas caption. */
function syncInsets(): void {
  const cs = getComputedStyle(safe);
  engine.renderer.setInsets(parseFloat(cs.paddingLeft) || 0, parseFloat(cs.paddingBottom) || 0);
}
window.addEventListener("resize", syncInsets);

syncInsets();
localizeChrome();
paintChrome(current);
engine.start();
