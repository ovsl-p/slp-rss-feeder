import { z } from "zod";
import type { ChatMessage } from "./scoring.js";
import type { RepeatJudgment } from "./select.js";

/**
 * 既出の判定。直近に配信した記事と今回の候補を LLM に渡し、
 * 同じ出来事を扱う記事と、続報（新しい事実が中心の記事）を見分けてもらう。
 */
export interface RepeatCheckInput {
  /** 直近に配信した記事の見出し */
  recent: { headline: string }[];
  /** 今回の候補。関心度の高い順 */
  candidates: { entryId: number; headline: string; summary: string }[];
}

export function buildRepeatMessages(input: RepeatCheckInput): ChatMessage[] {
  const system = [
    "あなたはニュースの編集者です。「配信済みの記事」と「今回の候補」を比べ、同じ出来事を扱う記事を見つけます。",
    "",
    "## 判定の基準",
    "- 同じ出来事: 同じ発表、同じ事件、同じリリースを扱う記事。言い回しやソースが違っても同じ出来事なら同じとする",
    "- 同じ会社や同じ技術を扱うだけで、出来事が違うなら別の記事とする",
    "- sameAs: 候補と同じ出来事を扱う記事の id。配信済みの記事（r で始まる id）か、その候補より上に並ぶ候補（c で始まる id）。なければ null",
    "- followUp: sameAs が配信済みの記事のときだけ判定する。配信済みの記事にない新しい事実（原因、影響の範囲、対応策、続く発表など）が中心なら true。同じ事実の言い換えや別ソースの報道なら false",
    "",
    '次の形式の JSON だけを返してください: {"results": [{"id": "c1", "sameAs": null, "followUp": false}]}',
    "results には、すべての候補を1つずつ入れてください。",
  ].join("\n");
  const user = [
    "## 配信済みの記事",
    ...(input.recent.length > 0 ? input.recent.map((r, i) => `r${i + 1}: ${r.headline}`) : ["（なし）"]),
    "",
    "## 今回の候補（上から関心度の高い順）",
    ...input.candidates.map((c, i) => `c${i + 1}: ${c.headline}${c.summary ? ` ／ ${c.summary}` : ""}`),
  ].join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

const RepeatResultSchema = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      sameAs: z.string().nullable().optional(),
      followUp: z.boolean().optional(),
    }),
  ),
});

/**
 * LLM の返事を、候補の記事 ID ごとの判定にする。
 * 存在しない id や、自分より下に並ぶ候補を指す sameAs は「同じ出来事なし」として扱う。
 * 返事に入っていない候補は判定なし（Map に入れない）
 */
export function parseRepeatResult(text: string, input: RepeatCheckInput): Map<number, RepeatJudgment> {
  const parsed = RepeatResultSchema.parse(JSON.parse(text));
  const judgments = new Map<number, RepeatJudgment>();
  for (const result of parsed.results) {
    const index = idIndex(result.id, "c", input.candidates.length);
    if (index === null) continue;
    const entryId = input.candidates[index]!.entryId;
    const sameAs = result.sameAs ?? null;
    const recentIndex = sameAs === null ? null : idIndex(sameAs, "r", input.recent.length);
    const candidateIndex = sameAs === null ? null : idIndex(sameAs, "c", input.candidates.length);
    if (recentIndex !== null) {
      judgments.set(entryId, { kind: "repeat", followUp: result.followUp === true });
    } else if (candidateIndex !== null && candidateIndex < index) {
      judgments.set(entryId, { kind: "sameAs", entryId: input.candidates[candidateIndex]!.entryId });
    } else {
      judgments.set(entryId, { kind: "new" });
    }
  }
  return judgments;
}

/** 「c3」のような id を0始まりの番号にする。形が違うか範囲の外なら null */
function idIndex(id: string, prefix: "r" | "c", length: number): number | null {
  const match = new RegExp(`^${prefix}(\\d+)$`).exec(id.trim());
  if (!match) return null;
  const index = Number(match[1]) - 1;
  return index >= 0 && index < length ? index : null;
}
