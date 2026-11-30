import { describe, expect, it } from "vitest";
import { STRINGS, pickLang } from "../src/i18n";
import { THEME_ORDER } from "../src/routes";

describe("pickLang", () => {
  it("follows the browser's first English or Chinese language", () => {
    expect(pickLang("", ["zh-TW", "en-US"])).toBe("zh");
    expect(pickLang("", ["en-GB", "zh-TW"])).toBe("en");
    expect(pickLang("", ["ja-JP", "zh-HK"])).toBe("zh");
    expect(pickLang("", ["zh"])).toBe("zh");
  });

  it("falls back to English", () => {
    expect(pickLang("", [])).toBe("en");
    expect(pickLang("", ["ja", "ko-KR"])).toBe("en");
  });

  it("lets ?lang= override the browser, ignoring unknown values", () => {
    expect(pickLang("?lang=en", ["zh-TW"])).toBe("en");
    expect(pickLang("?debug&lang=zh", ["en-US"])).toBe("zh");
    expect(pickLang("?lang=fr", ["zh-TW"])).toBe("zh");
  });
});

describe("STRINGS", () => {
  it("names every theme in every language", () => {
    for (const t of Object.values(STRINGS)) {
      for (const name of THEME_ORDER) expect(t.themes[name].length).toBeGreaterThan(0);
      expect(t.blueprint.length).toBeGreaterThan(0);
      expect(t.sceneLabel.length).toBeGreaterThan(0);
    }
  });
});
