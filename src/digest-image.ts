import type { Topic } from "./config.js";
import { type Edition, DELIVERY_TIME, nextDeliveryLabel, topLabel } from "./edition.js";
import { type FormatInput, orderItems, sectionLabel } from "./format.js";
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

const COLOR = {
  paper: "#F5F1E8",
  ink: "#1C1A17",
  body: "#2E2A25",
  sub: "#4A453D",
  meta: "#6B6458",
  accent: "#8C1D18",
};
const SERIF = "Noto Serif JP";
const SANS = "Noto Sans JP";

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
 * 題字・件数、トップ記事、話題別の2列、次回の配信時刻の順に並べる。
 */
export function buildDigestImage(input: DigestImageInput): ImageNode {
  const { edition, stats } = input;
  const ordered = orderItems(input.items, input.topics);
  const [top, ...rest] = ordered;

  const header = h(
    "div",
    { display: "flex", flexDirection: "column", gap: 12 },
    h(
      "div",
      { display: "flex", justifyContent: "space-between", fontSize: 18, color: COLOR.sub },
      h("span", {}, edition.dateLabel),
      h("span", {}, `${edition.name} ${DELIVERY_TIME[edition.name]} 配信`),
    ),
    h(
      "div",
      {
        display: "flex",
        justifyContent: "space-between",
        alignItems: "flex-end",
        borderTop: `4px solid ${COLOR.ink}`,
        borderBottom: `1px solid ${COLOR.ink}`,
        padding: "14px 0 10px",
      },
      h(
        "span",
        { fontFamily: SERIF, fontWeight: 900, fontSize: 72, lineHeight: 1, letterSpacing: "0.02em" },
        input.title,
      ),
      h("span", { fontSize: 20, fontWeight: 700, paddingBottom: 6 }, `${edition.name} · ${ordered.length}本`),
    ),
    h(
      "div",
      { display: "flex", gap: 24, fontSize: 16, color: COLOR.sub },
      h("span", {}, `収集 ${stats.collected}件`),
      h("span", {}, `重複まとめ ${stats.merged}件`),
      h("span", {}, `除外 ${stats.excluded}件`),
    ),
  );

  const favorites = input.favoriteSources ?? [];
  const nextBox = h(
    "div",
    {
      display: "flex",
      flexDirection: "column",
      border: `1px solid ${COLOR.ink}`,
      padding: "16px 20px",
      fontSize: 16,
      lineHeight: 1.7,
      color: COLOR.body,
    },
    ...(favorites.length > 0 ? [h("span", {}, `「良い」が多いソース：${favorites.join("、")}`)] : []),
    h("span", {}, `次回配信：${nextDeliveryLabel(edition.name)}`),
  );

  const footer = h(
    "div",
    {
      display: "flex",
      justifyContent: "space-between",
      borderTop: `4px double ${COLOR.ink}`,
      paddingTop: 16,
      fontSize: 16,
      color: COLOR.sub,
    },
    h("span", {}, ordered.length > 0 ? "番号の記事は、この画像の下のリンクから開けます" : ""),
    h("span", {}, "Miniflux · 自動生成"),
  );

  if (!top) {
    const empty = h(
      "div",
      { display: "flex", fontSize: 24, color: COLOR.body, padding: "24px 0" },
      "今回は配信する記事がありませんでした。",
    );
    return root(header, empty, nextBox, footer);
  }

  const topSection = h(
    "div",
    { display: "flex", gap: 28, borderBottom: `1px solid ${COLOR.ink}`, paddingBottom: 28 },
    h(
      "div",
      {
        display: "flex",
        flexShrink: 0,
        width: 72,
        height: 72,
        borderRadius: 36,
        background: COLOR.accent,
        color: COLOR.paper,
        alignItems: "center",
        justifyContent: "center",
        fontFamily: SERIF,
        fontSize: 40,
        fontWeight: 900,
      },
      "1",
    ),
    h(
      "div",
      { display: "flex", flexDirection: "column", gap: 12, flex: 1, minWidth: 0 },
      h(
        "span",
        { fontSize: 16, fontWeight: 700, color: COLOR.accent, letterSpacing: "0.08em" },
        `${topLabel(edition.name)} · ${sectionLabel(top, input.topics)}`,
      ),
      h("span", { fontFamily: SERIF, fontWeight: 900, fontSize: 44, lineHeight: 1.3 }, top.headline),
      ...(top.summary ? [h("span", { fontSize: 22, lineHeight: 1.7, color: COLOR.body }, top.summary)] : []),
      metaNode(top, 16),
    ),
  );

  // 番号順に左の列から詰め、2列の高さがおおよそそろうところで右の列に移る。
  // 同じ話題が右の列に続くときは、見出しに「（続き）」を付ける
  const entries = rest.map((item, index) => ({ item, number: index + 2, label: sectionLabel(item, input.topics) }));
  const [left, right] = splitColumns(entries, (e) => estimateHeight(e.item));
  const leftNodes = sectionNodes(left, null);
  const rightNodes = sectionNodes(right, left.at(-1)?.label ?? null);
  const leftHeight = left.reduce((sum, e) => sum + estimateHeight(e.item), 0);
  const rightHeight = right.reduce((sum, e) => sum + estimateHeight(e.item), 0);
  (rightHeight <= leftHeight ? rightNodes : leftNodes).push(nextBox);
  const columns = [leftNodes, rightNodes];

  const body = h(
    "div",
    { display: "flex", gap: 48 },
    ...columns.map((nodes) =>
      h("div", { display: "flex", flexDirection: "column", gap: 36, flex: 1, minWidth: 0 }, ...nodes),
    ),
  );

  return root(header, topSection, body, footer);
}

