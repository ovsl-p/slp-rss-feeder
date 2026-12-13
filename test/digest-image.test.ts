import { describe, expect, it } from "vitest";
import { buildDigestImage, type ImageNode, splitColumns } from "../src/digest-image.js";
import { editionFor, nextDeliveryLabel } from "../src/edition.js";
import { formatAltText, formatEmpty, formatLinks } from "../src/format.js";
import type { DigestItem } from "../src/select.js";

const topics = [
  { id: "infra", label: "インフラ・クラウド", description: "AWS" },
  { id: "music", label: "電子音楽・機材", description: "シンセ" },
];

function item(entryId: number, topic: string, relevance: number, related = 0): DigestItem {
  return {
    entryId,
    feedId: 1,
    topic,
    headline: `見出し${entryId}`,
    summary: `要約${entryId}`,
    source: "ソース",
    relevance,
    quality: null,
    slot: "main",
    relatedEntryIds: Array.from({ length: related }, (_, i) => 100 + i),
    url: `https://example.com/${entryId}`,
  };
}

/** 画像の要素からテキストだけを順に取り出す */
function texts(node: ImageNode | string): string[] {
  if (typeof node === "string") return [node];
  const children = node.props.children;
  if (children === undefined) return [];
  return (Array.isArray(children) ? children : [children]).flatMap(texts);
}

const morning = editionFor(new Date("2026-12-08T22:20:00Z"));
const input = {
  title: "ovsl press",
  edition: morning,
  items: [item(1, "music", 9), item(2, "infra", 8, 2), item(3, "music", 7)],
  stats: { collected: 30, merged: 2, excluded: 4, repeated: 0 },
  topics,
  minifluxBaseUrl: "https://feeder.example.ts.net",
};

describe("buildDigestImage", () => {
  it("題字・件数・次回配信を載せ、記事をリンク一覧と同じ番号で並べる", () => {
    const all = texts(buildDigestImage(input)).join("\n");
    expect(all).toContain("ovsl press");
    expect(all).toContain("朝刊");
    expect(all).toContain("3本");
    expect(all).toContain("30件から選びました · 似た記事2件をまとめました · 4件を除外（タイトルや URL の条件・煽り度）");
    expect(all).toContain("次回 12:00 昼刊");
    expect(all).toContain("電子音楽・機材 · ソース");
    expect(all).toContain("関連 +2件");

    // トップ記事のあと、話題の順（infra → music）に番号が振られる
    const order = ["見出し1", "見出し2", "見出し3"].map((h) => all.indexOf(h));
    expect(order.every((i) => i >= 0)).toBe(true);
    const links = formatLinks(input);
    expect(links.indexOf("① [見出し1]")).toBeGreaterThan(-1);
    expect(links.indexOf("② [見出し2]")).toBeGreaterThan(-1);
    expect(links.indexOf("③ [見出し3]")).toBeGreaterThan(-1);
  });

  it("0件の数は奥付に載せない", () => {
    const all = texts(buildDigestImage({ ...input, stats: { collected: 12, merged: 0, excluded: 0, repeated: 0 } })).join("\n");
    expect(all).toContain("12件から選びました");
    expect(all).not.toContain("まとめました");
    expect(all).not.toContain("除外");
  });

  it("ひとこと枠は2列の外に、枠の名前を付けて最後の番号で載せる", () => {
    const wildcard = { ...item(4, "infra", 3), slot: "wildcard" as const };
    const all = texts(buildDigestImage({ ...input, items: [...input.items, wildcard] })).join("\n");
    expect(all).toContain("ひとこと枠 — 関心の外から1本");
    expect(all.indexOf("ひとこと枠")).toBeLessThan(all.indexOf("見出し4"));
    expect(all.indexOf("見出し3")).toBeLessThan(all.indexOf("ひとこと枠"));
  });

  it("話題が1つだけなら2列に話題の見出しを付けない", () => {
    const one = [item(1, "infra", 9), item(2, "infra", 8), item(3, "infra", 7)];
    const all = texts(buildDigestImage({ ...input, items: one })).join("\n");
    // トップ記事のメタ行にだけ話題名が出る
    expect(all.split("インフラ・クラウド").length - 1).toBe(1);
  });

  it("記事がないときはその旨を書く", () => {
    const all = texts(buildDigestImage({ ...input, items: [] })).join("\n");
    expect(all).toContain("今回は配信する記事がありませんでした。");
  });
});

describe("formatLinks", () => {
  it("2000字を超えるときは下の記事から外す", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ ...item(i + 1, "infra", 9), headline: "長".repeat(60), url: `https://example.com/articles/${"a".repeat(40)}/${i}` }));
    const text = formatLinks({ ...input, items: many });
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text).toContain("① ");
    expect(text).not.toContain("⑳ ");
  });
});

describe("formatEmpty", () => {
  it("確認した件数と次回の配信を1行で書く", () => {
    expect(formatEmpty({ ...input, stats: { collected: 72, merged: 0, excluded: 0, repeated: 0 } })).toBe(
      "**ovsl press 朝刊** · 72件を確認しましたが、載せる基準に届く記事はありませんでした。次回 12:00 昼刊",
    );
  });
});

describe("続報の印", () => {
  it("リンク一覧・代替テキスト・画像に「続報」を付ける", () => {
    const followUp = { ...item(1, "music", 9), followUp: true };
    const withFollowUp = { ...input, items: [followUp, item(2, "infra", 8)] };
    expect(formatLinks(withFollowUp)).toMatch(/① \[見出し1\]\(<[^>]+>\) · 続報/);
    expect(formatAltText(withFollowUp)).toContain("1. 見出し1（続報）。");
    expect(texts(buildDigestImage(withFollowUp)).join("\n")).toContain("続報");
  });
});

describe("formatAltText", () => {
  it("題字・刊・本数と、番号付きの見出しを書く", () => {
    const wildcard = { ...item(4, "infra", 3), slot: "wildcard" as const };
    expect(formatAltText({ ...input, items: [...input.items, wildcard] })).toBe(
      "ovsl press 12月9日（水） 朝刊、4本。1. 見出し1。2. 見出し2。3. 見出し3。4. 見出し4（ひとこと枠）。",
    );
  });

  it("1024字を超えるときは下の見出しから外す", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ ...item(i + 1, "infra", 9), headline: "長".repeat(80) }));
    const text = formatAltText({ ...input, items: many });
    expect(Array.from(text).length).toBeLessThanOrEqual(1024);
    expect(text).toContain("1. ");
    expect(text).not.toContain("20. ");
  });
});

describe("nextDeliveryLabel", () => {
  it("次の配信時刻を返す", () => {
    expect(nextDeliveryLabel("朝刊")).toBe("12:00 昼刊");
    expect(nextDeliveryLabel("昼刊")).toBe("18:00 夕刊");
    expect(nextDeliveryLabel("夕刊")).toBe("明日 7:30 朝刊");
  });
});

describe("splitColumns", () => {
  it("並び順を保ったまま、高さが半分に近いところで左右に分ける", () => {
    expect(splitColumns([1, 1, 1, 1, 1, 1], (n) => n)).toEqual([[1, 1, 1], [1, 1, 1]]);
    expect(splitColumns([3, 1, 1, 1], (n) => n)).toEqual([[3], [1, 1, 1]]);
  });

  it("1件だけなら左の列に置く", () => {
    expect(splitColumns([5], (n) => n)).toEqual([[5], []]);
    expect(splitColumns([], (n: number) => n)).toEqual([[], []]);
  });
});
