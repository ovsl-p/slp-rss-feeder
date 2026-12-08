import { z } from "zod";
import type { FeederConfig } from "./config.js";
import { truncate } from "./text.js";

export interface ScoringInput {
  title: string;
  source: string;
  excerpt: string;
}

export interface Score {
  relevance: number;
  clickbait: number;
  /** 返答に含まれていなければ null（ひとこと枠の候補にならないだけ） */
  quality: number | null;
  topic: string;
  headline: string;
  summary: string;
}

export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

/** 採点を頼むプロンプト。JSON だけを返させる。 */
export function buildScoringMessages(input: ScoringInput, config: FeederConfig): ChatMessage[] {
  const topics = config.topics.map((t) => `- ${t.id}: ${t.label}（${t.description}）`).join("\n");
  const system = [
    "あなたはニュースとブログ記事の編集者です。読者の関心に照らして記事を採点し、中立な見出しと要約を作ります。",
    "",
    "## 読者の関心",
    config.interests,
    "",
    "## 話題の分類",
    topics,
    "- other: どれにも当てはまらない",
    "",
    "## 採点の基準",
    "- relevance（0〜10）: 読者の関心にどれだけ合うか。一次情報や具体的な技術内容は高く、薄い紹介記事は低くする",
    "- quality（0〜10）: 読者の関心とは切り離した、記事そのものの読む価値。独自の調査や知見、深い解説、多くの人に役立つ発表は高く、薄い紹介や宣伝は低くする",
    "- clickbait（0〜10）: 見出しの煽りの強さ。誇張、感情を煽る表現、中身を隠して気を引く書き方ほど高い。本文が見出しの期待に応えていない場合も高くする",
    "- topic: 上の分類の id を1つ",
    "- headline: 記事の中身を事実だけで表す日本語の見出し。40字以内。煽り表現、感嘆符、疑問形で引っぱる書き方は使わない",
    "- summary: 何が書かれていて、読むと何がわかるかを日本語で80字以内",
    "",
    '次の形式の JSON だけを返してください: {"relevance": 0, "quality": 0, "clickbait": 0, "topic": "other", "headline": "", "summary": ""}',
  ].join("\n");
  const user = [
    `タイトル: ${input.title}`,
    `ソース: ${input.source}`,
    `本文の抜粋: ${truncate(input.excerpt, 800) || "（本文なし）"}`,
  ].join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

const clampScore = z.coerce
  .number()
  .transform((n) => Math.min(10, Math.max(0, Math.round(n))));

const RawScoreSchema = z.object({
  relevance: clampScore,
  quality: clampScore.optional(),
  clickbait: clampScore,
  topic: z.string().default("other"),
  headline: z.string().min(1),
  summary: z.string().default(""),
});

/** LLM の返答を検証して Score にする。不正なら例外。 */
export function parseScore(text: string, topicIds: string[]): Score {
  const json = JSON.parse(extractJson(text)) as unknown;
  const raw = RawScoreSchema.parse(json);
  return {
    relevance: raw.relevance,
    quality: raw.quality ?? null,
    clickbait: raw.clickbait,
    topic: topicIds.includes(raw.topic) ? raw.topic : "other",
    headline: truncate(raw.headline.trim(), 60),
    summary: truncate(raw.summary.trim(), 120),
  };
}

/** コードブロックで囲まれて返ってきた場合にも JSON 部分を取り出す。 */
function extractJson(text: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  if (fenced?.[1]) return fenced[1];
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}
