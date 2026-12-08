import { describe, expect, it } from "vitest";
import { compileRules, DEFAULT_BLOCK_TITLE_PATTERNS, matchBlockedTitle } from "../src/rules.js";

const rules = compileRules(DEFAULT_BLOCK_TITLE_PATTERNS);

describe("matchBlockedTitle", () => {
  it.each([
    "エンジニアが使うべきVSCode拡張10選",
    "【悲報】あのサービスが終了",
    "知らないと損するAWSの節約術",
    "これはヤバい！？新機能の正体",
    "全角でも当たる１０選",
  ])("煽り見出しを除外する: %s", (title) => {
    expect(matchBlockedTitle(title, rules)).not.toBeNull();
  });

  it.each([
    "Nuxt 4.2 のリリースノート",
    "CloudFront に新しいキャッシュポリシーが追加",
    "PostgreSQL 17 へのアップグレード手順",
  ])("普通の見出しは通す: %s", (title) => {
    expect(matchBlockedTitle(title, rules)).toBeNull();
  });
});
