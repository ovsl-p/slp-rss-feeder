import { readFile } from "node:fs/promises";
import { z } from "zod";
import { DEFAULT_BLOCK_TITLE_PATTERNS } from "./rules.js";

/** 環境変数（秘密情報や接続先）。 */
const EnvSchema = z.object({
  MINIFLUX_API_URL: z.url(),
  MINIFLUX_API_KEY: z.string().min(1),
  MINIFLUX_BASE_URL: z.url(),
  FEEDER_DATABASE_URL: z.string().min(1),
  LLM_BASE_URL: z.url(),
  LLM_API_KEY: z.string().min(1),
  LLM_MODEL: z.string().min(1),
  LLM_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(4),
  DISCORD_WEBHOOK_URL: z.url().optional(),
  FEEDER_CONFIG: z.string().default("./config.json"),
});

export type Env = z.infer<typeof EnvSchema>;

const TopicSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]+$/),
  label: z.string().min(1),
  description: z.string().min(1),
});

/** 設定ファイル（話題・しきい値・ルール）。秘密情報は入れない。 */
export const FeederConfigSchema = z.object({
  /** 採点の基準にする、自分の関心の説明 */
  interests: z.string().min(1),
  /** ダイジェストで記事を分ける話題。この順に並ぶ */
  topics: z.array(TopicSchema).min(1),
  digest: z
    .object({
      maxItems: z.number().int().min(1).max(20).default(8),
      minRelevance: z.number().int().min(0).max(10).default(5),
      maxClickbait: z.number().int().min(0).max(10).default(4),
      /** この時間より前に公開された記事は配信しない */
      lookbackHours: z.number().int().min(1).max(168).default(24),
      /** 見出しの類似度がこの値以上なら同じ話題としてまとめる（0〜1） */
      duplicateThreshold: z.number().min(0).max(1).default(0.5),
    })
    .prefault({}),
  rules: z
    .object({
      /** タイトルがこの正規表現に当たる記事は、採点せずに除外する */
      blockTitlePatterns: z.array(z.string()).default(DEFAULT_BLOCK_TITLE_PATTERNS),
    })
    .prefault({}),
});

export type FeederConfig = z.infer<typeof FeederConfigSchema>;
export type Topic = z.infer<typeof TopicSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`環境変数が不正です:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export async function loadFeederConfig(path: string): Promise<FeederConfig> {
  const raw = JSON.parse(await readFile(path, "utf8")) as unknown;
  const result = FeederConfigSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`設定ファイル ${path} が不正です:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
