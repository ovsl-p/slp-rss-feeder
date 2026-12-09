import type { FeedFeedback } from "./db.js";

/** 番号のリアクションに使う絵文字。Discord の絵文字は 🔟 までなので、11番以降には付けない */
export const NUMBER_EMOJIS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];

/** count 件の記事に付ける番号の絵文字 */
export function numberEmojis(count: number): string[] {
  return NUMBER_EMOJIS.slice(0, Math.max(0, count));
}

/** Discord のメッセージに付いたリアクション（API の返す形の一部） */
export interface MessageReaction {
  emoji: { name: string | null };
  count: number;
  /** Bot 自身が付けたリアクションか */
  me: boolean;
}

/**
 * Bot 以外の誰かが付けた番号のリアクションを、番号（1〜10）の配列にする。
 * 自分（いま動いている Bot）が付けた分は me で分かる。
 * byOtherBot は、メッセージを送ったのが別の Bot のとき（Bot を切り替える前の配信）に true にする。
 * その Bot が付けておいた番号のリアクションも1つずつ引く
 */
export function reactedNumbers(reactions: readonly MessageReaction[], { byOtherBot = false } = {}): number[] {
  const numbers: number[] = [];
  for (const reaction of reactions) {
    const index = NUMBER_EMOJIS.indexOf(reaction.emoji.name ?? "");
    if (index === -1) continue;
    if (reaction.count - (reaction.me ? 1 : 0) - (byOtherBot ? 1 : 0) > 0) numbers.push(index + 1);
  }
  return numbers.sort((a, b) => a - b);
}

export interface WeightOptions {
  /** 「良い」1つあたり（「いまいち」は同じだけ引く）の重み */
  weightPerVote: number;
  /** 重みの絶対値の上限 */
  maxWeight: number;
}

/** フィードごとの重み。（良い − いまいち）× weightPerVote を ±maxWeight に収める */
export function feedWeights(stats: readonly FeedFeedback[], options: WeightOptions): Map<number, number> {
  const weights = new Map<number, number>();
  for (const s of stats) {
    const raw = (s.likes - s.dislikes) * options.weightPerVote;
    const weight = Math.max(-options.maxWeight, Math.min(options.maxWeight, raw));
    if (weight !== 0) weights.set(s.feedId, weight);
  }
  return weights;
}

/** 「良い」が多いソース名。良い − いまいち が正のものを多い順に limit 件 */
export function favoriteSources(stats: readonly FeedFeedback[], limit = 2): string[] {
  return stats
    .filter((s) => s.likes - s.dislikes > 0 && s.source)
    .sort((a, b) => b.likes - b.dislikes - (a.likes - a.dislikes) || b.likes - a.likes)
    .slice(0, limit)
    .map((s) => s.source);
}
