import { loadDefaultJapaneseParser } from "budoux";
import type { Topic } from "./config.js";
import { type Edition, DELIVERY_TIME, nextDeliveryLabel } from "./edition.js";
import { countsLabel, type FormatInput, orderItems, sectionLabel, WILDCARD_LABEL } from "./format.js";
import type { DigestItem, DigestStats } from "./select.js";

/**
 * ダイジェスト画像の要素。satori に渡す、React 要素と同じ形のオブジェクト。
 * JSX を使わずに組み立てるため、ここで型を決めておく。
 */
export interface ImageNode {
  type: string;
  props: {
    style?: Record<string, string | number>;
    children?: ImageChild | ImageChild[];
  };
}
type ImageChild = ImageNode | string;

/** 画像の横幅（px）。高さは中身に合わせて決まる */
export const IMAGE_WIDTH = 1080;

/** 黄みのない、わずかに青みのある白と墨。赤は刊の印とトップの番号だけに使う */
const COLOR = {
  paper: "#F6F7F8",
  /** ひとこと枠の地の色 */
  tint: "#E6E9ED",
  ink: "#16181B",
  body: "#2A2D31",
  sub: "#44484E",
  meta: "#54595F",
  accent: "#B3261E",
};
const SANS = "Noto Sans JP";

/** 2列の記事の要約は、この文字数で切る（21px で2行ほど） */
const COLUMN_SUMMARY_CHARS = 38;
/** トップ記事とひとこと枠の要約は、この文字数で切る（3行ほど） */
const WIDE_SUMMARY_CHARS = 108;

/** これより長い文節は、見出しの中で途中の改行を許す */
const LONG_PHRASE_CHARS = 16;

const parser = loadDefaultJapaneseParser();

function h(type: string, style: Record<string, string | number>, ...children: ImageChild[]): ImageNode {
  return { type, props: { style, children } };
}

export type DigestImageInput = Pick<FormatInput, "favoriteSources"> & {
  title: string;
  edition: Edition;
  items: DigestItem[];
  stats: DigestStats;
  topics: Topic[];
};

/**
 * 新聞風のダイジェスト画像を組み立てる。番号はテキストのリンク一覧と同じ順番（orderItems）。
 * 題字、トップ記事、話題別の2列、ひとこと枠、奥付（次回配信・件数）の順に並べる。
 */
export function buildDigestImage(input: DigestImageInput): ImageNode {
  const ordered = orderItems(input.items, input.topics);
  const numbered = ordered.map((item, index) => ({ item, number: index + 1, label: sectionLabel(item, input.topics) }));
  const [top, ...rest] = numbered;
  const header = headerNode(input, ordered.length);
  const footer = footerNode(input);

  if (!top) {
    const empty = h(
      "div",
      { display: "flex", fontSize: 24, color: COLOR.body, padding: "24px 0" },
      "今回は配信する記事がありませんでした。",
    );
    return root(header, empty, footer);
  }

  const columnEntries = rest.filter((e) => e.item.slot !== "wildcard");
  const wildcards = rest.filter((e) => e.item.slot === "wildcard");

  // 番号順に左の列から詰め、2列の高さがおおよそそろうところで右の列に移る。
  // 話題が1つしかないときは、話題の見出しを付けない
  const showLabels = new Set(columnEntries.map((e) => e.label)).size > 1;
  const heights = new Map(
    columnEntries.map((e, i) => [
      e,
      estimateHeight(e.item) + (showLabels && columnEntries[i - 1]?.label !== e.label ? SECTION_LABEL_HEIGHT : 0),
    ]),
  );
  const [left, right] = splitColumns(columnEntries, (e) => heights.get(e)!);
  const columns = [sectionNodes(left, null, showLabels), sectionNodes(right, left.at(-1)?.label ?? null, showLabels)];

  const children: ImageNode[] = [header, topNode(top.item, top.label)];
  if (columnEntries.length > 0) {
    children.push(
      h(
        "div",
        { display: "flex", gap: 48 },
        ...columns.map((nodes) =>
          h("div", { display: "flex", flexDirection: "column", gap: 40, flex: 1, minWidth: 0 }, ...nodes),
        ),
      ),
    );
  }
  children.push(...wildcards.map((e) => wildcardNode(e.item, e.number)), footer);
  return root(...children);
}

function root(...children: ImageNode[]): ImageNode {
  return h(
    "div",
    {
      display: "flex",
      flexDirection: "column",
      gap: 40,
      width: IMAGE_WIDTH,
      boxSizing: "border-box",
      padding: 56,
      background: COLOR.paper,
      color: COLOR.ink,
      fontFamily: SANS,
    },
    ...children,
  );
}

