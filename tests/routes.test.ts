import { describe, expect, it } from "vitest";
import { nextTheme, parseRoute, routeChange, themePath, THEME_ORDER } from "../src/routes";

describe("parseRoute", () => {
  it("maps each path to its theme", () => {
    expect(parseRoute("/", "")).toEqual({ theme: "day", blueprint: false });
    expect(parseRoute("/night", "")).toEqual({ theme: "night", blueprint: false });
    expect(parseRoute("/paper/", "")).toEqual({ theme: "paper", blueprint: false });
    expect(parseRoute("/night.html", "")).toEqual({ theme: "night", blueprint: false });
    expect(parseRoute("/index.html", "")).toEqual({ theme: "day", blueprint: false });
  });

  it("plays the blueprint on /blueprint, in the ?theme= theme", () => {
    expect(parseRoute("/blueprint", "")).toEqual({ theme: "day", blueprint: true });
    expect(parseRoute("/blueprint", "?theme=night")).toEqual({ theme: "night", blueprint: true });
  });

  it("keeps the old query parameters working, ?theme= winning over the path", () => {
    expect(parseRoute("/", "?theme=paper&blueprint")).toEqual({ theme: "paper", blueprint: true });
    expect(parseRoute("/night", "?theme=paper")).toEqual({ theme: "paper", blueprint: false });
    expect(parseRoute("/", "?theme=bogus")).toEqual({ theme: "day", blueprint: false });
  });

  it("falls back to day for unknown paths and honours a base path", () => {
    expect(parseRoute("/nowhere", "").theme).toBe("day");
    expect(parseRoute("/sakura/night", "", "/sakura/")).toEqual({ theme: "night", blueprint: false });
  });
});

describe("theme paths", () => {
  it("round-trip through parseRoute", () => {
    for (const t of THEME_ORDER) expect(parseRoute(themePath(t), "").theme).toBe(t);
    for (const t of THEME_ORDER) expect(parseRoute(themePath(t, "/sakura/"), "", "/sakura/").theme).toBe(t);
  });

  it("cycles through every theme with T", () => {
    let t = THEME_ORDER[0];
    const seen = new Set([t]);
    for (let k = 0; k < THEME_ORDER.length; k++) { t = nextTheme(t); seen.add(t); }
    expect(t).toBe(THEME_ORDER[0]);
    expect(seen.size).toBe(THEME_ORDER.length);
  });
});

describe("routeChange", () => {
  const night = { theme: "night", blueprint: false } as const;
  const nightBlueprint = { theme: "night", blueprint: true } as const;

  // Regression: /night → Blueprint → Night left the reveal playing under a /night address.
  it("stops the blueprint when going back to the theme it was drawn in", () => {
    expect(routeChange(nightBlueprint, night)).toEqual({ theme: null, blueprint: "stop" });
  });

  it("stops the blueprint and switches theme when leaving it for another theme", () => {
    expect(routeChange(nightBlueprint, { theme: "paper", blueprint: false })).toEqual({ theme: "paper", blueprint: "stop" });
  });

  it("starts the blueprint on entering it, and restarts a running one only on replay", () => {
    expect(routeChange(night, nightBlueprint)).toEqual({ theme: null, blueprint: "play" });
    expect(routeChange(nightBlueprint, nightBlueprint)).toEqual({ theme: null, blueprint: null });
    expect(routeChange(nightBlueprint, nightBlueprint, true)).toEqual({ theme: null, blueprint: "play" });
  });

  it("only switches theme between theme pages", () => {
    expect(routeChange(night, { theme: "day", blueprint: false })).toEqual({ theme: "day", blueprint: null });
    expect(routeChange(night, night)).toEqual({ theme: null, blueprint: null });
  });
});
