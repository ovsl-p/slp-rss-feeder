import { z } from "zod";
import type { ChatMessage } from "./scoring.js";

const ChatResponseSchema = z.object({
  choices: z
    .array(z.object({ message: z.object({ content: z.string().nullable() }).loose() }).loose())
    .min(1),
});

/** OpenAI 互換の Chat Completions API（DeepSeek など）を呼ぶ。 */
export class ChatClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  /** JSON モードで1回呼び、返答の本文を返す。429 と 5xx は1回だけ再試行する。 */
  async completeJson(messages: ChatMessage[]): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${this.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          temperature: 0.2,
          response_format: { type: "json_object" },
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if ((res.status === 429 || res.status >= 500) && attempt === 0) {
        await sleep(2_000);
        continue;
      }
      if (!res.ok) {
        throw new Error(`LLM API ${res.status} ${res.statusText}: ${(await res.text()).slice(0, 500)}`);
      }
      const body = ChatResponseSchema.parse(await res.json());
      const content = body.choices[0]?.message.content;
      if (!content) throw new Error("LLM の返答が空でした");
      return content;
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
