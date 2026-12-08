/** メッセージにリンクのプレビューを付けない */
const SUPPRESS_EMBEDS = 1 << 2;

/** Discord の Webhook にメッセージを送る。レート制限にかかったら1回だけ待って再送する。 */
export async function postToDiscord(webhookUrl: string, content: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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
      throw new Error(`Discord Webhook ${res.status} ${res.statusText}: ${(await res.text()).slice(0, 500)}`);
    }
    return;
  }
}
