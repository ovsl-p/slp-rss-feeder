import pg from "pg";
import type { EditionName } from "./edition.js";
import type { FavoriteRow } from "./favorites.js";
import type { Score } from "./scoring.js";
import type { Candidate, DigestSlot, RecentItem } from "./select.js";

export interface NewEntry {
  entryId: number;
  feedId: number;
  title: string;
  url: string;
  source: string;
  publishedAt: Date;
  excerpt: string;
  blockedBy: string | null;
}

/** 配信に載せた記事。number は画像とリンク一覧の番号 */
export interface DigestEntry {
  number: number;
  entryId: number;
  feedId: number;
  slot: DigestSlot;
}

/** 送信したメッセージ。リアクションでのフィードバックを読むのに使う（Webhook では null） */
export interface SentMessages {
  channelId: string;
  messageId: string;
  /** 「いまいち」用のメッセージ。送れなかったときは null */
  dislikeMessageId: string | null;
}

export interface FeedbackTarget extends SentMessages {
  digestId: number;
}

/** フィードごとのフィードバックの集計 */
export interface FeedFeedback {
  feedId: number;
  source: string;
  likes: number;
  dislikes: number;
}

export interface UnscoredEntry {
  entryId: number;
  title: string;
  source: string;
  excerpt: string;
}

const MIGRATION = `
CREATE TABLE IF NOT EXISTS digests (
  id         serial PRIMARY KEY,
  edition    text NOT NULL,
  sent_at    timestamptz NOT NULL DEFAULT now(),
  item_count integer NOT NULL
);

CREATE TABLE IF NOT EXISTS entries (
  entry_id     bigint PRIMARY KEY,
  feed_id      bigint NOT NULL,
  title        text NOT NULL,
  url          text NOT NULL,
  source       text NOT NULL,
  published_at timestamptz NOT NULL,
  excerpt      text NOT NULL,
  fetched_at   timestamptz NOT NULL DEFAULT now(),
  blocked_by   text,
  relevance    smallint,
  clickbait    smallint,
  topic        text,
  headline     text,
  summary      text,
  scored_at    timestamptz,
  score_error  text,
  digest_id    integer REFERENCES digests(id)
);

CREATE INDEX IF NOT EXISTS entries_undigested_idx
  ON entries (published_at) WHERE digest_id IS NULL;

-- ひとこと枠（F8）で使う、関心とは別の記事の質
ALTER TABLE entries ADD COLUMN IF NOT EXISTS quality smallint;

-- フィードバック（F7）: 送信したメッセージと、載せた記事ごとの「良い／いまいち」
ALTER TABLE digests ADD COLUMN IF NOT EXISTS channel_id text;
ALTER TABLE digests ADD COLUMN IF NOT EXISTS message_id text;
ALTER TABLE digests ADD COLUMN IF NOT EXISTS dislike_message_id text;

CREATE TABLE IF NOT EXISTS digest_items (
  digest_id integer NOT NULL REFERENCES digests(id) ON DELETE CASCADE,
  number    smallint NOT NULL,
  entry_id  bigint NOT NULL,
  feed_id   bigint NOT NULL,
  slot      text NOT NULL,
  liked     boolean NOT NULL DEFAULT false,
  disliked  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (digest_id, number)
);

-- 「良い」が付いた記事に Miniflux のスターを付けた時刻。付け終えた記事は二度と触らない
-- （あとで Miniflux の画面でスターを外しても、付け直さない）
ALTER TABLE entries ADD COLUMN IF NOT EXISTS starred_at timestamptz;
`;