/** 日付の行と、題字・刊の印・本数の行 */
function headerNode(input: DigestImageInput, count: number): ImageNode {
  const { edition } = input;
  return h(
    "div",
    { display: "flex", flexDirection: "column", gap: 12 },
    h(
      "div",
      { display: "flex", justifyContent: "space-between", fontSize: 20, color: COLOR.sub },
      h("span", {}, edition.dateLabel),
      h("span", {}, `${DELIVERY_TIME[edition.name]} 配信`),
    ),
    h(
      "div",
      {
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        borderTop: `4px solid ${COLOR.ink}`,
        borderBottom: `1px solid ${COLOR.ink}`,
        padding: "16px 0 14px",
        gap: 24,
      },
      h(
        "span",
        { fontWeight: 900, fontSize: 64, lineHeight: 1, letterSpacing: "-0.01em" },
        input.title,
      ),
      h(
        "div",
        { display: "flex", alignItems: "center", gap: 16, flexShrink: 0 },
        h(
          "span",
          {
            fontWeight: 900,
            fontSize: 44,
            lineHeight: 1,
            color: COLOR.paper,
            background: COLOR.accent,
            padding: "10px 14px 12px",
          },
          edition.name,
        ),
        h("span", { fontSize: 24, fontWeight: 700 }, `${count}本`),
      ),
    ),
  );
}

/** 奥付。次回の配信、「良い」が多いソース、記事をどう選んだか */
function footerNode(input: DigestImageInput): ImageNode {
  const favorites = input.favoriteSources ?? [];
  return h(
    "div",
    {
      display: "flex",
      flexDirection: "column",
      gap: 6,
      borderTop: `4px double ${COLOR.ink}`,
      paddingTop: 18,
      fontSize: 18,
      lineHeight: 1.6,
      color: COLOR.sub,
    },
    h("span", { color: COLOR.ink, fontWeight: 700 }, `次回 ${nextDeliveryLabel(input.edition.name)}`),
    ...(favorites.length > 0 ? [h("span", {}, `「良い」が多いソース：${favorites.join("、")}`)] : []),
    h(
      "div",
      { display: "flex", justifyContent: "space-between", gap: 24, color: COLOR.meta, fontSize: 16 },
      h("span", {}, countsLabel(input.stats)),
      h("span", { flexShrink: 0 }, "Miniflux · 自動生成"),
    ),
  );
}

function topNode(item: DigestItem, label: string): ImageNode {
  return h(
    "div",
    { display: "flex", gap: 28, borderBottom: `1px solid ${COLOR.ink}`, paddingBottom: 32 },
    badge(1, { size: 72, fontSize: 40, fill: COLOR.accent, heavy: true }),
    h(
      "div",
      { display: "flex", flexDirection: "column", gap: 14, flex: 1, minWidth: 0 },
      phrases(item.headline, { fontWeight: 900, fontSize: 46, lineHeight: 1.3 }),
      ...(item.summary
        ? [h("span", { fontSize: 23, lineHeight: 1.7, color: COLOR.body, wordBreak: "break-word" }, clip(item.summary, WIDE_SUMMARY_CHARS))]
        : []),
      metaNode(item, 18, label),
    ),
  );
}

/** ひとこと枠。関心の外から選んだ記事なので、地の色と見出しで他の記事と分ける */
function wildcardNode(item: DigestItem, number: number): ImageNode {
  return h(
    "div",
    { display: "flex", flexDirection: "column", gap: 16, background: COLOR.tint, padding: "24px 28px 28px" },
    h("span", { fontSize: 20, fontWeight: 700, color: COLOR.ink }, `${WILDCARD_LABEL} — 関心の外から1本`),
    h(
      "div",
      { display: "flex", gap: 18 },
      badge(number, { size: 48, fontSize: 24, fill: COLOR.ink }),
      h(
        "div",
        { display: "flex", flexDirection: "column", gap: 10, flex: 1, minWidth: 0 },
        phrases(item.headline, { fontWeight: 700, fontSize: 32, lineHeight: 1.4 }),
        ...(item.summary
          ? [h("span", { fontSize: 21, lineHeight: 1.6, color: COLOR.body, wordBreak: "break-word" }, clip(item.summary, WIDE_SUMMARY_CHARS))]
          : []),
        metaNode(item, 17, null, COLOR.sub),
      ),
    ),
  );
}

/**
 * 並び順を保ったまま、前半を左の列、後半を右の列に分ける。
 * 左の列の高さが全体の半分に近づくところで区切る。
 */
export function splitColumns<T>(entries: T[], heightOf: (entry: T) => number): [T[], T[]] {
  const total = entries.reduce((sum, e) => sum + heightOf(e), 0);
  let height = 0;
  let index = 0;
  while (index < entries.length) {
    const h = heightOf(entries[index]!);
    if (index > 0 && height + h / 2 > total / 2) break;
    height += h;
    index++;
  }
  return [entries.slice(0, index), entries.slice(index)];
}

/** 話題の見出し（文字と罫線、下の余白）の高さ */
const SECTION_LABEL_HEIGHT = 61;

