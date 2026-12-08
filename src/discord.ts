import type { DiscordTarget } from "./config.js";

/** メッセージにリンクのプレビューを付けない */
const SUPPRESS_EMBEDS = 1 << 2;

const DISCORD_API = "https://discord.com/api/v10";

/** 送り先ごとの、リクエストの URL とヘッダー。 */
function requestFor(target: DiscordTarget): { url: string; headers: Record<string, string> } {
  if (target.kind === "webhook") return { url: target.url, headers: {} };
  return {
    url: `${DISCORD_API}/channels/${target.channelId}/messages`,
    headers: { Authorization: `Bot ${target.token}` },
  };
}

export interface Attachment {
  filename: string;
  contentType: string;
  data: Uint8Array;
}

/**
 * 送信する本文。画像を付けるときは multipart で送る。
 * 再送のたびに作り直す（FormData の本文は1回しか読めないため）。
 */
function bodyFor(content: string, image?: Attachment): { body: string | FormData; headers: Record<string, string> } {
  const payload = {
    content,
    flags: SUPPRESS_EMBEDS,
    allowed_mentions: { parse: [] },
    ...(image ? { attachments: [{ id: 0, filename: image.filename }] } : {}),
  };
  if (!image) return { body: JSON.stringify(payload), headers: { "Content-Type": "application/json" } };
  const form = new FormData();
  form.append("payload_json", JSON.stringify(payload));
  form.append("files[0]", new Blob([image.data], { type: image.contentType }), image.filename);
  return { body: form, headers: {} };
}

/**
 * Discord にメッセージを送る。Webhook か、Bot として指定チャンネルに投稿する。
 * image を渡すと、本文の上に画像を添付する。レート制限にかかったら1回だけ待って再送する。
 */
export async function postToDiscord(target: DiscordTarget, content: string, image?: Attachment): Promise<void> {
  const { url, headers } = requestFor(target);
  const label = target.kind === "webhook" ? "Discord Webhook" : "Discord Bot";
  for (let attempt = 0; ; attempt++) {
    const { body, headers: bodyHeaders } = bodyFor(content, image);
    const res = await fetch(url, {
      method: "POST",
      headers: { ...headers, ...bodyHeaders },
      body,
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 429 && attempt === 0) {
      const body = (await res.json().catch(() => ({}))) as { retry_after?: number };
      await new Promise((resolve) => setTimeout(resolve, Math.ceil((body.retry_after ?? 1) * 1000)));
      continue;
    }
    if (!res.ok) {
      throw new Error(`${label} ${res.status} ${res.statusText}: ${(await res.text()).slice(0, 500)}`);
    }
    return;
  }
}