/** 採点結果と配信履歴を保存する feeder データベース。 */
export class FeederDb {
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 4 });
  }

  async migrate(): Promise<void> {
    await this.pool.query(MIGRATION);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  /** 保存済みの最新の Miniflux 記事 ID。まだなければ null。 */
  async latestEntryId(): Promise<number | null> {
    const { rows } = await this.pool.query<{ max: string | null }>("SELECT max(entry_id) AS max FROM entries");
    const max = rows[0]?.max;
    return max == null ? null : Number(max);
  }

  async insertEntries(entries: NewEntry[]): Promise<void> {
    for (const e of entries) {
      await this.pool.query(
        `INSERT INTO entries (entry_id, feed_id, title, url, source, published_at, excerpt, blocked_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (entry_id) DO NOTHING`,
        [e.entryId, e.feedId, e.title, e.url, e.source, e.publishedAt, e.excerpt, e.blockedBy],
      );
    }
  }

  /** ルールで除外されておらず、まだ採点していない配信前の記事。 */
  async unscoredEntries(publishedAfter: Date): Promise<UnscoredEntry[]> {
    const { rows } = await this.pool.query<{ entry_id: string; title: string; source: string; excerpt: string }>(
      `SELECT entry_id, title, source, excerpt FROM entries
       WHERE scored_at IS NULL AND blocked_by IS NULL AND digest_id IS NULL AND published_at > $1
       ORDER BY entry_id`,
      [publishedAfter],
    );
    return rows.map((r) => ({ entryId: Number(r.entry_id), title: r.title, source: r.source, excerpt: r.excerpt }));
  }

  async saveScore(entryId: number, score: Score): Promise<void> {
    await this.pool.query(
      `UPDATE entries SET relevance = $2, clickbait = $3, topic = $4, headline = $5, summary = $6, quality = $7,
         scored_at = now(), score_error = NULL
       WHERE entry_id = $1`,
      [entryId, score.relevance, score.clickbait, score.topic, score.headline, score.summary, score.quality],
    );
  }

  /** 採点に失敗した記事。scored_at は空のままにして、次回もう一度採点する。 */
  async saveScoreError(entryId: number, message: string): Promise<void> {
    await this.pool.query("UPDATE entries SET score_error = $2 WHERE entry_id = $1", [entryId, message.slice(0, 1000)]);
  }

  /** まだ配信していない、指定時刻より後に公開された記事。 */
  async candidates(publishedAfter: Date): Promise<Candidate[]> {
    const { rows } = await this.pool.query<{
      entry_id: string;
      feed_id: string;
      title: string;
      url: string;
      source: string;
      published_at: Date;
      blocked_by: string | null;
      relevance: number | null;
      clickbait: number | null;
      topic: string | null;
      headline: string | null;
      summary: string | null;
      quality: number | null;
    }>(
      `SELECT entry_id, feed_id, title, url, source, published_at, blocked_by,
              relevance, clickbait, topic, headline, summary, quality
       FROM entries
       WHERE digest_id IS NULL AND published_at > $1`,
      [publishedAfter],
    );
    return rows.map((r) => ({
      entryId: Number(r.entry_id),
      feedId: Number(r.feed_id),
      title: r.title,
      url: r.url,
      source: r.source,
      publishedAt: r.published_at,
      blockedBy: r.blocked_by,
      relevance: r.relevance,
      clickbait: r.clickbait,
      topic: r.topic,
      headline: r.headline,
      summary: r.summary,
      quality: r.quality,
    }));
  }

  /** 指定日数以内に配信した記事（画像とリンク一覧に載せた記事） */
  async recentItems(days: number): Promise<RecentItem[]> {
    const { rows } = await this.pool.query<{ entry_id: string; headline: string; title: string; url: string }>(
      `SELECT e.entry_id, e.headline, e.title, e.url
       FROM digest_items n
       JOIN digests d ON d.id = n.digest_id
       JOIN entries e ON e.entry_id = n.entry_id
       WHERE d.sent_at > now() - make_interval(days => $1) AND e.headline IS NOT NULL
       ORDER BY d.sent_at DESC, n.number`,
      [days],
    );
    return rows.map((r) => ({ entryId: Number(r.entry_id), headline: r.headline, title: r.title, url: r.url }));
  }

  /**
   * 配信を記録し、配信した記事（まとめた関連記事を含む）に印を付ける。
   * send は記録を書いたトランザクションの中で呼ぶ。送信に失敗したら記録を取り消すので、
   * 次回に同じ記事を送り直せる。送信の後に記録に失敗して二重に送ることも起きにくい。
   */
  async recordDigest(
    edition: string,
    entryIds: number[],
    items: DigestEntry[],
    send: () => Promise<SentMessages | null>,
  ): Promise<number> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query<{ id: number }>(
        "INSERT INTO digests (edition, item_count) VALUES ($1, $2) RETURNING id",
        [edition, items.length],
      );
      const digestId = rows[0]!.id;
      await client.query("UPDATE entries SET digest_id = $1 WHERE entry_id = ANY($2::bigint[])", [digestId, entryIds]);
      for (const item of items) {
        await client.query(
          "INSERT INTO digest_items (digest_id, number, entry_id, feed_id, slot) VALUES ($1, $2, $3, $4, $5)",
          [digestId, item.number, item.entryId, item.feedId, item.slot],
        );
      }
      const sent = await send();
      if (sent) {
        await client.query(
          "UPDATE digests SET channel_id = $2, message_id = $3, dislike_message_id = $4 WHERE id = $1",
          [digestId, sent.channelId, sent.messageId, sent.dislikeMessageId],
        );
      }
      await client.query("COMMIT");
      return digestId;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /** フィードバックを読み取る配信。指定日数以内に送った、メッセージ ID のあるもの */
  async feedbackTargets(days: number): Promise<FeedbackTarget[]> {
    const { rows } = await this.pool.query<{
      id: number;
      channel_id: string;
      message_id: string;
      dislike_message_id: string | null;
    }>(
      `SELECT id, channel_id, message_id, dislike_message_id FROM digests
       WHERE message_id IS NOT NULL AND sent_at > now() - make_interval(days => $1)
       ORDER BY id`,
      [days],
    );
    return rows.map((r) => ({
      digestId: r.id,
      channelId: r.channel_id,
      messageId: r.message_id,
      dislikeMessageId: r.dislike_message_id,
    }));
  }

  /** 配信の「良い／いまいち」を、今のリアクションの状態で上書きする（外したリアクションも反映される） */
  async saveFeedback(digestId: number, liked: number[], disliked: number[] | null): Promise<void> {
    await this.pool.query(
      `UPDATE digest_items SET liked = number = ANY($2::smallint[]),
         disliked = CASE WHEN $3::smallint[] IS NULL THEN disliked ELSE number = ANY($3::smallint[]) END
       WHERE digest_id = $1`,
      [digestId, liked, disliked],
    );
  }

  /** 「良い」が付いていて、まだ Miniflux のスターを付けていない記事の ID */
  async entriesToStar(): Promise<number[]> {
    const { rows } = await this.pool.query<{ entry_id: string }>(
      `SELECT DISTINCT di.entry_id FROM digest_items di
       JOIN entries e ON e.entry_id = di.entry_id
       WHERE di.liked AND e.starred_at IS NULL
       ORDER BY di.entry_id`,
    );
    return rows.map((r) => Number(r.entry_id));
  }

  /** スターを付け終えた印を付ける */
  async markStarred(entryId: number): Promise<void> {
    await this.pool.query("UPDATE entries SET starred_at = now() WHERE entry_id = $1", [entryId]);
  }

  /** 指定日数以内の配信について、フィードごとに「良い／いまいち」を数える */
  /** 「良い」が付いた記事。同じ記事が複数の配信に載っていたら、最初の配信を使う */
  async likedEntries(): Promise<FavoriteRow[]> {
    const { rows } = await this.pool.query<{
      entry_id: string;
      headline: string;
      summary: string | null;
      topic: string | null;
      source: string;
      url: string;
      edition: string;
      sent_at: Date;
      number: number;
    }>(
      `SELECT DISTINCT ON (e.entry_id) e.entry_id, e.headline, e.summary, e.topic, e.source, e.url,
              d.edition, d.sent_at, di.number
       FROM digest_items di
       JOIN digests d ON d.id = di.digest_id
       JOIN entries e ON e.entry_id = di.entry_id
       WHERE di.liked AND e.headline IS NOT NULL
       ORDER BY e.entry_id, d.sent_at`,
    );
    return rows.map((r) => ({
      entryId: Number(r.entry_id),
      headline: r.headline,
      summary: r.summary,
      topic: r.topic,
      source: r.source,
      url: r.url,
      edition: r.edition as EditionName,
      sentAt: r.sent_at,
      number: r.number,
    }));
  }

  async feedFeedback(days: number): Promise<FeedFeedback[]> {
    const { rows } = await this.pool.query<{ feed_id: string; source: string | null; likes: string; dislikes: string }>(
      `SELECT di.feed_id, max(e.source) AS source,
              count(*) FILTER (WHERE di.liked) AS likes,
              count(*) FILTER (WHERE di.disliked) AS dislikes
       FROM digest_items di
       JOIN digests d ON d.id = di.digest_id
       LEFT JOIN entries e ON e.entry_id = di.entry_id
       WHERE d.sent_at > now() - make_interval(days => $1)
       GROUP BY di.feed_id`,
      [days],
    );
    return rows.map((r) => ({
      feedId: Number(r.feed_id),
      source: r.source ?? "",
      likes: Number(r.likes),
      dislikes: Number(r.dislikes),
    }));
  }
}
