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
