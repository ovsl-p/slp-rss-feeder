import type { Topic } from "./config.js";
import { type Edition, nextDeliveryLabel } from "./edition.js";
import type { DigestItem, DigestStats } from "./select.js";
import { stripTracking } from "./url.js";

/** Discord のメッセージ本文の上限 */
export const DISCORD_MAX_LENGTH = 2000;

export interface FormatInput {
  title: string;
  edition: Edition;
  items: DigestItem[];
  stats: DigestStats;
  topics: Topic[];
  minifluxBaseUrl: string;
  /** リンクの行き先。省略時は元記事 */
  links?: "original" | "miniflux";
  /** 「良い／いまいち」のリアクションを受け付けるか（案内を載せる） */
  feedback?: boolean;
  /** 「良い」が多いソース名（画像の案内欄に載せる） */
  favoriteSources?: string[];
}

/** ひとこと枠の見出し */
export const WILDCARD_LABEL = "ひとこと枠";
/** 直近に配信した出来事の続報に添える言葉 */
export const FOLLOW_UP_LABEL = "続報";

/** 記事を載せる欄の名前。ひとこと枠以外は話題の名前 */
export function sectionLabel(item: DigestItem, topics: readonly Topic[]): string {
  if (item.slot === "wildcard") return WILDCARD_LABEL;
  return topics.find((t) => t.id === item.topic)?.label ?? "その他";
}

/** Miniflux の記事ページの URL。既読になっても開けるよう、フィード経由のパスにする。 */
export function entryUrl(baseUrl: string, feedId: number, entryId: number): string {
  return `${baseUrl.replace(/\/+$/, "")}/feed/${feedId}/entry/${entryId}`;
}

/**
 * 記事のリンク先。既定は元記事（追跡用のパラメータは外す）。
 * Miniflux を指定したときと、元記事の URL が http(s) として読めないときは Miniflux の記事ページにする。
 */
export function linkUrl(input: Pick<FormatInput, "minifluxBaseUrl" | "links">, item: DigestItem): string {
  const original = input.links === "miniflux" ? null : stripTracking(item.url);
  // <...> の中に入れるので、角かっこと空白はエスケープする
  return original?.replace(/[<> ]/g, encodeURIComponent) ?? entryUrl(input.minifluxBaseUrl, item.feedId, item.entryId);
}

/** ①〜⑳。21以上は (21) の形にする。 */
export function circled(n: number): string {
  return n >= 1 && n <= 20 ? String.fromCodePoint(0x2460 + n - 1) : `(${n})`;
}

