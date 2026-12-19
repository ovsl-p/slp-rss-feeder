import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { mapLimit } from "./concurrency.js";
import { discordTargetFrom, loadEnv, loadFeederConfig } from "./config.js";
import { type DigestEntry, FeederDb, type SentMessages } from "./db.js";
import { buildDigestImage } from "./digest-image.js";
import {
  type Attachment,
  addReactions,
  type BotTarget,
  fetchBotUserId,
  fetchReactions,
  type PostedMessage,
  postToDiscord,
  type ReactedMessage,
} from "./discord.js";
import { editionFor } from "./edition.js";
import { renderFavoritesPage } from "./favorites.js";
import { favoriteSources, feedWeights, NUMBER_EMOJIS, numberEmojis, reactedNumbers } from "./feedback.js";
import { DISLIKE_PROMPT, type FormatInput, formatAltText, formatDigest, formatEmpty, formatLinks, orderItems } from "./format.js";
import { ChatClient } from "./llm.js";
import { MinifluxClient, type StarResult } from "./miniflux.js";
import { loadFonts, renderPng } from "./render.js";
import { buildRepeatMessages, parseRepeatResult, type RepeatCheckInput } from "./repeat.js";
import { compileRules, matchBlockedTitle, matchBlockedUrl } from "./rules.js";
import { buildScoringMessages, parseScore } from "./scoring.js";
import { selectDigest } from "./select.js";
import { stripHtml, truncate } from "./text.js";


/**
 * 1回の起動で行う処理。
 * 1. Miniflux から前回以降の新着を取り、feeder DB に保存する（タイトルや URL がルールに当たった記事は除外の印を付ける）
 * 2. まだ採点していない記事を LLM で採点する
 * 3. 過去の配信に付いた「良い／いまいち」のリアクションを読み、フィードごとの重みを計算する。
 *    「良い」が付いた記事には Miniflux のスターを付け、一覧ページ（お気に入り）を書き出す
 * 4. 配信していない記事から上位とひとこと枠を選び、新聞風の画像と番号付きリンクを Discord に送る（掲載する記事がなければ送らない）
 *    Bot で送るときは、番号のリアクションを付けてフィードバックを受け付ける
 * 5. 今回検討した記事に配信済みの印を付ける（採点に失敗した記事は次回に回す）
 */
