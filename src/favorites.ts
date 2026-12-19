import type { Topic } from "./config.js";
import { type EditionName, editionFor } from "./edition.js";
import { circled } from "./format.js";

/** 「良い」が付いた記事。db.likedEntries が返す */
export interface FavoriteRow {
  entryId: number;
  headline: string;
  summary: string | null;
  topic: string | null;
  source: string;
  url: string;
  edition: EditionName;
  /** 載った配信の送信時刻 */
  sentAt: Date;
  /** 配信の中の番号（1〜） */
  number: number;
}

/** ページに埋め込む1件。ページの JavaScript がこの形で読む */
export interface FavoriteItem {
  headline: string;
  summary: string;
  topic: string;
  topicLabel: string;
  source: string;
  url: string;
  sentAt: string;
  edition: string;
  number: string;
}

export interface FavoritesPageInput {
  title: string;
  rows: FavoriteRow[];
  topics: Topic[];
  sourceNames: Record<string, string>;
  generatedAt: Date;
}

const OTHER = { id: "other", label: "その他" };

/**
 * お気に入りページの HTML を作る。template（templates/favorites.html）の __TITLE__ と __DATA__ を埋める。
 * 並びは配信の新しい順、同じ配信の中は番号順。検索・話題の絞り込み・月ごとの切り替えはページの JavaScript が行う。
 */
export function renderFavoritesPage(template: string, input: FavoritesPageInput): string {
  const topics = [...input.topics.map((t) => ({ id: t.id, label: t.label })), OTHER];
  const labelOf = new Map(topics.map((t) => [t.id, t.label]));
  const rows = [...input.rows].sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime() || a.number - b.number);
  const items: FavoriteItem[] = rows.map((row) => {
    const topic = row.topic && labelOf.has(row.topic) ? row.topic : OTHER.id;
    return {
      headline: row.headline,
      summary: row.summary ?? "",
      topic,
      topicLabel: labelOf.get(topic) ?? OTHER.label,
      source: input.sourceNames[row.source] ?? row.source,
      url: row.url,
      sentAt: row.sentAt.toISOString(),
      edition: row.edition,
      number: circled(row.number),
    };
  });
  const updated = editionFor(input.generatedAt);
  const data = {
    items,
    topics,
    note: `「良い」を付けた記事を、配信日の新しい順に並べています。${updated.dateLabel} ${updated.timeLabel} 更新`,
  };
  // </script> などで埋め込みが切れないよう、< をすべてエスケープする
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return template.split("__TITLE__").join(escapeHtml(input.title)).split("__DATA__").join(json);
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}
