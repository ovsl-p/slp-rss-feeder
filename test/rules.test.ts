import { describe, expect, it } from "vitest";
import { compileRules, DEFAULT_BLOCK_TITLE_PATTERNS, DEFAULT_BLOCK_URL_PATTERNS, matchBlockedTitle, matchBlockedUrl } from "../src/rules.js";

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

describe("matchBlockedUrl", () => {
  const urlRules = compileRules(DEFAULT_BLOCK_URL_PATTERNS);

  it.each([
    "https://twitter.com/GergelyOrosz/status/2131474363119800642",
    "https://x.com/someone/status/1234567890",
    "https://mobile.twitter.com/someone/status/1234567890?s=20",
    "https://x.com/i/web/status/1234567890",
    "https://fxtwitter.com/someone/status/1234567890",
    "https://bsky.app/profile/someone.bsky.social/post/3kabcdefg",
    "https://www.threads.net/@someone/post/C1a2b3c4d5",
    "https://mastodon.social/@someone/113456789012345678",
    "https://misskey.io/notes/9abcdefghi",
  ])("SNS の投稿を除外する: %s", (url) => {
    expect(matchBlockedUrl(url, urlRules)).toMatch(/^url:/);
  });

  it.each([
    "https://news.ycombinator.com/item?id=50858627",
    "https://x.com/someone",
    "https://bsky.app/profile/someone.bsky.social",
    "https://medium.com/@someone/how-to-use-terraform-1a2b3c4d5e6f",
    "https://example.com/notes/kubernetes1",
    "https://blog.example.com/2026/12/twitter-api-changes",
    "https://www.hashicorp.com/blog/x-status-update",
  ])("SNS の投稿ではない URL は通す: %s", (url) => {
    expect(matchBlockedUrl(url, urlRules)).toBeNull();
  });
});