async function run(options: { dryRun: boolean; imageOut?: string; favoritesOut?: string }): Promise<void> {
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
    // 前回より後に Miniflux に入った記事のうち、公開が lookbackHours 以内のものだけを取る。
    // フィードを追加した直後に入る過去の記事は配信の対象外なので、取り込まない
    const fetched = await miniflux.fetchEntries({ publishedAfter: lookbackStart, afterEntryId: latest ?? undefined });
    const rules = compileRules(config.rules.blockTitlePatterns);
    const urlRules = compileRules(config.rules.blockUrlPatterns);
    await db.insertEntries(
      fetched.map((e) => ({
        entryId: e.id,
        feedId: e.feedId,
        title: e.title,
        url: e.url,
        source: e.feedTitle,
        publishedAt: e.publishedAt,
        excerpt: truncate(stripHtml(e.content), 1200),
        blockedBy: matchBlockedTitle(e.title, rules) ?? matchBlockedUrl(e.url, urlRules),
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

    // 3. フィードバック。リアクションを読めるのは Bot で送るときだけ
    const bot = discord?.kind === "bot" ? discord : null;
    const feedbackOn = config.feedback.enabled && bot !== null;
    if (feedbackOn) {
      try {
        await collectFeedback(db, bot, config.feedback.collectDays);
      } catch (error) {
        log(`フィードバックの読み取りに失敗しました（前回までの結果で続けます）: ${errorMessage(error)}`);
      }
    }
    if (feedbackOn && config.feedback.starLiked) {
      try {
        await starLikedEntries(db, miniflux, options.dryRun);
      } catch (error) {
        log(`スターを付けられませんでした（次回また試します）: ${errorMessage(error)}`);
      }
    }
    // 「良い」が付いた記事の一覧ページ。dry-run では --favorites-out を指定したときだけ書く
    const favoritesOut = options.favoritesOut ?? (options.dryRun ? undefined : config.favorites.outputPath);
    if (feedbackOn && config.favorites.enabled && favoritesOut) {
      try {
        const rows = await db.likedEntries();
        const template = await readFile(FAVORITES_TEMPLATE, "utf8");
        const html = renderFavoritesPage(template, {
          title: config.title,
          rows,
          topics: config.topics,
          sourceNames: config.sourceNames,
          generatedAt: now,
        });
        await writeAtomically(favoritesOut, html);
        log(`お気に入りページを ${favoritesOut} に書きました（${rows.length}件）`);
      } catch (error) {
        log(`お気に入りページを書けませんでした: ${errorMessage(error)}`);
      }
    }
    const feedbackStats = config.feedback.enabled ? await db.feedFeedback(config.feedback.windowDays) : [];
    const weights = feedWeights(feedbackStats, config.feedback);

    // 4. 選定と送信
    const candidates = await db.candidates(lookbackStart);
    // リアクションは 🔟 までなので、フィードバックを受け付けるときは10本までにする
    const maxItems = feedbackOn ? Math.min(config.digest.maxItems, NUMBER_EMOJIS.length) : config.digest.maxItems;
    if (maxItems < config.digest.maxItems) log(`リアクションで評価できるよう、掲載は${maxItems}本までにします`);
    // 4. 選定。直近に配信した話題と同じ記事は外し、続報は残す
    const recent = config.repeat.enabled ? await db.recentItems(config.repeat.recentDays) : [];
    const selectOptions = { ...config.digest, maxItems, feedWeights: weights, wildcard: config.wildcard, recent };
    let selection = selectDigest(candidates, selectOptions);
    if (config.repeat.enabled && config.repeat.llm && selection.toJudge.length > 0) {
      const input: RepeatCheckInput = { recent, candidates: selection.toJudge };
      try {
        const judgments = parseRepeatResult(await llm.completeJson(buildRepeatMessages(input)), input);
        selection = selectDigest(candidates, { ...selectOptions, judgments });
        const followUps = selection.items.filter((i) => i.followUp).length;
        log(`既出の判定: ${judgments.size}件を判定し、既出 ${selection.stats.repeated}件を除外、続報 ${followUps}件`);
      } catch (error) {
        log(`既出の判定に失敗したため、URL と見出しの類似度だけで外します: ${errorMessage(error)}`);
      }
    }
    const edition = editionFor(now);
    const sourceName = (source: string) => config.sourceNames[source] ?? source;
    const formatInput: FormatInput = {
      title: config.title,
      edition,
      items: selection.items.map((item) => ({ ...item, source: sourceName(item.source) })),
      stats: selection.stats,
      topics: config.topics,
      minifluxBaseUrl: env.MINIFLUX_BASE_URL,
      links: config.digest.links,
      feedback: feedbackOn,
      favoriteSources: favoriteSources(feedbackStats).map(sourceName),
    };

    // 画像を作れたら、画像と番号付きリンクを送る。作れなければ要約入りのテキストだけを送る。
    // 掲載する記事がなければ、画像は作らずに1行だけ送る
    let image: Attachment | undefined;
    if (selection.items.length > 0) {
      try {
        const png = await renderPng(buildDigestImage(formatInput), await loadFonts(env.FONT_DIR));
        image = { filename: "digest.png", contentType: "image/png", data: png, description: formatAltText(formatInput) };
      } catch (error) {
        log(`画像の生成に失敗したため、テキストだけを送ります: ${errorMessage(error)}`);
      }
    }
    const message =
      selection.items.length === 0 ? formatEmpty(formatInput) : image ? formatLinks(formatInput) : formatDigest(formatInput);

    if (options.dryRun) {
      console.log(`\n${message}\n`);
      if (image && options.imageOut) {
        await writeFile(options.imageOut, image.data);
        log(`画像を ${options.imageOut} に保存しました`);
      }
      if (weights.size > 0) log(`フィードの重み: ${JSON.stringify(Object.fromEntries(weights))}`);
      log(`dry-run のため送信と記録をしません（${message.length}字${image ? "、画像あり" : ""}）`);
      return;
    }
    // 5. 送信と記録。送信は記録と同じトランザクションの中で行い、失敗したら記録を取り消す
    const handled = candidates
      .filter((c) => c.blockedBy !== null || c.relevance !== null)
      .map((c) => c.entryId);
    if (handled.length === 0) {
      log("検討した記事がないため送信しません");
      return;
    }
    if (!discord) {
      throw new Error("Discord の送り先がありません。DISCORD_WEBHOOK_URL か DISCORD_BOT_TOKEN と DISCORD_CHANNEL_ID を設定してください");
    }
    const ordered = orderItems(selection.items, config.topics);
    const entries: DigestEntry[] = ordered.map((item, index) => ({
      number: index + 1,
      entryId: item.entryId,
      feedId: item.feedId,
      slot: item.slot,
    }));
    let posted: { main: PostedMessage; dislike: PostedMessage | null } | null = null;
    const digestId = await db.recordDigest(edition.name, handled, entries, async (): Promise<SentMessages | null> => {
      const main = await postToDiscord(discord, message, image);
      let dislike: PostedMessage | null = null;
      if (feedbackOn && entries.length > 0) {
        // ダイジェストは送れているので、ここで失敗しても記録は取り消さない
        try {
          dislike = await postToDiscord(discord, DISLIKE_PROMPT);
        } catch (error) {
          log(`「いまいち」用のメッセージを送れませんでした: ${errorMessage(error)}`);
        }
      }
      posted = { main, dislike };
      return { channelId: main.channelId, messageId: main.id, dislikeMessageId: dislike?.id ?? null };
    });
    log(`${edition.name}を記録（digest=${digestId}, 掲載 ${selection.items.length}件, 検討 ${handled.length}件）`);

    // 番号のリアクションを付けておき、押すだけで「良い／いまいち」を付けられるようにする
    const sent = posted as { main: PostedMessage; dislike: PostedMessage | null } | null;
    if (feedbackOn && sent && entries.length > 0) {
      const emojis = numberEmojis(entries.length);
      try {
        await addReactions(bot, sent.main, emojis);
        if (sent.dislike) await addReactions(bot, sent.dislike, emojis);
      } catch (error) {
        log(`リアクションを付けられませんでした: ${errorMessage(error)}`);
      }
    }
  } finally {
    await db.close();
  }
}

/** 過去の配信に付いたリアクションを読み、記事ごとの「良い／いまいち」を更新する */
async function collectFeedback(db: FeederDb, bot: BotTarget, days: number): Promise<void> {
  const targets = await db.feedbackTargets(days);
  if (targets.length === 0) return log("フィードバックを読み取る配信はありません");
  // Bot を切り替える前の配信は、前の Bot が番号のリアクションを付けている。その分を数えない
  const selfId = await fetchBotUserId(bot);
  const numbersOf = (message: ReactedMessage) =>
    reactedNumbers(message.reactions, { byOtherBot: message.authorIsBot && message.authorId !== selfId });
  let likes = 0;
  let dislikes = 0;
  for (const target of targets) {
    const liked = await fetchReactions(bot, target.channelId, target.messageId);
    if (liked === null) continue; // メッセージが消されている
    const disliked = target.dislikeMessageId
      ? await fetchReactions(bot, target.channelId, target.dislikeMessageId)
      : null;
    const likedNumbers = numbersOf(liked);
    const dislikedNumbers = disliked ? numbersOf(disliked) : null;
    await db.saveFeedback(target.digestId, likedNumbers, dislikedNumbers);
    likes += likedNumbers.length;
    dislikes += dislikedNumbers?.length ?? 0;
  }
  log(`フィードバックを読み取り（配信 ${targets.length}件、良い ${likes}・いまいち ${dislikes}）`);
}

/** 「良い」が付いた記事のうち、まだの記事に Miniflux のスターを付ける。dry-run では件数だけ出す */
async function starLikedEntries(db: FeederDb, miniflux: MinifluxClient, dryRun: boolean): Promise<void> {
  const ids = await db.entriesToStar();
  if (ids.length === 0) return;
  if (dryRun) return log(`dry-run のためスターを付けません（対象 ${ids.length}件）`);
  const counts: Record<StarResult, number> = { starred: 0, already: 0, missing: 0 };
  for (const id of ids) {
    counts[await miniflux.starEntry(id)]++;
    await db.markStarred(id);
  }
  log(
    `「良い」の記事にスターを付けました（${counts.starred}件` +
      (counts.already > 0 ? `、付いていた ${counts.already}件` : "") +
      (counts.missing > 0 ? `、Miniflux から消えていた ${counts.missing}件` : "") +
      "）",
  );
}

/** お気に入りページのひな形。src/ と dist/ のどちらから動かしても、リポジトリ直下の templates/ を指す */
const FAVORITES_TEMPLATE = fileURLToPath(new URL("../templates/favorites.html", import.meta.url));

/** 書きかけのファイルを配信しないよう、別名で書いてから置き換える */
async function writeAtomically(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, content);
  await rename(temporary, path);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function log(message: string): void {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

const { values } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
    /** dry-run のときに、ダイジェスト画像をこのパスに保存する */
    "image-out": { type: "string" },
    /** お気に入りページをこのパスに書く（dry-run でも書く） */
    "favorites-out": { type: "string" },
  },
});

run({ dryRun: values["dry-run"] ?? false, imageOut: values["image-out"], favoritesOut: values["favorites-out"] }).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
