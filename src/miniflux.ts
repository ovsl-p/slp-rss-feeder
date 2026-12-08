import { z } from "zod";

const EntrySchema = z.object({
  id: z.number().int(),
  feed_id: z.number().int(),
  title: z.string(),
  url: z.string(),
  content: z.string().default(""),
  published_at: z.string(),
  feed: z.object({ title: z.string() }).loose(),
});

const EntriesResponseSchema = z.object({
  total: z.number().int(),
  entries: z.array(EntrySchema.loose()).nullable().transform((v) => v ?? []),
});

export interface MinifluxEntry {
  id: number;
  feedId: number;
  title: string;
  url: string;
  content: string;
  publishedAt: Date;
  feedTitle: string;
}

export interface FetchEntriesOptions {
  /** この ID より新しい記事だけ取る（前回の続きから取るとき） */
  afterEntryId?: number;
  /** この時刻より後に公開された記事だけ取る（初回） */
  publishedAfter?: Date;
  pageSize?: number;
  /** 1回の起動で取る最大件数 */
  maxEntries?: number;
}

export class MinifluxClient {
  constructor(
    private readonly apiUrl: string,
    private readonly apiKey: string,
  ) {}

  /** 新着記事を ID の昇順で取る。 */
  async fetchEntries(options: FetchEntriesOptions): Promise<MinifluxEntry[]> {
    const pageSize = options.pageSize ?? 100;
    const maxEntries = options.maxEntries ?? 1000;
    const result: MinifluxEntry[] = [];
    let afterEntryId = options.afterEntryId;

    while (result.length < maxEntries) {
      const params = new URLSearchParams({
        order: "id",
        direction: "asc",
        limit: String(pageSize),
      });
      if (afterEntryId !== undefined) params.set("after_entry_id", String(afterEntryId));
      // 2ページ目以降も公開日時の条件を残す（外すと古い記事まで取ってしまう）
      if (options.publishedAfter) {
        params.set("after", String(Math.floor(options.publishedAfter.getTime() / 1000)));
      }

      const page = await this.get(`/v1/entries?${params}`, EntriesResponseSchema);
      for (const e of page.entries) {
        result.push({
          id: e.id,
          feedId: e.feed_id,
          title: e.title,
          url: e.url,
          content: e.content,
          publishedAt: new Date(e.published_at),
          feedTitle: e.feed.title,
        });
      }
      const last = page.entries.at(-1);
      if (!last || page.entries.length < pageSize) break;
      afterEntryId = last.id;
    }
    return result.slice(0, maxEntries);
  }

  private async get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const url = `${this.apiUrl.replace(/\/+$/, "")}${path}`;
    const res = await fetch(url, {
      headers: { "X-Auth-Token": this.apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      throw new Error(`Miniflux API ${res.status} ${res.statusText}: ${await res.text()}`);
    }
    return schema.parse(await res.json());
  }
}
