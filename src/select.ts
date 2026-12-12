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
  /** 関心とは別の、一般に読む価値（0〜10）。この項目ができる前に採点した記事は null */
  quality: number | null;
}

/** main: 関心度で選んだ記事、wildcard: 関心の外から質の高さで選んだ「ひとこと枠」 */
export type DigestSlot = "main" | "wildcard";

export interface DigestItem {
  entryId: number;
  feedId: number;
  topic: string;
  headline: string;
  summary: string;
  source: string;
  relevance: number;
  quality: number | null;
  slot: DigestSlot;
  /** 同じ話題としてまとめた記事の ID */
  relatedEntryIds: number[];
  /** 直近に配信した出来事の続報か */
  followUp?: boolean;
  /** 元記事の URL */
  url: string;
}

/** 直近に配信した記事。既出の話題を見つけるのに使う */
export interface RecentItem {
  entryId: number;
  headline: string;
  title: string;
  url: string;
}

/**
 * LLM による既出の判定（repeat.ts）。
 * new: 新しい出来事、repeat: 直近に配信した出来事と同じ（followUp なら続報）、
 * sameAs: 今回の候補のうち、上に並ぶ記事と同じ出来事
 */
export type RepeatJudgment =
  | { kind: "new" }
  | { kind: "repeat"; followUp: boolean }
  | { kind: "sameAs"; entryId: number };

export interface DigestStats {
  /** 候補になった記事の数 */
  collected: number;
  /** 同じ話題としてまとめた記事の数 */
  merged: number;
  /** ルールまたは煽り度で除外した記事の数 */
  excluded: number;
  /** 直近に配信した話題と同じとして除外した記事の数 */
  repeated: number;
}

export interface SelectOptions {
  maxItems: number;
  minRelevance: number;
  maxClickbait: number;
  duplicateThreshold: number;
  /**
   * 1つの話題から載せる本数の上限。上限で空いた枠は、ほかの話題で埋める。
   * ほかの話題の記事が足りないときは、上限を超えた記事で埋める。未指定なら上限なし
   */
  maxPerTopic?: number;
  /**
   * 話題ごとに最低限載せる本数。しきい値以上の記事がある話題からは、関心度が低めでもこの本数までは先に選ぶ。
   * 「other」（どの話題にも当てはまらない記事）は対象外。未指定なら0
   */
  minPerTopic?: number;
  /** フィードごとの重み。関心度に足してから並べる（フィードバックから計算する） */
  feedWeights?: ReadonlyMap<number, number>;
  /** ひとこと枠。関心度がしきい値に届かない記事から、質が minQuality 以上で最も高い1本を最後に加える */
  wildcard?: { enabled: boolean; minQuality: number };
  /**
   * 直近に配信した記事。URL が同じ記事は外す。見出しかタイトルが似ている記事は、
   * judgments で判定されていなければ外す（LLM の判定が使えないときの代わり）
   */
  recent?: readonly RecentItem[];
  /** LLM による既出の判定。記事 ID ごと */
  judgments?: ReadonlyMap<number, RepeatJudgment>;
}

export interface Selection {
  items: DigestItem[];
  stats: DigestStats;
  /** LLM に既出かを判定してもらう候補。関心度の高い順に maxItems の2倍までと、ひとこと枠の候補 */
  toJudge: DigestItem[];
}

type Scored = Candidate & { relevance: number; clickbait: number; headline: string };

function isScored(c: Candidate): c is Scored {
  return c.relevance !== null && c.clickbait !== null && c.headline !== null;
}

