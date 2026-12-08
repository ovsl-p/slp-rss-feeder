import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { mapLimit } from "./concurrency.js";
import { discordTargetFrom, loadEnv, loadFeederConfig } from "./config.js";
import { FeederDb } from "./db.js";
import { buildDigestImage } from "./digest-image.js";
import { type Attachment, postToDiscord } from "./discord.js";
import { editionFor } from "./edition.js";
import { type FormatInput, formatDigest, formatLinks } from "./format.js";
import { ChatClient } from "./llm.js";
import { MinifluxClient } from "./miniflux.js";
import { loadFonts, renderPng } from "./render.js";
import { compileRules, matchBlockedTitle } from "./rules.js";
import { buildScoringMessages, parseScore } from "./scoring.js";
import { selectDigest } from "./select.js";
import { stripHtml, truncate } from "./text.js";

const DIGEST_TITLE = "Oversleep Times";

/**
 * 1回の起動で行う処理。
 * 1. Miniflux から前回以降の新着を取り、feeder DB に保存する（ルールに当たった記事は除外の印を付ける）
 * 2. まだ採点していない記事を LLM で採点する
 * 3. 配信していない記事から上位を選び、新聞風の画像と番号付きリンクを Discord に送る（掲載する記事がなければ送らない）
 * 4. 今回検討した記事に配信済みの印を付ける（採点に失敗した記事は次回に回す）
 */
async function run(options: { dryRun: boolean; imageOut?: string }): Promise<void> {
  const env = loadEnv();
  const discord = discordTargetFrom(env);
  const config = await loadFeederConfig(env.FEEDER_CONFIG);
  const now = new Date();
  const lookbackStart = new Date(now.getTime() - config.digest.lookbackHours * 3600_000);

  const db = new FeederDb(env.FEEDER_DATABASE_URL);
  try {
    await db.migrate();

    // 1. 新着の取得
    const miniflux = new MinifluxClient(env.MINIFLUX_API_URL, env.MINIFLUX_API_KEY);
    const latest = await db.latestEntryId();
    const fetched = await miniflux.fetchEntries(
      latest === null ? { publishedAfter: lookbackStart } : { afterEntryId: latest },
    );
    const rules = compileRules(config.rules.blockTitlePatterns);
    await db.insertEntries(
      fetched.map((e) => ({
        entryId: e.id,
        feedId: e.feedId,
        title: e.title,
        url: e.url,
        source: e.feedTitle,
        publishedAt: e.publishedAt,
        excerpt: truncate(stripHtml(e.content), 1200),
        blockedBy: matchBlockedTitle(e.title, rules),
      })),
    );
    log(`新着 ${fetched.length}件を取得`);

    // 2. 採点
    const llm = new ChatClient(env.LLM_BASE_URL, env.LLM_API_KEY, env.LLM_MODEL);
    const topicIds = config.topics.map((t) => t.id);
    const unscored = await db.unscoredEntries(lookbackStart);
    let failed = 0;
    await mapLimit(unscored, env.LLM_CONCURRENCY, async (entry) => {
      try {
        const reply = await llm.completeJson(buildScoringMessages(entry, config));
        await db.saveScore(entry.entryId, parseScore(reply, topicIds));
      } catch (error) {
        failed++;
        const message = error instanceof Error ? error.message : String(error);
        await db.saveScoreError(entry.entryId, message);
        log(`採点に失敗 entry=${entry.entryId}: ${message}`);
      }
    });
    log(`${unscored.length}件を採点（失敗 ${failed}件）`);

    // 3. 選定と送信
    const candidates = await db.candidates(lookbackStart);
    const selection = selectDigest(candidates, config.digest);
    const edition = editionFor(now);
    const formatInput: FormatInput = {
      title: DIGEST_TITLE,
      edition,
      items: selection.items,
      stats: selection.stats,
      topics: config.topics,
      minifluxBaseUrl: env.MINIFLUX_BASE_URL,
    };

    // 画像を作れたら、画像と番号付きリンクを送る。作れなければ要約入りのテキストだけを送る
    let image: Attachment | undefined;
    if (selection.items.length > 0 || options.dryRun) {
      try {
        const png = await renderPng(buildDigestImage(formatInput), await loadFonts(env.FONT_DIR));
        image = { filename: "digest.png", contentType: "image/png", data: png };
      } catch (error) {
        log(`画像の生成に失敗したため、テキストだけを送ります: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const message = image ? formatLinks(formatInput) : formatDigest(formatInput);

    if (options.dryRun) {
      console.log(`\n${message}\n`);
      if (image && options.imageOut) {
        await writeFile(options.imageOut, image.data);
        log(`画像を ${options.imageOut} に保存しました`);
      }
      log(`dry-run のため送信と記録をしません（${message.length}字${image ? "、画像あり" : ""}）`);
      return;
    }
    // 4. 送信と記録。送信は記録と同じトランザクションの中で行い、失敗したら記録を取り消す
    const handled = candidates
      .filter((c) => c.blockedBy !== null || c.relevance !== null)
      .map((c) => c.entryId);
    if (handled.length === 0) {
      log("検討した記事がないため送信しません");
      return;
    }
    if (selection.items.length > 0 && !discord) {
      throw new Error("Discord の送り先がありません。DISCORD_WEBHOOK_URL か DISCORD_BOT_TOKEN と DISCORD_CHANNEL_ID を設定してください");
    }
    const digestId = await db.recordDigest(edition.name, handled, selection.items.length, async () => {
      if (selection.items.length === 0) {
        log("掲載する記事がないため送信しません");
        return;
      }
      await postToDiscord(discord!, message, image);
    });
    log(`${edition.name}を記録（digest=${digestId}, 掲載 ${selection.items.length}件, 検討 ${handled.length}件）`);
  } finally {
    await db.close();
  }
}

function log(message: string): void {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

const { values } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
    /** dry-run のときに、ダイジェスト画像をこのパスに保存する */
    "image-out": { type: "string" },
  },
});

run({ dryRun: values["dry-run"] ?? false, imageOut: values["image-out"] }).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
