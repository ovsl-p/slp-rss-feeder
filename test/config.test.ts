import { describe, expect, it } from "vitest";
import { discordTargetFrom, loadEnv } from "../src/config.js";

const baseEnv = {
  MINIFLUX_API_URL: "http://localhost:8080",
  MINIFLUX_API_KEY: "key",
  MINIFLUX_BASE_URL: "https://feeder.example.ts.net",
  FEEDER_DATABASE_URL: "postgres://localhost/feeder",
  LLM_BASE_URL: "https://api.deepseek.com",
  LLM_API_KEY: "key",
  LLM_MODEL: "deepseek-chat",
};

describe("loadEnv", () => {
  it("空の Discord 設定は未設定として扱う", () => {
    const env = loadEnv({ ...baseEnv, DISCORD_WEBHOOK_URL: "", DISCORD_BOT_TOKEN: "", DISCORD_CHANNEL_ID: "" });
    expect(env.DISCORD_WEBHOOK_URL).toBeUndefined();
    expect(env.DISCORD_BOT_TOKEN).toBeUndefined();
    expect(env.DISCORD_CHANNEL_ID).toBeUndefined();
  });

  it("数字でないチャンネル ID は不正", () => {
    expect(() => loadEnv({ ...baseEnv, DISCORD_CHANNEL_ID: "general" })).toThrow();
  });
});

describe("discordTargetFrom", () => {
  it("Webhook だけなら Webhook で送る", () => {
    expect(discordTargetFrom({ DISCORD_WEBHOOK_URL: "https://discord.com/api/webhooks/1/x" })).toEqual({
      kind: "webhook",
      url: "https://discord.com/api/webhooks/1/x",
    });
  });

  it("Bot のトークンとチャンネル ID があれば Bot で送る", () => {
    expect(discordTargetFrom({ DISCORD_BOT_TOKEN: "token", DISCORD_CHANNEL_ID: "123" })).toEqual({
      kind: "bot",
      token: "token",
      channelId: "123",
    });
  });

  it("何も設定されていなければ null", () => {
    expect(discordTargetFrom({})).toBeNull();
  });

  it("Bot の設定が片方だけなら例外", () => {
    expect(() => discordTargetFrom({ DISCORD_BOT_TOKEN: "token" })).toThrow();
    expect(() => discordTargetFrom({ DISCORD_CHANNEL_ID: "123" })).toThrow();
  });

  it("Webhook と Bot の両方があれば例外", () => {
    expect(() =>
      discordTargetFrom({
        DISCORD_WEBHOOK_URL: "https://discord.com/api/webhooks/1/x",
        DISCORD_BOT_TOKEN: "token",
        DISCORD_CHANNEL_ID: "123",
      }),
    ).toThrow();
  });
});
