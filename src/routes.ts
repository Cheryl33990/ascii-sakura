/**
 * Page routes (after stage 7): each theme has its own address, like ascii-sharks' /light
 * and /dark, and the T key switches in place, rewriting the address to match.
 *
 *   /           day
 *   /night      yozakura
 *   /paper      ink on paper
 *   /blueprint  the layer-by-layer reveal (theme from ?theme=, default day)
 *
 * `?theme=` still works on any route and wins over the path. Pure: no DOM.
 */
import { THEMES, type ThemeName } from "./theme";

export const THEME_ORDER: readonly ThemeName[] = ["day", "night", "paper"];
export const BLUEPRINT_ROUTE = "blueprint";

export interface Route {
  theme: ThemeName;
  blueprint: boolean;
}

const isTheme = (s: string | null): s is ThemeName => s !== null && s in THEMES;

/** Read the route from a pathname (relative to `base`) and query string. */
export function parseRoute(pathname: string, search: string, base = "/"): Route {
  const rel = pathname.startsWith(base) ? pathname.slice(base.length) : pathname;
  const name = rel.replace(/^\/+|\/+$/g, "").replace(/\.html$/, "").replace(/^index$/, "");
  const q = new URLSearchParams(search);
  const blueprint = name === BLUEPRINT_ROUTE || q.has("blueprint");
  const fromQuery = q.get("theme");
  const theme = isTheme(fromQuery) ? fromQuery : isTheme(name) ? name : "day";
  return { theme, blueprint };
}

/** Pathname for a theme's own page (day lives at the root). */
export function themePath(theme: ThemeName, base = "/"): string {
  return theme === "day" ? base : `${base}${theme}`;
}

/** Theme after `theme` in the T-key cycle. */
export function nextTheme(theme: ThemeName): ThemeName {
  return THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length];
}

/** What the engine must do to show `to` when it is showing `from`. */
export interface RouteChange {
  /** Theme to switch to, or null to keep the current one. */
  theme: ThemeName | null;
  /** "play" starts (or restarts) the reveal, "stop" leaves it, null keeps the blueprint as is. */
  blueprint: "play" | "stop" | null;
}

/**
 * Bring the engine in line with a route. The address bar, the nav's aria-current and the
 * canvas all follow the same Route, so leaving /blueprint for any theme page (even the one
 * the reveal is drawn in) has to stop the reveal. `replay` restarts a running reveal (B key).
 */
export function routeChange(from: Route, to: Route, replay = false): RouteChange {
  const theme = to.theme !== from.theme ? to.theme : null;
  let blueprint: RouteChange["blueprint"] = null;
  if (to.blueprint && (replay || !from.blueprint)) blueprint = "play";
  else if (!to.blueprint && from.blueprint) blueprint = "stop";
  return { theme, blueprint };
}