/** Discord の Markdown として解釈される文字をエスケープする。 */
export function escapeMarkdown(text: string): string {
  return text.replace(/([\\*_~`|>\[\]()#-])/g, "\\$1");
}

/**
 * 配信する記事を並べる順番。先頭はトップ記事、残りは設定の話題順、ひとこと枠は最後。
 * 返す配列の並びがそのまま番号になる。
 */
export function orderItems(items: DigestItem[], topics: Topic[]): DigestItem[] {
  const wildcards = items.filter((i) => i.slot === "wildcard");
  const [top, ...rest] = items.filter((i) => i.slot !== "wildcard");
  if (!top) return wildcards;
  const rank = (topic: string) => {
    const i = topics.findIndex((t) => t.id === topic);
    return i === -1 ? topics.length : i;
  };
  const sorted = [...rest].sort((a, b) => rank(a.topic) - rank(b.topic) || b.relevance - a.relevance);
  return [top, ...sorted, ...wildcards];
}

/**
 * ダイジェストを Discord のメッセージにする。2000字を超える場合は、
 * まず下の記事から順に要約を外し、それでも収まらなければ下の記事から外す。
 */
export function formatDigest(input: FormatInput): string {
  const ordered = orderItems(input.items, input.topics);
  for (let summaries = ordered.length; summaries >= 0; summaries--) {
    const text = render(input, ordered, summaries);
    if (text.length <= DISCORD_MAX_LENGTH) return text;
  }
  for (let count = ordered.length - 1; count >= 1; count--) {
    const text = render(input, ordered.slice(0, count), 0);
    if (text.length <= DISCORD_MAX_LENGTH) return text;
  }
  return render(input, ordered.slice(0, 1), 0).slice(0, DISCORD_MAX_LENGTH);
}

/** summaries: 上から何件の記事に要約を付けるか */
function render(input: FormatInput, items: DigestItem[], summaries: number): string {
  const { edition, stats } = input;
  const lines: string[] = [
    `## ${escapeMarkdown(input.title)} ${edition.name}`,
    `-# ${edition.dateLabel} ${edition.timeLabel} · ${countsLabel(stats)} · 画像を作れなかったため、テキストで送っています`,
  ];

  if (items.length === 0) {
    lines.push("", "今回は配信する記事がありませんでした。");
    return lines.join("\n");
  }

  let currentSection: string | null = null;

  items.forEach((item, index) => {
    const section = index === 0 ? "トップ" : sectionLabel(item, input.topics);
    if (section !== currentSection) {
      lines.push("", `**${escapeMarkdown(section)}**`);
      currentSection = section;
    }
    const related = item.relatedEntryIds.length > 0 ? ` · 関連 +${item.relatedEntryIds.length}件` : "";
    const url = linkUrl(input, item);
    lines.push(`${circled(index + 1)} [${escapeMarkdown(item.headline)}](<${url}>)`);
    const meta = `-# ${item.followUp ? `${FOLLOW_UP_LABEL} · ` : ""}${escapeMarkdown(item.source)}${related}`;
    if (index < summaries && item.summary) {
      lines.push(`${escapeMarkdown(item.summary)}`, meta);
    } else {
      lines.push(meta);
    }
  });

  return lines.join("\n");
}

/**
 * 画像と一緒に送る、番号付きリンクの一覧。番号は画像と同じ。
 * 2000字を超える場合は下の記事から外す（画像には全件が載っている）。
 */
export function formatLinks(input: FormatInput): string {
  const ordered = orderItems(input.items, input.topics);
  const head = `**${escapeMarkdown(input.title)} ${input.edition.name} · ${ordered.length}本**`;
  const foot = input.feedback
    ? "-# 番号は画像と同じです。良かった記事はこのメッセージに、いまいちだった記事は次のメッセージに、同じ番号のリアクションを付けてください"
    : `-# 番号は画像と同じです。リンクを押すと${input.links === "miniflux" ? " Miniflux の記事ページ" : "元記事"}が開きます`;
  const links = ordered.map(
    (item, index) =>
      `${circled(index + 1)} [${escapeMarkdown(item.headline)}](<${linkUrl(input, item)}>)` +
      (item.followUp ? ` · ${FOLLOW_UP_LABEL}` : "") +
      (item.slot === "wildcard" ? ` · ${WILDCARD_LABEL}` : ""),
  );
  for (let count = links.length; count >= 0; count--) {
    const text = [head, ...links.slice(0, count), foot].join("\n");
    if (text.length <= DISCORD_MAX_LENGTH) return text;
  }
  return head;
}

/**
 * 掲載する記事がなかったときの1行。例: 「**ovsl press 朝刊** · 72件を確認しましたが、載せる基準に届く記事はありませんでした。次回 12:00 昼刊」
 */
export function formatEmpty(input: Pick<FormatInput, "title" | "edition" | "stats">): string {
  return `**${escapeMarkdown(input.title)} ${input.edition.name}** · ${input.stats.collected}件を確認しましたが、載せる基準に届く記事はありませんでした。次回 ${nextDeliveryLabel(input.edition.name)}`;
}

/** 「いまいち」を受け付けるメッセージ。ダイジェストの直後に送る */
export const DISLIKE_PROMPT = "-# いまいちだった記事は、このメッセージに番号のリアクションを付けてください（番号は上のダイジェストと同じ）";

/**
 * 記事をどう選んだかの1行。0件の項目は省く。
 * 例: 「72件から選びました · 似た記事2件をまとめました · 10件を除外（タイトルや URL の条件・煽り度）」
 */
export function countsLabel(stats: DigestStats): string {
  return [
    `${stats.collected}件から選びました`,
    ...(stats.merged > 0 ? [`似た記事${stats.merged}件をまとめました`] : []),
    ...(stats.excluded > 0 ? [`${stats.excluded}件を除外（タイトルや URL の条件・煽り度）`] : []),
    ...(stats.repeated > 0 ? [`既出の話題${stats.repeated}件を除外`] : []),
  ].join(" · ");
}

/** 画像の代替テキスト（Discord の添付の説明、1024字まで）。題字・刊・本数と、番号付きの見出し */
export function formatAltText(input: Pick<FormatInput, "title" | "edition" | "items" | "topics">): string {
  const ordered = orderItems(input.items, input.topics);
  let text = `${input.title} ${input.edition.dateLabel} ${input.edition.name}、${ordered.length}本。`;
  for (const [index, item] of ordered.entries()) {
    const labels = [...(item.followUp ? [FOLLOW_UP_LABEL] : []), ...(item.slot === "wildcard" ? [WILDCARD_LABEL] : [])];
    const line = `${index + 1}. ${item.headline}${labels.length > 0 ? `（${labels.join("・")}）` : ""}。`;
    if (Array.from(text + line).length > ALT_TEXT_MAX_LENGTH) break;
    text += line;
  }
  return text;
}
const ALT_TEXT_MAX_LENGTH = 1024;
