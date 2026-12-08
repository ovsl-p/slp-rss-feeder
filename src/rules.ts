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

export interface CompiledRule {
  source: string;
  regex: RegExp;
}

export function compileRules(patterns: string[]): CompiledRule[] {
  return patterns.map((source) => ({ source, regex: new RegExp(source, "iu") }));
}

/** 当たったパターンを返す。当たらなければ null。 */
export function matchBlockedTitle(title: string, rules: CompiledRule[]): string | null {
  const normalized = title.normalize("NFKC");
  for (const rule of rules) {
    if (rule.regex.test(normalized)) return rule.source;
  }
  return null;
}
