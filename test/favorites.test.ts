import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type FavoriteRow, renderFavoritesPage } from "../src/favorites.js";

const template = readFileSync(new URL("../templates/favorites.html", import.meta.url), "utf8");
const topics = [
  { id: "infra", label: "インフラ・クラウド", description: "" },
  { id: "ai", label: "AI・LLM", description: "" },
];

function row(entryId: number, sentAt: string, number: number, overrides: Partial<FavoriteRow> = {}): FavoriteRow {
  return {
    entryId,
    headline: `見出し${entryId}`,
    summary: `要約${entryId}`,
    topic: "ai",
    source: "Zennの「大規模言語モデル」のフィード",
    url: `https://example.com/${entryId}`,
    edition: "朝刊",
    sentAt: new Date(sentAt),
    number,
    ...overrides,
  };
}

/** 書き出した HTML から、埋め込んだデータを取り出す */
function dataOf(html: string) {
  const match = html.match(/<script id="data" type="application\/json">(.*?)<\/script>/s);
  return JSON.parse(match![1]!);
}

const base = { title: "ovsl press", topics, sourceNames: { "Zennの「大規模言語モデル」のフィード": "Zenn LLM" }, generatedAt: new Date("2026-12-18T22:20:00Z") };

describe("renderFavoritesPage", () => {
  it("配信の新しい順、同じ配信の中は番号順に並べる", () => {
    const html = renderFavoritesPage(template, {
      ...base,
      rows: [row(1, "2026-12-10T22:20:00Z", 3), row(2, "2026-12-17T22:20:00Z", 7), row(3, "2026-12-17T22:20:00Z", 2)],
    });
    expect(dataOf(html).items.map((i: { headline: string }) => i.headline)).toEqual(["見出し3", "見出し2", "見出し1"]);
  });

  it("ソースの呼び名、話題の名前、丸数字の番号に変える", () => {
    const [item] = dataOf(renderFavoritesPage(template, { ...base, rows: [row(1, "2026-12-17T22:20:00Z", 7)] })).items;
    expect(item).toMatchObject({ source: "Zenn LLM", topic: "ai", topicLabel: "AI・LLM", number: "⑦", edition: "朝刊", summary: "要約1" });
  });

  it("話題がない・設定にない記事は「その他」にする", () => {
    const items = dataOf(
      renderFavoritesPage(template, {
        ...base,
        rows: [row(1, "2026-12-17T22:20:00Z", 1, { topic: null, summary: null }), row(2, "2026-12-17T22:20:00Z", 2, { topic: "music" })],
      }),
    ).items;
    expect(items.map((i: { topic: string; topicLabel: string }) => [i.topic, i.topicLabel])).toEqual([
      ["other", "その他"],
      ["other", "その他"],
    ]);
    expect(items[0].summary).toBe("");
  });

  it("見出しに </script> があっても埋め込みが切れない", () => {
    const html = renderFavoritesPage(template, { ...base, rows: [row(1, "2026-12-17T22:20:00Z", 1, { headline: "</script><b>x</b>" })] });
    expect(html.match(/<\/script>/g)).toHaveLength(2); // データとスクリプトの閉じタグだけ
    expect(dataOf(html).items[0].headline).toBe("</script><b>x</b>");
  });

  it("タイトルを埋め、ひな形の目印を残さない", () => {
    const html = renderFavoritesPage(template, { ...base, title: "A&B", rows: [] });
    expect(html).toContain("<title>A&amp;B のお気に入り</title>");
    expect(html).not.toMatch(/__TITLE__|__DATA__/);
    expect(dataOf(html).note).toContain("12月19日（土） 7:20 更新");
  });
});
