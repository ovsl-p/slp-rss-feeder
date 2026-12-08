export type EditionName = "朝刊" | "昼刊" | "夕刊";

export interface Edition {
  name: EditionName;
  /** 例: 12月9日（水） */
  dateLabel: string;
  /** 例: 7:20 */
  timeLabel: string;
}

const TIME_ZONE = "Asia/Tokyo";

/** 起動した時刻から、何刊の配信かを決める。 */
export function editionFor(date: Date, timeZone: string = TIME_ZONE): Edition {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone,
    month: "numeric",
    day: "numeric",
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = Number(get("hour"));
  const name: EditionName = hour < 10 ? "朝刊" : hour < 15 ? "昼刊" : "夕刊";
  return {
    name,
    dateLabel: `${get("month")}月${get("day")}日（${get("weekday")}）`,
    timeLabel: `${hour}:${get("minute")}`,
  };
}

/** 各刊が届く時刻（起動はこの10分前） */
export const DELIVERY_TIME: Record<EditionName, string> = {
  朝刊: "7:30",
  昼刊: "12:00",
  夕刊: "18:00",
};

/** 次の配信の案内。例: 「12:00 昼刊」「明日 7:30 朝刊」 */
export function nextDeliveryLabel(name: EditionName): string {
  switch (name) {
    case "朝刊":
      return `${DELIVERY_TIME.昼刊} 昼刊`;
    case "昼刊":
      return `${DELIVERY_TIME.夕刊} 夕刊`;
    case "夕刊":
      return `明日 ${DELIVERY_TIME.朝刊} 朝刊`;
  }
}

/** トップ記事の見出しに添える言葉。例: 「今朝のトップ」 */
export function topLabel(name: EditionName): string {
  return { 朝刊: "今朝のトップ", 昼刊: "昼のトップ", 夕刊: "今夕のトップ" }[name];
}
