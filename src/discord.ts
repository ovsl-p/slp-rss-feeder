import type { DiscordTarget } from "./config.js";

/** メッセージにリンクのプレビューを付けない */
const SUPPRESS_EMBEDS = 1 << 2;

const DISCORD_API = "https://discord.com/api/v10";

/** 送り先ごとの、リクエストの URL とヘッダー。 */
function requestFor(target: DiscordTarget): { url: string; headers: Record<string, string> } {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (target.kind === "webhook") return { url: target.url, headers };
  return {
    url: `${DISCORD_API}/channels/${target.channelId}/messages`,
    headers: { ...headers, Authorization: `Bot ${target.token}` },
  };
}

/**
 * Discord にメッセージを送る。Webhook か、Bot として指定チャンネルに投稿する。
 * レート制限にかかったら1回だけ待って再送する。
 */
export async function postToDiscord(target: DiscordTarget, content: string): Promise<void> {
  const { url, headers } = requestFor(target);
  const label = target.kind === "webhook" ? "Discord Webhook" : "Discord Bot";
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        content,
        flags: SUPPRESS_EMBEDS,
        allowed_mentions: { parse: [] },
      }),
      signal: AbortSignal.timeout(30_000),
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
