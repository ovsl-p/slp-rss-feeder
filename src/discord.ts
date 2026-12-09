import type { DiscordTarget } from "./config.js";
import type { MessageReaction } from "./feedback.js";

/** メッセージにリンクのプレビューを付けない */
const SUPPRESS_EMBEDS = 1 << 2;

const DISCORD_API = "https://discord.com/api/v10";

/** レート制限にかかったときに再送する回数 */
const MAX_RETRIES = 3;

export interface Attachment {
  filename: string;
  contentType: string;
  data: Uint8Array;
  /** 画像の代替テキスト（1024字まで） */
  description?: string;
}

/** 送信したメッセージ */
export interface PostedMessage {
  id: string;
  channelId: string;
}

/** Bot で送る設定。リアクションを付けたり読んだりできるのは Bot だけ */
export type BotTarget = Extract<DiscordTarget, { kind: "bot" }>;

/**
 * Discord の API を呼ぶ。レート制限（429）にかかったら、指定された時間だけ待って再送する。
 * init は再送のたびに作り直す（FormData の本文は1回しか読めないため）。
 */
async function request(label: string, url: string, init: () => RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { ...init(), signal: AbortSignal.timeout(60_000) });
    if (res.status === 429 && attempt < MAX_RETRIES) {
      const body = (await res.json().catch(() => ({}))) as { retry_after?: number };
      await new Promise((resolve) => setTimeout(resolve, Math.ceil((body.retry_after ?? 1) * 1000)));
      continue;
    }
    if (!res.ok) {
      throw new Error(`${label} ${res.status} ${res.statusText}: ${(await res.text()).slice(0, 500)}`);
    }
    return res;
  }
}

function botHeaders(target: BotTarget): Record<string, string> {
  return { Authorization: `Bot ${target.token}` };
}

/** 本文。画像を付けるときは multipart で送る */
function bodyFor(content: string, image?: Attachment): { body: string | FormData; headers: Record<string, string> } {
  const payload = {
    content,
    flags: SUPPRESS_EMBEDS,
    allowed_mentions: { parse: [] },
    ...(image
      ? { attachments: [{ id: 0, filename: image.filename, ...(image.description ? { description: image.description } : {}) }] }
      : {}),
  };
  if (!image) return { body: JSON.stringify(payload), headers: { "Content-Type": "application/json" } };
  const form = new FormData();
  form.append("payload_json", JSON.stringify(payload));
  form.append("files[0]", new Blob([image.data], { type: image.contentType }), image.filename);
  return { body: form, headers: {} };
}

/**
 * Discord にメッセージを送り、送ったメッセージを返す。Webhook か、Bot として指定チャンネルに投稿する。
 * image を渡すと、本文の上に画像を添付する。
 */
export async function postToDiscord(target: DiscordTarget, content: string, image?: Attachment): Promise<PostedMessage> {
  let url: string;
  let headers: Record<string, string>;
  if (target.kind === "webhook") {
    // wait=true で、送ったメッセージを返してもらう
    const webhook = new URL(target.url);
    webhook.searchParams.set("wait", "true");
    url = webhook.toString();
    headers = {};
  } else {
    url = `${DISCORD_API}/channels/${target.channelId}/messages`;
    headers = botHeaders(target);
  }
  const label = target.kind === "webhook" ? "Discord Webhook" : "Discord Bot";
  const res = await request(label, url, () => {
    const { body, headers: bodyHeaders } = bodyFor(content, image);
    return { method: "POST", headers: { ...headers, ...bodyHeaders }, body };
  });
  const message = (await res.json()) as { id: string; channel_id: string };
  return { id: message.id, channelId: message.channel_id };
}

function reactionPath(channelId: string, messageId: string, emoji: string): string {
  return `${DISCORD_API}/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}/@me`;
}

/** Bot としてメッセージにリアクションを付ける。複数付けるときは順に付ける */
export async function addReactions(target: BotTarget, message: PostedMessage, emojis: readonly string[]): Promise<void> {
  for (const emoji of emojis) {
    await request("Discord リアクション", reactionPath(message.channelId, message.id, emoji), () => ({
      method: "PUT",
      headers: botHeaders(target),
    }));
  }
}

/** 送信済みのメッセージのリアクションと、送り主 */
export interface ReactedMessage {
  reactions: MessageReaction[];
  authorId: string;
  authorIsBot: boolean;
}

/** いま動いている Bot のユーザー ID */
export async function fetchBotUserId(target: BotTarget): Promise<string> {
  const res = await request("Discord Bot 情報", `${DISCORD_API}/users/@me`, () => ({ headers: botHeaders(target) }));
  return ((await res.json()) as { id: string }).id;
}

/** メッセージに付いているリアクションと送り主。メッセージが消されていたら null */
export async function fetchReactions(
  target: BotTarget,
  channelId: string,
  messageId: string,
): Promise<ReactedMessage | null> {
  try {
    const res = await request("Discord メッセージ取得", `${DISCORD_API}/channels/${channelId}/messages/${messageId}`, () => ({
      headers: botHeaders(target),
    }));
    const message = (await res.json()) as {
      reactions?: MessageReaction[];
      author: { id: string; bot?: boolean };
    };
    return { reactions: message.reactions ?? [], authorId: message.author.id, authorIsBot: message.author.bot === true };
  } catch (error) {
    if (error instanceof Error && error.message.includes(" 404 ")) return null;
    throw error;
  }
}
