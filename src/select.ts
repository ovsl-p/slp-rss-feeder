import { similarity } from "./text.js";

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
 * 3. 見出しが似ている記事は、先に来た記事にまとめる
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

  const groups: DigestItem[] = [];
  let merged = 0;
  for (const c of pool) {
    const group = groups.find(
      (g) =>
        similarity(g.headline, c.headline) >= options.duplicateThreshold ||
        similarity(titleOf(g, pool), c.title) >= options.duplicateThreshold,
    );
    if (group) {
      group.relatedEntryIds.push(c.entryId);
      merged++;
      continue;
    }
    groups.push({
      entryId: c.entryId,
      feedId: c.feedId,
      topic: c.topic ?? "other",
      headline: c.headline,
      summary: c.summary ?? "",
      source: c.source,
      relevance: c.relevance,
      relatedEntryIds: [],
    });
  }

  const items = groups.filter((g) => g.relevance >= options.minRelevance).slice(0, options.maxItems);
  return { items, stats: { collected: candidates.length, merged, excluded } };
}

function titleOf(item: DigestItem, pool: Scored[]): string {
  return pool.find((c) => c.entryId === item.entryId)?.title ?? item.headline;
}
