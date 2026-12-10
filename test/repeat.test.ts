import { describe, expect, it } from "vitest";
import { buildRepeatMessages, parseRepeatResult } from "../src/repeat.js";

const input = {
  recent: [{ headline: "HashiCorp、HCP Terraformへの不正アクセスを公表" }, { headline: "Nuxt 4.3 を公開" }],
  candidates: [
    { entryId: 11, headline: "HashiCorpが不正アクセスの原因を公表", summary: "侵入経路と影響範囲" },
    { entryId: 12, headline: "HashiCorpがHCP Terraform環境への不正アクセスを検知", summary: "" },
    { entryId: 13, headline: "HashiCorp不正アクセスの原因まとめ", summary: "" },
    { entryId: 14, headline: "シンセの新製品", summary: "" },
  ],
};

describe("buildRepeatMessages", () => {
  it("配信済みの記事を r、候補を c の番号で並べる", () => {
    const user = buildRepeatMessages(input)[1]!.content;
    expect(user).toContain("r1: HashiCorp、HCP Terraformへの不正アクセスを公表");
    expect(user).toContain("c1: HashiCorpが不正アクセスの原因を公表 ／ 侵入経路と影響範囲");
    expect(user).toContain("c4: シンセの新製品");
  });

  it("配信済みの記事がなければ（なし）と書く", () => {
    expect(buildRepeatMessages({ ...input, recent: [] })[1]!.content).toContain("（なし）");
  });
});

describe("parseRepeatResult", () => {
  it("既出・続報・候補どうしの重複・新しい出来事を判定にする", () => {
    const text = JSON.stringify({
      results: [
        { id: "c1", sameAs: "r1", followUp: true },
        { id: "c2", sameAs: "r1", followUp: false },
        { id: "c3", sameAs: "c1", followUp: false },
        { id: "c4", sameAs: null, followUp: false },
      ],
    });
    expect(parseRepeatResult(text, input)).toEqual(
      new Map([
        [11, { kind: "repeat", followUp: true }],
        [12, { kind: "repeat", followUp: false }],
        [13, { kind: "sameAs", entryId: 11 }],
        [14, { kind: "new" }],
      ]),
    );
  });

  it("存在しない id や、下に並ぶ候補を指す sameAs は新しい出来事として扱う", () => {
    const text = JSON.stringify({
      results: [
        { id: "c1", sameAs: "c3" },
        { id: "c2", sameAs: "r9" },
        { id: "c99", sameAs: null },
      ],
    });
    expect(parseRepeatResult(text, input)).toEqual(
      new Map([
        [11, { kind: "new" }],
        [12, { kind: "new" }],
      ]),
    );
  });

  it("JSON でない返事は例外にする", () => {
    expect(() => parseRepeatResult("not json", input)).toThrow();
  });
});
