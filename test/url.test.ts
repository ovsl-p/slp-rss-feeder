import { describe, expect, it } from "vitest";
import { normalizeUrl } from "../src/url.js";

describe("normalizeUrl", () => {
  it("http/https、www.、ホスト名の大文字、末尾のスラッシュ、フラグメントを区別しない", () => {
    const expected = "example.com/blog/post";
    expect(normalizeUrl("https://example.com/blog/post")).toBe(expected);
    expect(normalizeUrl("http://www.Example.com/blog/post/#comments")).toBe(expected);
  });

  it("追跡用のパラメータを外し、残りは名前順に並べる", () => {
    expect(normalizeUrl("https://example.com/a?utm_source=hn&b=2&a=1&fbclid=x&ref=top")).toBe("example.com/a?a=1&b=2");
  });

  it("中身を変えるパラメータとパスの大文字小文字は残す", () => {
    expect(normalizeUrl("https://example.com/Item?id=1")).not.toBe(normalizeUrl("https://example.com/Item?id=2"));
    expect(normalizeUrl("https://example.com/Item")).not.toBe(normalizeUrl("https://example.com/item"));
  });

  it("URL として読めなければ元の文字列を返す", () => {
    expect(normalizeUrl(" not a url ")).toBe("not a url");
  });
});