function root(...children: ImageNode[]): ImageNode {
  return h(
    "div",
    {
      display: "flex",
      flexDirection: "column",
      gap: 32,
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

/** 記事1本が画像の中で占める高さの目安（px）。列の振り分けにだけ使う */
function estimateHeight(item: DigestItem): number {
  const headlineLines = Math.ceil(Array.from(item.headline).length / 16);
  const summaryLines = item.summary ? Math.ceil(Array.from(item.summary).length / 22) : 0;
  return headlineLines * 36 + summaryLines * 29 + 24 + 36;
}

/** 列の中の記事を、話題ごとのまとまりにする。continuedLabel と同じ話題で始まるときは「（続き）」を付ける */
function sectionNodes(
  entries: { item: DigestItem; number: number; label: string }[],
  continuedLabel: string | null,
): ImageNode[] {
  const sections: { label: string; items: { item: DigestItem; number: number }[] }[] = [];
  for (const { item, number, label } of entries) {
    const last = sections.at(-1);
    if (last && last.label === label) last.items.push({ item, number });
    else sections.push({ label, items: [{ item, number }] });
  }
  return sections.map((section, index) =>
    sectionNode(index === 0 && section.label === continuedLabel ? `${section.label}（続き）` : section.label, section.items),
  );
}

function sectionNode(label: string, items: { item: DigestItem; number: number }[]): ImageNode {
  return h(
    "div",
    { display: "flex", flexDirection: "column", gap: 20 },
    h(
      "span",
      {
        fontSize: 18,
        fontWeight: 700,
        letterSpacing: "0.1em",
        borderBottom: `2px solid ${COLOR.ink}`,
        paddingBottom: 6,
      },
      label,
    ),
    ...items.map(({ item, number }) => articleNode(item, number)),
  );
}

function articleNode(item: DigestItem, number: number): ImageNode {
  return h(
    "div",
    { display: "flex", gap: 16 },
    h(
      "div",
      {
        display: "flex",
        flexShrink: 0,
        width: 40,
        height: 40,
        borderRadius: 20,
        border: `2px solid ${COLOR.accent}`,
        color: COLOR.accent,
        alignItems: "center",
        justifyContent: "center",
        fontWeight: 700,
        fontSize: 20,
      },
      String(number),
    ),
    h(
      "div",
      { display: "flex", flexDirection: "column", gap: 8, flex: 1, minWidth: 0 },
      h("span", { fontFamily: SERIF, fontWeight: 700, fontSize: 26, lineHeight: 1.4 }, item.headline),
      ...(item.summary ? [h("span", { fontSize: 18, lineHeight: 1.6, color: COLOR.body }, item.summary)] : []),
      metaNode(item, 14),
    ),
  );
}

/** ソース名と関連件数。関連件数は途中で折り返さない */
function metaNode(item: DigestItem, fontSize: number): ImageNode {
  const related = item.relatedEntryIds.length;
  return h(
    "div",
    { display: "flex", flexWrap: "wrap", fontSize, color: COLOR.meta },
    h("span", {}, item.source),
    ...(related > 0 ? [h("span", { whiteSpace: "nowrap" }, `\u00a0· 関連 +${related}件`)] : []),
  );
}
