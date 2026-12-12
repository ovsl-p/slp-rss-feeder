/**
 * タイトルだけで判断できる煽り見出しのパターン。LLM に渡す前に落とす。
 * 設定ファイルの rules.blockTitlePatterns で置き換えられる。
 */
export const DEFAULT_BLOCK_TITLE_PATTERNS: string[] = [
  "\\d+\\s*選",
  "衝撃",
  "知らないと(損|ヤバい|やばい)",
  "[!！][?？]|[?？][!！]",
  "閲覧注意",
  "まとめ(ました)?$",
  "【(悲報|朗報|速報|衝撃|驚愕)】",
  "絶対に?(見|読)",
  "you won'?t believe",
];

/**
 * 元記事が SNS の投稿である URL のパターン。裏付けのない主張が多く、真偽を毎回確かめるのは負担なので、採点せずに落とす。
 * 大事な話なら、あとでニュースサイトやブログが記事にする。設定ファイルの rules.blockUrlPatterns で置き換えられる。
 * プロフィールのページなどは対象にせず、投稿そのものの URL だけに当てる。
 */
export const DEFAULT_BLOCK_URL_PATTERNS: string[] = [
  // X（Twitter）と、その埋め込み用のミラー
  "^https?://([a-z0-9-]+\\.)*(twitter|x|fxtwitter|vxtwitter|fixupx)\\.com/[^/]+/status(es)?/\\d+",
  "^https?://([a-z0-9-]+\\.)*(twitter|x)\\.com/i/(web/)?status/\\d+",
  // Bluesky
  "^https?://([a-z0-9-]+\\.)*bsky\\.app/profile/[^/]+/post/",
  // Threads
  "^https?://(www\\.)?threads\\.(net|com)/@[^/]+/post/",
  // Mastodon（どのサーバーでも https://<サーバー>/@<ユーザー>/<18桁ほどの数字> の形）
  "^https?://[^/]+/@[^/]+/\\d{15,}/?$",
  // Misskey（misskey.io など、ホスト名に misskey を含むサーバーの https://<サーバー>/notes/<ID>）
  "^https?://[^/]*misskey[^/]*/notes/[0-9a-z]+",
];

/** blocked_by に入れるとき、URL のルールで落としたことがわかるように付ける */
export const URL_RULE_PREFIX = "url:";

export interface CompiledRule {
  source: string;
  regex: RegExp;
}

export function compileRules(patterns: string[]): CompiledRule[] {
  return patterns.map((source) => ({ source, regex: new RegExp(source, "iu") }));
}

/** タイトルに当たったパターンを返す。当たらなければ null。 */
export function matchBlockedTitle(title: string, rules: CompiledRule[]): string | null {
  const normalized = title.normalize("NFKC");
  for (const rule of rules) {
    if (rule.regex.test(normalized)) return rule.source;
  }
  return null;
}

/** 元記事の URL に当たったパターンを、URL_RULE_PREFIX を付けて返す。当たらなければ null。 */
export function matchBlockedUrl(url: string, rules: CompiledRule[]): string | null {
  const trimmed = url.trim();
  for (const rule of rules) {
    if (rule.regex.test(trimmed)) return `${URL_RULE_PREFIX}${rule.source}`;
  }
  return null;
}
