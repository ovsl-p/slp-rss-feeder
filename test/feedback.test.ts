import { describe, expect, it } from "vitest";
import { favoriteSources, feedWeights, numberEmojis, reactedNumbers } from "../src/feedback.js";

describe("numberEmojis", () => {
  it("件数分の番号の絵文字を返し、10件を超える分は付けない", () => {
    expect(numberEmojis(3)).toEqual(["1️⃣", "2️⃣", "3️⃣"]);
    expect(numberEmojis(12)).toHaveLength(10);
    expect(numberEmojis(0)).toEqual([]);
  });
});

describe("reactedNumbers", () => {
  it("Bot 自身のリアクションを除いて、誰かが押した番号を返す", () => {
    expect(
      reactedNumbers([
        { emoji: { name: "1️⃣" }, count: 1, me: true }, // Bot だけ
        { emoji: { name: "2️⃣" }, count: 2, me: true }, // Bot と利用者
        { emoji: { name: "🔟" }, count: 1, me: false }, // 利用者だけ
        { emoji: { name: "👍" }, count: 3, me: false }, // 番号以外は無視
      ]),
    ).toEqual([2, 10]);
  });

  it("別の Bot が送ったメッセージでは、その Bot が付けておいた分も引く", () => {
    expect(
      reactedNumbers(
        [
          { emoji: { name: "1️⃣" }, count: 1, me: false }, // 前の Bot だけ
          { emoji: { name: "2️⃣" }, count: 2, me: false }, // 前の Bot と利用者
        ],
        { byOtherBot: true },
      ),
    ).toEqual([2]);
  });
});

describe("feedWeights", () => {
  const stats = [
    { feedId: 1, source: "A", likes: 3, dislikes: 0 },
    { feedId: 2, source: "B", likes: 0, dislikes: 10 },
    { feedId: 3, source: "C", likes: 1, dislikes: 1 },
  ];

  it("（良い − いまいち）× 重みを、上限の範囲に収める", () => {
    const weights = feedWeights(stats, { weightPerVote: 0.5, maxWeight: 2 });
    expect(weights.get(1)).toBe(1.5);
    expect(weights.get(2)).toBe(-2);
    expect(weights.has(3)).toBe(false);
  });

  it("「良い」が多いソースを多い順に返す", () => {
    expect(favoriteSources([...stats, { feedId: 4, source: "D", likes: 5, dislikes: 1 }])).toEqual(["D", "A"]);
  });
});
