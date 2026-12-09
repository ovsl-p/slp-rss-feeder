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
    quality: null,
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

describe("selectDigest のフィードの重みとひとこと枠", () => {
  it("フィードの重みを関心度に足して並べ、しきい値も重みを足した値で判定する", () => {
    const result = selectDigest(
      [
        candidate({ feedId: 1, relevance: 7, title: "記事A", headline: "クラウドの料金改定について" }),
        candidate({ feedId: 2, relevance: 6, title: "記事B", headline: "シンセサイザーの新製品の発表" }),
        candidate({ feedId: 3, relevance: 6, title: "記事C", headline: "フロントエンドの新しい規格" }),
      ],
      { ...options, feedWeights: new Map([[2, 2], [3, -2]]) },
    );
    // B は 6 + 2 = 8 で先頭、C は 6 − 2 = 4 でしきい値 5 に届かない
    expect(result.items.map((i) => i.headline)).toEqual(["シンセサイザーの新製品の発表", "クラウドの料金改定について"]);
  });

  it("しきい値に届かない記事から、質が最も高い1本をひとこと枠として最後に加える", () => {
    const result = selectDigest(
      [
        candidate({ relevance: 8, quality: 5, title: "記事A", headline: "クラウドの料金改定について" }),
        candidate({ relevance: 7, quality: 6, title: "記事B", headline: "データベースの新バージョン" }),
        candidate({ relevance: 2, quality: 9, title: "記事C", headline: "宇宙望遠鏡の観測結果の解説" }),
        candidate({ relevance: 3, quality: 8, title: "記事D", headline: "歴史的な建築物の修復の記録" }),
        candidate({ relevance: 1, quality: 6, title: "記事E", headline: "料理のレシピの紹介と手順" }),
      ],
      { ...options, maxItems: 2, wildcard: { enabled: true, minQuality: 7 } },
    );
    // 合計は maxItems 件まで。関心度で選ぶのは1本になり、最後にひとこと枠
    expect(result.items.map((i) => [i.headline, i.slot])).toEqual([
      ["クラウドの料金改定について", "main"],
      ["宇宙望遠鏡の観測結果の解説", "wildcard"],
    ]);
  });

  it("質が基準に届く記事がなければ、ひとこと枠は付けない", () => {
    const result = selectDigest(
      [
        candidate({ relevance: 8, quality: 5, title: "記事A", headline: "クラウドの料金改定について" }),
        candidate({ relevance: 2, quality: 6, title: "記事B", headline: "宇宙望遠鏡の観測結果の解説" }),
        candidate({ relevance: 1, quality: null, title: "記事C", headline: "古い採点で質のない記事" }),
      ],
      { ...options, wildcard: { enabled: true, minQuality: 7 } },
    );
    expect(result.items.map((i) => i.slot)).toEqual(["main"]);
  });
});

describe("selectDigest の話題ごとの上限", () => {
  const heads = ["新モデルの発表", "推論APIの値下げ", "エージェントの評価手法", "シンセの新製品", "データベースの障害報告", "ヘッドセットの販売開始", "型定義の改善"];
  let n = 0;
  const pick = (topic: string, relevance: number) => {
    const headline = heads[n++ % heads.length]!;
    return candidate({ topic, relevance, headline, title: headline });
  };
  const ai = (relevance: number) => pick("ai", relevance);

  it("上限を超える話題の記事を外し、ほかの話題で埋める", () => {
    const result = selectDigest(
      [ai(10), ai(9), ai(8), pick("music", 6), pick("infra", 5)],
      { ...options, maxItems: 4, maxPerTopic: 2 },
    );
    expect(result.items.map((i) => [i.topic, i.relevance])).toEqual([
      ["ai", 10],
      ["ai", 9],
      ["music", 6],
      ["infra", 5],
    ]);
  });

  it("ほかの話題が足りなければ、上限を超えた記事で枠を埋める", () => {
    const result = selectDigest([ai(10), ai(9), ai(8), pick("music", 6)], {
      ...options,
      maxItems: 4,
      maxPerTopic: 2,
    });
    expect(result.items.map((i) => [i.topic, i.relevance])).toEqual([
      ["ai", 10],
      ["ai", 9],
      ["ai", 8],
      ["music", 6],
    ]);
  });

  it("最低本数の指定があれば、関心度が低めの話題からも先に選ぶ", () => {
    const result = selectDigest(
      [ai(10), ai(9), ai(8), ai(7), pick("music", 6), pick("vr", 5)],
      { ...options, maxItems: 4, maxPerTopic: 3, minPerTopic: 1 },
    );
    expect(result.items.map((i) => [i.topic, i.relevance])).toEqual([
      ["ai", 10],
      ["ai", 9],
      ["music", 6],
      ["vr", 5],
    ]);
  });

  it("最低本数は other には使わない", () => {
    const result = selectDigest([ai(10), ai(9), ai(8), pick("other", 5)], {
      ...options,
      maxItems: 3,
      minPerTopic: 1,
    });
    expect(result.items.map((i) => i.topic)).toEqual(["ai", "ai", "ai"]);
  });

  it("上限を指定しなければ、関心度の高い順に選ぶ", () => {
    const result = selectDigest([ai(10), ai(9), ai(8), pick("music", 6)], {
      ...options,
      maxItems: 3,
    });
    expect(result.items.map((i) => i.topic)).toEqual(["ai", "ai", "ai"]);
  });
});
