import { readFile } from "node:fs/promises";
import { z } from "zod";
import { DEFAULT_BLOCK_TITLE_PATTERNS, DEFAULT_BLOCK_URL_PATTERNS } from "./rules.js";

/** 空文字の環境変数（`KEY=` と書いただけのもの）は未設定として扱う。 */
function emptyAsUndefined<T extends z.ZodType>(schema: T) {
  return z.preprocess((v) => (v === "" ? undefined : v), schema);
}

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
  DISCORD_WEBHOOK_URL: emptyAsUndefined(z.url().optional()),
  DISCORD_BOT_TOKEN: emptyAsUndefined(z.string().optional()),
  DISCORD_CHANNEL_ID: emptyAsUndefined(z.string().regex(/^\d+$/, "数字のチャンネル ID を指定してください").optional()),
  FEEDER_CONFIG: z.string().default("./config.json"),
  /** ダイジェスト画像のフォントを置くディレクトリ（npm run fonts で取得する） */
  FONT_DIR: z.string().default("./fonts"),
});

export type Env = z.infer<typeof EnvSchema>;

const TopicSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]+$/),
  label: z.string().min(1),
  description: z.string().min(1),
});

/** 設定ファイル（話題・しきい値・ルール）。秘密情報は入れない。 */
export const FeederConfigSchema = z.object({
  /** ダイジェストの題字。画像とリンク一覧の見出しに使う */
  title: z.string().min(1).default("ovsl press"),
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
      /** 1つの話題から載せる本数の上限。空いた枠はほかの話題で埋める。省略すると上限なし */
      maxPerTopic: z.number().int().min(1).max(20).optional(),
      /** 話題ごとに最低限載せる本数。しきい値以上の記事がある話題だけが対象。省略すると0 */
      minPerTopic: z.number().int().min(0).max(5).optional(),
      /** 番号付きリンクの行き先。original は元記事、miniflux は Miniflux の記事ページ */
      links: z.enum(["original", "miniflux"]).default("original"),
    })
    .refine((d) => d.minPerTopic === undefined || d.maxPerTopic === undefined || d.minPerTopic <= d.maxPerTopic, {
      message: "digest.minPerTopic は digest.maxPerTopic 以下にしてください",
    })
    .prefault({}),
  /** 「良い／いまいち」のリアクション（Bot で送るときだけ使える） */
  feedback: z
    .object({
      enabled: z.boolean().default(true),
      /** この日数以内に送った配信のリアクションを、起動のたびに読み直す */
      collectDays: z.number().int().min(1).max(30).default(7),
      /** この日数以内のフィードバックから、フィードごとの重みを計算する */
      windowDays: z.number().int().min(1).max(365).default(30),
      /** 「良い」1つで関心度に足す重み（「いまいち」は同じだけ引く） */
      weightPerVote: z.number().min(0).max(5).default(0.5),
      /** 重みの絶対値の上限 */
      maxWeight: z.number().min(0).max(10).default(2),
      /** 「良い」が付いた記事に Miniflux のスターを付けるか */
      starLiked: z.boolean().default(true),
    })
    .prefault({}),
  /** ひとこと枠: 関心度がしきい値に届かない記事から、質の高い1本を最後に混ぜる */
  wildcard: z
    .object({
      enabled: z.boolean().default(true),
      /** これ以上の質（0〜10）の記事だけを候補にする */
      minQuality: z.number().int().min(0).max(10).default(7),
    })
    .prefault({}),
  /** ソース名の短い呼び名。キーは Miniflux のフィード名。画像とテキストの表示にだけ使う */
  sourceNames: z.record(z.string(), z.string().min(1)).default({}),
  /** 既出の話題: 直近に配信した出来事と同じ記事を外し、続報は「続報」として載せる */
  repeat: z
    .object({
      enabled: z.boolean().default(true),
      /** この日数以内に配信した記事と比べる */
      recentDays: z.number().int().min(1).max(14).default(3),
      /** LLM で同じ出来事かと続報かを判定する。false なら URL と見出しの類似度だけで外す */
      llm: z.boolean().default(true),
    })
    .prefault({}),
  /** 「良い」が付いた記事の一覧ページ。Bot で送るときだけ作る */
  favorites: z
    .object({
      enabled: z.boolean().default(true),
      /** 書き出す HTML ファイル。Tailscale Serve などでこのファイルを配信する */
      outputPath: z.string().min(1).default("public/favorites/index.html"),
    })
    .prefault({}),
  rules: z
    .object({
      /** タイトルがこの正規表現に当たる記事は、採点せずに除外する */
      blockTitlePatterns: z.array(z.string()).default(DEFAULT_BLOCK_TITLE_PATTERNS),
      /** 元記事の URL がこの正規表現に当たる記事は、採点せずに除外する（既定は SNS の投稿） */
      blockUrlPatterns: z.array(z.string()).default(DEFAULT_BLOCK_URL_PATTERNS),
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

/** Discord の送り先。Webhook か、Bot として指定チャンネルに投稿するか。 */
export type DiscordTarget =
  | { kind: "webhook"; url: string }
  | { kind: "bot"; token: string; channelId: string };

/**
 * 環境変数から Discord の送り先を決める。何も設定されていなければ null。
 * Webhook と Bot の両方が設定されている場合や、Bot の設定が片方だけの場合は例外にする。
 */
export function discordTargetFrom(env: Pick<Env, "DISCORD_WEBHOOK_URL" | "DISCORD_BOT_TOKEN" | "DISCORD_CHANNEL_ID">): DiscordTarget | null {
  const { DISCORD_WEBHOOK_URL: url, DISCORD_BOT_TOKEN: token, DISCORD_CHANNEL_ID: channelId } = env;
  const usesBot = token !== undefined || channelId !== undefined;
  if (url && usesBot) {
    throw new Error("DISCORD_WEBHOOK_URL と DISCORD_BOT_TOKEN / DISCORD_CHANNEL_ID は、どちらか一方だけを設定してください");
  }
  if (usesBot) {
    if (!token || !channelId) throw new Error("Bot で投稿するには DISCORD_BOT_TOKEN と DISCORD_CHANNEL_ID の両方が必要です");
    return { kind: "bot", token, channelId };
  }
  return url ? { kind: "webhook", url } : null;
}

export async function loadFeederConfig(path: string): Promise<FeederConfig> {
  const raw = JSON.parse(await readFile(path, "utf8")) as unknown;
  const result = FeederConfigSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`設定ファイル ${path} が不正です:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
