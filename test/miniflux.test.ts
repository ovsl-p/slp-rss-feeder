import { afterEach, describe, expect, it, vi } from "vitest";
import { MinifluxClient } from "../src/miniflux.js";

/** fetch を差し替え、呼ばれたメソッドとパスを記録する */
function stubFetch(responses: Record<string, Response>): string[] {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const key = `${init.method} ${new URL(url).pathname}`;
    calls.push(key);
    const res = responses[key];
    if (!res) throw new Error(`想定していない呼び出し: ${key}`);
    return res;
  });
  return calls;
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const client = new MinifluxClient("http://miniflux.test/", "key");

afterEach(() => vi.unstubAllGlobals());

describe("starEntry", () => {
  it("スターが付いていなければ切り替えて付ける", async () => {
    const calls = stubFetch({
      "GET /v1/entries/10": json({ id: 10, starred: false }),
      "PUT /v1/entries/10/bookmark": new Response(null, { status: 204 }),
    });
    expect(await client.starEntry(10)).toBe("starred");
    expect(calls).toEqual(["GET /v1/entries/10", "PUT /v1/entries/10/bookmark"]);
  });

  it("すでに付いていれば切り替えない（外してしまわない）", async () => {
    const calls = stubFetch({ "GET /v1/entries/11": json({ id: 11, starred: true }) });
    expect(await client.starEntry(11)).toBe("already");
    expect(calls).toEqual(["GET /v1/entries/11"]);
  });

  it("記事が消えていれば missing を返す", async () => {
    stubFetch({ "GET /v1/entries/12": new Response("not found", { status: 404 }) });
    expect(await client.starEntry(12)).toBe("missing");
  });

  it("切り替えに失敗したら例外にする", async () => {
    stubFetch({
      "GET /v1/entries/13": json({ id: 13, starred: false }),
      "PUT /v1/entries/13/bookmark": new Response("forbidden", { status: 403 }),
    });
    await expect(client.starEntry(13)).rejects.toThrow("Miniflux API 403");
  });
});