/**
 * 候補から配信する記事を選ぶ。
 * 1. ルールに当たった記事と、煽り度がしきい値を超えた記事を除外する
 * 2. 関心度にフィードの重みを足した値の高い順（同点は新しい順）に並べる
 * 3. URL が同じ記事（正規化して比べる）と見出しが似ている記事は、先に来た記事にまとめる
 * 4. 重みを足した関心度がしきい値以上のものを上から maxItems 件
 * 5. ひとこと枠が有効なら、しきい値に届かなかった記事から質の最も高い1本を最後に加える（合計は maxItems 件まで）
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

  const scoreOf = (c: { relevance: number; feedId: number }) => c.relevance + (options.feedWeights?.get(c.feedId) ?? 0);
  pool.sort((a, b) => scoreOf(b) - scoreOf(a) || b.publishedAt.getTime() - a.publishedAt.getTime());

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
        quality: c.quality,
        slot: "main",
        relatedEntryIds: [],
        url: c.url,
      },
      title: c.title,
      urls: new Set([url]),
    });
  }

  // 既出の話題を外す
  const recent = options.recent ?? [];
  const recentUrls = new Set(recent.map((r) => normalizeUrl(r.url)));
  const looksRepeated = (g: (typeof groups)[number]) =>
    recent.some(
      (r) =>
        similarity(r.headline, g.item.headline) >= options.duplicateThreshold ||
        similarity(r.title, g.title) >= options.duplicateThreshold,
    );
  let repeated = 0;
  const removed = new Set<number>();
  const kept: { item: DigestItem; unconfirmed: boolean }[] = [];
  for (const g of groups) {
    const judgment = options.judgments?.get(g.item.entryId);
    const target = judgment?.kind === "sameAs" ? kept.find((k) => k.item.entryId === judgment.entryId) : undefined;
    if (
      [...g.urls].some((url) => recentUrls.has(url)) ||
      (judgment?.kind === "repeat" && !judgment.followUp) ||
      (judgment?.kind === "sameAs" && removed.has(judgment.entryId))
    ) {
      repeated++;
      removed.add(g.item.entryId);
      continue;
    }
    if (target) {
      target.item.relatedEntryIds.push(g.item.entryId, ...g.item.relatedEntryIds);
      merged++;
      continue;
    }
    if (judgment?.kind === "repeat") g.item.followUp = true;
    kept.push({ item: g.item, unconfirmed: judgment === undefined && looksRepeated(g) });
  }

  // LLM に判定してもらう候補は、似ている記事も含めて選ぶ。載せる記事からは、判定のない似ている記事を外す
  const all = kept.map((k) => k.item);
  const usable = kept.filter((k) => !k.unconfirmed).map((k) => k.item);
  repeated += kept.length - usable.length;
  const toJudgeWildcard = pickWildcard(
    all.filter((g) => scoreOf(g) < options.minRelevance),
    options,
  );
  const toJudge = [
    ...all.filter((g) => scoreOf(g) >= options.minRelevance).slice(0, options.maxItems * 2),
    ...(toJudgeWildcard ? [toJudgeWildcard] : []),
  ];

  const qualified = usable.filter((g) => scoreOf(g) >= options.minRelevance);
  const wildcard = pickWildcard(
    usable.filter((g) => scoreOf(g) < options.minRelevance),
    options,
  );
  const items =
    wildcard && qualified.length > 0 && options.maxItems >= 2
      ? [...pickMain(qualified, options.maxItems - 1, options), { ...wildcard, slot: "wildcard" as const }]
      : pickMain(qualified, options.maxItems, options);
  return { items, stats: { collected: candidates.length, merged, excluded, repeated }, toJudge };
}

/**
 * 関心度の高い順に並んだ sorted から count 本を選ぶ。選んだ記事は元の並び順で返す。
 * 1. 各話題から minPerTopic 本ずつ、関心度の高い記事を先に選ぶ
 * 2. 残りの枠を上から埋める。同じ話題は maxPerTopic 本まで
 * 3. それでも count 本に届かなければ、上限で外した記事を上から足す
 */
function pickMain(
  sorted: DigestItem[],
  count: number,
  { minPerTopic = 0, maxPerTopic }: Pick<SelectOptions, "minPerTopic" | "maxPerTopic">,
): DigestItem[] {
  const perTopic = new Map<string, number>();
  const picked = new Set<DigestItem>();
  const take = (item: DigestItem) => {
    picked.add(item);
    perTopic.set(item.topic, (perTopic.get(item.topic) ?? 0) + 1);
  };
  for (const item of sorted) {
    if (picked.size >= count) break;
    if (item.topic !== "other" && (perTopic.get(item.topic) ?? 0) < minPerTopic) take(item);
  }
  for (const item of sorted) {
    if (picked.size >= count) break;
    if (picked.has(item)) continue;
    if (maxPerTopic !== undefined && (perTopic.get(item.topic) ?? 0) >= maxPerTopic) continue;
    take(item);
  }
  for (const item of sorted) {
    if (picked.size >= count) break;
    if (!picked.has(item)) take(item);
  }
  return sorted.filter((item) => picked.has(item));
}

/** ひとこと枠の1本。質が minQuality 以上で最も高い記事（同点は関心度の高い方）。なければ null */
function pickWildcard(rest: DigestItem[], options: SelectOptions): DigestItem | null {
  if (!options.wildcard?.enabled) return null;
  const minQuality = options.wildcard.minQuality;
  let best: DigestItem | null = null;
  for (const item of rest) {
    if (item.quality === null || item.quality < minQuality) continue;
    if (!best || item.quality > best.quality! || (item.quality === best.quality && item.relevance > best.relevance)) {
      best = item;
    }
  }
  return best;
}
