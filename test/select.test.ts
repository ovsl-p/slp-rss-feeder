import { describe, expect, it } from "vitest";
import { type Candidate, selectDigest } from "../src/select.js";

let nextId = 1;
function candidate(overrides: Partial<Candidate>): Candidate {
  const id = nextId++;
  return {
    entryId: id,
    feedId: 10,
    title: `記事${id}`,
    url: `https://example.com/${id}`,
    source: "公式ブログ",
    publishedAt: new Date("2026-12-09T00:00:00Z"),
    blockedBy: null,
    relevance: 6,
    clickbait: 1,
    topic: "infra",
    headline: `見出し${id}の内容はそれぞれ別の話題`,
    summary: "要約",
    ...overrides,
  };
}

const options = { maxItems: 3, minRelevance: 5, maxClickbait: 4, duplicateThreshold: 0.5 };

describe("selectDigest", () => {
  it("ルールで除外した記事と煽り度の高い記事を落とし、件数を数える", () => {
    const result = selectDigest(
      [
        candidate({ headline: "残る記事" }),
        candidate({ blockedBy: "\\d+選", relevance: null, clickbait: null, headline: null }),
        candidate({ clickbait: 8, headline: "煽りの強い記事" }),
      ],
      options,
    );
    expect(result.items.map((i) => i.headline)).toEqual(["残る記事"]);
    expect(result.stats).toEqual({ collected: 3, merged: 0, excluded: 2 });
  });

  it("関心度の高い順に、しきい値以上を最大件数まで選ぶ", () => {
    const result = selectDigest(
      [
        candidate({ relevance: 5, headline: "AWSの料金改定について" }),
        candidate({ relevance: 9, headline: "Nuxtの新しいメジャー版" }),
        candidate({ relevance: 4, headline: "関心の低い話題の紹介" }),
        candidate({ relevance: 7, headline: "サンプラーのファームウェア" }),
        candidate({ relevance: 6, headline: "PostgreSQLの運用事例" }),
      ],
      options,
    );
    expect(result.items.map((i) => i.relevance)).toEqual([9, 7, 6]);
  });

  it("似た見出しの記事は1件にまとめ、関連記事として数える", () => {
    const lead = candidate({ relevance: 8, headline: "Nuxt 4.2がリリース、新しいデータ取得APIを追加" });
    const dup = candidate({ relevance: 6, headline: "Nuxt 4.2 リリース：新しいデータ取得APIが追加された" });
    const other = candidate({ relevance: 7, headline: "CloudFrontのキャッシュポリシーに新オプション" });
    const result = selectDigest([dup, lead, other], options);
    expect(result.items.map((i) => i.entryId)).toEqual([lead.entryId, other.entryId]);
    expect(result.items[0]?.relatedEntryIds).toEqual([dup.entryId]);
    expect(result.stats.merged).toBe(1);
  });

  it("採点に失敗した記事は候補に入れない", () => {
    const result = selectDigest([candidate({ relevance: null, clickbait: null, headline: null })], options);
    expect(result.items).toEqual([]);
    expect(result.stats.excluded).toBe(0);
  });
});

describe("selectDigest の URL による重複まとめ", () => {
  it("見出しが違っても、正規化した URL が同じ記事は1件にまとめる", () => {
    const result = selectDigest(
      [
        candidate({ url: "https://example.com/post?utm_source=hn", relevance: 9, title: "Show HN: A new database", headline: "新しいデータベースの公開" }),
        candidate({ url: "http://www.example.com/post/", relevance: 7, title: "話題のDBを試してみた", headline: "まったく別の言い回しの見出し" }),
        candidate({ url: "https://example.com/other", relevance: 6, title: "Rust の非同期処理入門", headline: "関係のない記事について" }),
      ],
      options,
    );
    expect(result.items.map((i) => i.headline)).toEqual(["新しいデータベースの公開", "関係のない記事について"]);
    expect(result.items[0]!.relatedEntryIds).toHaveLength(1);
    expect(result.stats.merged).toBe(1);
  });
});