/** 記事1本が列の中で占める高さの目安（px）。列の振り分けにだけ使う */
function estimateHeight(item: DigestItem): number {
  const headlineLines = Math.ceil(Array.from(item.headline).length / 11);
  const summaryChars = item.summary ? Math.min(Array.from(item.summary).length, COLUMN_SUMMARY_CHARS) : 0;
  return headlineLines * 45 + Math.ceil(summaryChars / 18) * 34 + 26 + 16 + 40;
}

/**
 * 列の中の記事を、話題ごとのまとまりにする。
 * 左の列から同じ話題が続くとき（continuedLabel と同じ）は、話題名を繰り返さず罫線だけにする
 */
function sectionNodes(
  entries: { item: DigestItem; number: number; label: string }[],
  continuedLabel: string | null,
  showLabels: boolean,
): ImageNode[] {
  const sections: { label: string; items: { item: DigestItem; number: number }[] }[] = [];
  for (const { item, number, label } of entries) {
    const last = sections.at(-1);
    if (last && last.label === label) last.items.push({ item, number });
    else sections.push({ label, items: [{ item, number }] });
  }
  return sections.map((section, index) => {
    const continued = index === 0 && section.label === continuedLabel;
    return sectionNode(showLabels ? (continued ? "rule" : section.label) : null, section.items);
  });
}

/** heading が話題名なら見出し付き、"rule" なら罫線だけ、null なら見出しなしで並べる */
function sectionNode(heading: string | null, items: { item: DigestItem; number: number }[]): ImageNode {
  const head =
    heading === null
      ? []
      : heading === "rule"
        ? [h("div", { display: "flex", borderBottom: `2px solid ${COLOR.ink}`, marginTop: 35 })]
        : [
            h(
              "span",
              {
                fontSize: 20,
                fontWeight: 700,
                letterSpacing: "0.08em",
                borderBottom: `2px solid ${COLOR.ink}`,
                paddingBottom: 6,
              },
              heading,
            ),
          ];
  return h(
    "div",
    { display: "flex", flexDirection: "column", gap: 24 },
    ...head,
    ...items.map(({ item, number }) => articleNode(item, number)),
  );
}

function articleNode(item: DigestItem, number: number): ImageNode {
  return h(
    "div",
    { display: "flex", gap: 16 },
    badge(number, { size: 48, fontSize: 24 }),
    h(
      "div",
      { display: "flex", flexDirection: "column", gap: 8, flex: 1, minWidth: 0 },
      phrases(item.headline, { fontWeight: 700, fontSize: 32, lineHeight: 1.4 }),
      ...(item.summary
        ? [h("span", { fontSize: 21, lineHeight: 1.6, color: COLOR.body, wordBreak: "break-word" }, clip(item.summary, COLUMN_SUMMARY_CHARS))]
        : []),
      metaNode(item, 17, null),
    ),
  );
}

/** 番号の丸。fill を渡すと塗りつぶし、渡さなければ赤い線の丸 */
function badge(
  number: number,
  { size, fontSize, fill, heavy = false }: { size: number; fontSize: number; fill?: string; heavy?: boolean },
): ImageNode {
  return h(
    "div",
    {
      display: "flex",
      flexShrink: 0,
      width: size,
      height: size,
      borderRadius: size / 2,
      alignItems: "center",
      justifyContent: "center",
      fontWeight: heavy ? 900 : 700,
      fontSize,
      ...(fill ? { background: fill, color: COLOR.paper } : { border: `2px solid ${COLOR.accent}`, color: COLOR.accent }),
    },
    String(number),
  );
}

/**
 * 見出しを文節ごとに区切り、文節の途中で改行しないようにする。
 * 長い英単語や CVE 番号などの長すぎる文節は、列からはみ出さないよう途中での改行を許す
 */
function phrases(text: string, style: Record<string, string | number>): ImageNode {
  return h(
    "div",
    { display: "flex", flexWrap: "wrap", ...style },
    ...parser
      .parse(text)
      .map((phrase) =>
        h("span", Array.from(phrase).length > LONG_PHRASE_CHARS ? { wordBreak: "break-all" } : { whiteSpace: "pre" }, phrase),
      ),
  );
}

/** 長い文を max 文字で切り、末尾に「…」を付ける */
function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

/** 話題名（トップ記事だけ）・ソース名・関連件数。ソース名が長ければ1行に収めて省略する */
function metaNode(item: DigestItem, fontSize: number, label: string | null, color = COLOR.meta): ImageNode {
  const related = item.relatedEntryIds.length;
  const parts = [...(label ? [label] : []), item.source].join(" · ");
  return h(
    "div",
    { display: "flex", fontSize, color, minWidth: 0 },
    h("span", { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flexShrink: 1, minWidth: 0 }, parts),
    ...(related > 0 ? [h("span", { whiteSpace: "nowrap", flexShrink: 0 }, ` · 関連 +${related}件`)] : []),
  );
}
