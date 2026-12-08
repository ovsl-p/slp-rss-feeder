import pg from "pg";
import type { Score } from "./scoring.js";
import type { Candidate } from "./select.js";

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
      `UPDATE entries SET relevance = $2, clickbait = $3, topic = $4, headline = $5, summary = $6,
         scored_at = now(), score_error = NULL
       WHERE entry_id = $1`,
      [entryId, score.relevance, score.clickbait, score.topic, score.headline, score.summary],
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
    }>(
      `SELECT entry_id, feed_id, title, url, source, published_at, blocked_by,
              relevance, clickbait, topic, headline, summary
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
    }));
  }

  /**
   * 配信を記録し、配信した記事（まとめた関連記事を含む）に印を付ける。
   * send は記録を書いたトランザクションの中で呼ぶ。送信に失敗したら記録を取り消すので、
   * 次回に同じ記事を送り直せる。送信の後に記録に失敗して二重に送ることも起きにくい。
   */
  async recordDigest(
    edition: string,
    entryIds: number[],
    itemCount: number,
    send: () => Promise<void>,
  ): Promise<number> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query<{ id: number }>(
        "INSERT INTO digests (edition, item_count) VALUES ($1, $2) RETURNING id",
        [edition, itemCount],
      );
      const digestId = rows[0]!.id;
      await client.query("UPDATE entries SET digest_id = $1 WHERE entry_id = ANY($2::bigint[])", [digestId, entryIds]);
      await send();
      await client.query("COMMIT");
      return digestId;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
