import { describe, expect, it } from "vitest";
import type { Topic } from "../src/config.js";
import { editionFor } from "../src/edition.js";
import { circled, DISCORD_MAX_LENGTH, entryUrl, formatDigest, formatLinks, orderItems } from "../src/format.js";
import type { DigestItem } from "../src/select.js";

const topics: Topic[] = [
  { id: "infra", label: "インフラ・クラウド", description: "" },
  { id: "frontend", label: "フロントエンド", description: "" },
];

function item(entryId: number, topic: string, relevance: number, overrides: Partial<DigestItem> = {}): DigestItem {
  return {
    entryId,
    feedId: 3,
    topic,
    headline: `見出し${entryId}`,
    summary: `要約${entryId}`,
    source: "公式ブログ",
    relevance,
    quality: null,
    slot: "main",
    relatedEntryIds: [],
    ...overrides,
  };
}

const base = {
  title: "ovsl press",
  edition: editionFor(new Date("2026-12-08T22:20:00Z")), // 12/9 7:20 JST
  stats: { collected: 42, merged: 6, excluded: 5, repeated: 0 },
  topics,
  minifluxBaseUrl: "https://miniflux.example.ts.net/",
};

describe("editionFor", () => {
  it("日本時間の時刻で朝刊・昼刊・夕刊を決める", () => {
    expect(editionFor(new Date("2026-12-08T22:20:00Z"))).toEqual({
      name: "朝刊",
      dateLabel: "12月9日（水）",
      timeLabel: "7:20",
    });
    expect(editionFor(new Date("2026-12-09T02:50:00Z")).name).toBe("昼刊");
    expect(editionFor(new Date("2026-12-09T08:50:00Z")).name).toBe("夕刊");
  });
});

describe("entryUrl / circled", () => {
  it("フィード経由の記事ページURLを作る", () => {
    expect(entryUrl("https://m.example/", 3, 120)).toBe("https://m.example/feed/3/entry/120");
  });
  it("番号を丸数字にする", () => {
    expect(circled(1)).toBe("①");
    expect(circled(20)).toBe("⑳");
    expect(circled(21)).toBe("(21)");
  });
});

describe("formatDigest", () => {
  it("トップ記事を先頭に、残りを話題の順に番号付きで並べる", () => {
    const text = formatDigest({
      ...base,
      items: [item(1, "frontend", 9), item(2, "frontend", 7), item(3, "infra", 6, { relatedEntryIds: [9, 10] })],
    });
    expect(text).toContain("## ovsl press 朝刊");
    expect(text).toContain("42件から選びました · 似た記事6件をまとめました · 5件を除外（タイトルや URL の条件・煽り度）");
    expect(text).toContain("画像を作れなかったため");
    const order = ["**トップ**", "① [見出し1]", "**インフラ・クラウド**", "② [見出し3]", "**フロントエンド**", "③ [見出し2]"];
    const positions = order.map((s) => text.indexOf(s));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(text).toContain("(<https://miniflux.example.ts.net/feed/3/entry/1>)");
    expect(text).toContain("関連 +2件");
  });

  it("記事がないときはその旨を書く", () => {
    expect(formatDigest({ ...base, items: [] })).toContain("配信する記事がありませんでした");
  });

  it("2000字を超えるときは、記事を残したまま下から要約を削って収める", () => {
    const long = "長い要約".repeat(60); // 240字
    const items = Array.from({ length: 8 }, (_, i) => item(i + 1, "infra", 9 - i, { summary: `${i + 1}${long}` }));
    const text = formatDigest({ ...base, items });
    expect(text.length).toBeLessThanOrEqual(DISCORD_MAX_LENGTH);
    expect(text).toContain("⑧");
    expect(text).toContain(`1${long}`);
    expect(text).not.toContain(`8${long}`);
  });

  it("見出しの Markdown 記号をエスケープする", () => {
    const text = formatDigest({ ...base, items: [item(1, "infra", 9, { headline: "a*b [c](d)" })] });
    expect(text).toContain("a\\*b \\[c\\]\\(d\\)");
  });
});

describe("ひとこと枠とフィードバックの案内", () => {
  it("ひとこと枠は最後の番号に置き、欄の名前を「ひとこと枠」にする", () => {
    const items = [
      item(1, "frontend", 9),
      item(2, "infra", 2, { slot: "wildcard", quality: 9 }),
      item(3, "infra", 7),
    ];
    expect(orderItems(items, topics).map((i) => i.entryId)).toEqual([1, 3, 2]);
    const text = formatDigest({ ...base, items });
    expect(text.indexOf("**ひとこと枠**")).toBeGreaterThan(text.indexOf("見出し3"));
    const links = formatLinks({ ...base, items, feedback: true });
    expect(links).toContain("③ [見出し2]");
    expect(links).toContain("· ひとこと枠");
    expect(links).toContain("番号のリアクション");
  });
});
