/**
 * Page chrome language: the nav links and hints follow the browser's language
 * (Chinese → 繁體中文, anything else → English); `?lang=en|zh` overrides it.
 * The blueprint caption already shows both languages, so it is not translated here.
 * Pure: no DOM.
 */
import type { ThemeName } from "./theme";

export type Lang = "en" | "zh";

export interface Strings {
  /** <html lang> value. */
  htmlLang: string;
  /** Accessible name of the nav. */
  navLabel: string;
  /** Text alternative for the canvas (role="img"): what the animation shows. */
  sceneLabel: string;
  themes: Record<ThemeName, string>;
  blueprint: string;
  /** Hint on screens with a keyboard. */
  keysHint: string;
  /** Hint on touch screens. */
  touchHint: string;
}

export const STRINGS: Record<Lang, Strings> = {
  en: {
    htmlLang: "en",
    navLabel: "Scenes",
    sceneLabel:
      "Animated ASCII art: cherry blossoms falling over a canal lined with trees. Petals drift in the wind, float down the river and pile up along the path.",
    themes: { day: "Day", night: "Night", paper: "Paper" },
    blueprint: "Blueprint",
    keysHint: "T theme · B blueprint · drag to blow",
    touchHint: "drag to blow",
  },
  zh: {
    htmlLang: "zh-Hant",
    navLabel: "場景",
    sceneLabel: "ASCII 字元動畫：櫻花林夾岸的河道，花瓣隨風飄落、順著河水漂走，並在小路上堆積。",
    themes: { day: "白天", night: "夜櫻", paper: "紙張" },
    blueprint: "藍圖",
    keysHint: "T 切換 · B 藍圖 · 拖曳吹風",
    touchHint: "拖曳吹風",
  },
};

const fromTag = (tag: string | null | undefined): Lang | null => {
  if (!tag) return null;
  const t = tag.toLowerCase();
  if (t === "en" || t.startsWith("en-")) return "en";
  if (t === "zh" || t.startsWith("zh-")) return "zh";
  return null;
};

/** `?lang=` first, then the first browser language that is English or Chinese, else English. */
export function pickLang(search: string, languages: readonly string[]): Lang {
  const forced = fromTag(new URLSearchParams(search).get("lang"));
  if (forced) return forced;
  for (const l of languages) {
    const lang = fromTag(l);
    if (lang) return lang;
  }
  return "en";
}
