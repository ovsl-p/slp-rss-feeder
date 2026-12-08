import { describe, expect, it } from "vitest";
import { FeederConfigSchema } from "../src/config.js";
import { buildScoringMessages, parseScore } from "../src/scoring.js";

const config = FeederConfigSchema.parse({
  interests: "AWSとNuxtに関心がある",
  topics: [{ id: "infra", label: "インフラ", description: "AWS" }],
});

describe("buildScoringMessages", () => {
  it("関心・話題・記事の内容をプロンプトに入れる", () => {
    const [system, user] = buildScoringMessages({ title: "T", source: "S", excerpt: "E" }, config);
    expect(system?.content).toContain("AWSとNuxtに関心がある");
    expect(system?.content).toContain("- infra: インフラ（AWS）");
    expect(user?.content).toBe("タイトル: T\nソース: S\n本文の抜粋: E");
  });
});

describe("parseScore", () => {
  it("範囲外の点数を丸め、知らない話題は other にする", () => {
    const score = parseScore(
      '```json\n{"relevance": 12, "clickbait": "3.4", "topic": "music", "headline": " 見出し ", "summary": "要約"}\n```',
      ["infra"],
    );
    expect(score).toEqual({ relevance: 10, quality: null, clickbait: 3, topic: "other", headline: "見出し", summary: "要約" });
  });

  it("見出しがなければ例外にする", () => {
    expect(() => parseScore('{"relevance": 5, "clickbait": 1}', ["infra"])).toThrow();
  });
});

describe("parseScore の quality", () => {
  it("quality を丸めて返し、なければ null にする", () => {
    const base = { relevance: 5, clickbait: 1, topic: "infra", headline: "見出し", summary: "要約" };
    expect(parseScore(JSON.stringify({ ...base, quality: 12 }), ["infra"]).quality).toBe(10);
    expect(parseScore(JSON.stringify(base), ["infra"]).quality).toBeNull();
  });
});
