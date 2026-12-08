import { similarity } from "./text.js";
import { normalizeUrl } from "./url.js";

/** 配信候補になる、採点済み（またはルールで除外済み）の記事。 */
export interface Candidate {
  entryId: number;
  feedId: number;
  title: string;
  url: string;
  source: string;
  publishedAt: Date;
  blockedBy: string | null;
  relevance: number | null;
  clickbait: number | null;
  topic: string | null;
  headline: string | null;
  summary: string | null;
}

export interface DigestItem {
  entryId: number;
  feedId: number;
  topic: string;
  headline: string;
  summary: string;
  source: string;
  relevance: number;
  /** 同じ話題としてまとめた記事の ID */
  relatedEntryIds: number[];
}

export interface DigestStats {
  /** 候補になった記事の数 */
  collected: number;
  /** 同じ話題としてまとめた記事の数 */
  merged: number;
  /** ルールまたは煽り度で除外した記事の数 */
  excluded: number;
}

export interface SelectOptions {
  maxItems: number;
  minRelevance: number;
  maxClickbait: number;
  duplicateThreshold: number;
}

export interface Selection {
  items: DigestItem[];
  stats: DigestStats;
}

type Scored = Candidate & { relevance: number; clickbait: number; headline: string };

function isScored(c: Candidate): c is Scored {
  return c.relevance !== null && c.clickbait !== null && c.headline !== null;
}

/**
 * 候補から配信する記事を選ぶ。
 * 1. ルールに当たった記事と、煽り度がしきい値を超えた記事を除外する
 * 2. 関心度の高い順（同点は新しい順）に並べる
 * 3. URL が同じ記事（正規化して比べる）と見出しが似ている記事は、先に来た記事にまとめる
 * 4. 関心度がしきい値以上のものを上から maxItems 件
 */
export function selectDigest(candidates: Candidate[], options: SelectOptions): Selection {
  let excluded = 0;
  const pool: Scored[] = [];
  for (const c of candidates) {
    if (c.blockedBy !== null) {
      excluded++;
      continue;
    }
    if (!isScored(c)) continue; // 採点に失敗した記事は次回に回す
    if (c.clickbait > options.maxClickbait) {
      excluded++;
      continue;
    }
    pool.push(c);
  }

  pool.sort((a, b) => b.relevance - a.relevance || b.publishedAt.getTime() - a.publishedAt.getTime());

  // まとめた記事の URL も持っておき、別のフィードから来た同じ記事を見つける
  const groups: { item: DigestItem; title: string; urls: Set<string> }[] = [];
  let merged = 0;
  for (const c of pool) {
    const url = normalizeUrl(c.url);
    const group = groups.find(
      (g) =>
        g.urls.has(url) ||
        similarity(g.item.headline, c.headline) >= options.duplicateThreshold ||
        similarity(g.title, c.title) >= options.duplicateThreshold,
    );
    if (group) {
      group.item.relatedEntryIds.push(c.entryId);
      group.urls.add(url);
      merged++;
      continue;
    }
    groups.push({
      item: {
        entryId: c.entryId,
        feedId: c.feedId,
        topic: c.topic ?? "other",
        headline: c.headline,
        summary: c.summary ?? "",
        source: c.source,
        relevance: c.relevance,
        relatedEntryIds: [],
      },
      title: c.title,
      urls: new Set([url]),
    });
  }

  const items = groups
    .map((g) => g.item)
    .filter((g) => g.relevance >= options.minRelevance)
    .slice(0, options.maxItems);
  return { items, stats: { collected: candidates.length, merged, excluded } };
}
