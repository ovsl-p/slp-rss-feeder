import { describe, expect, it } from "vitest";
import { similarity, stripHtml, truncate } from "../src/text.js";

describe("stripHtml", () => {
  it("タグとスクリプトを除き、文字参照を戻す", () => {
    expect(stripHtml("<p>A &amp; B</p><script>x()</script><br>C&#x3042;&#12354;")).toBe("A & B Cああ");
  });
});

describe("truncate", () => {
  it("文字数で切り、末尾に…を付ける", () => {
    expect(truncate("あいうえお", 3)).toBe("あい…");
    expect(truncate("あいう", 3)).toBe("あいう");
  });
});

describe("similarity", () => {
  it("同じ話題の見出しは高く、別の話題は低い", () => {
    const a = "Nuxt 4.2がリリース、新しいデータ取得APIを追加";
    const b = "Nuxt 4.2 リリース：新しいデータ取得APIが追加された";
    const c = "CloudFrontのキャッシュポリシーに新オプション";
    expect(similarity(a, b)).toBeGreaterThan(0.5);
    expect(similarity(a, c)).toBeLessThan(0.2);
  });
});
