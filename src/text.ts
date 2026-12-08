const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** HTML からタグを除いた平文にする。LLM に渡す抜粋用で、厳密さは求めない。 */
export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
      if (code.startsWith("#x") || code.startsWith("#X")) {
        return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
      }
      if (code.startsWith("#")) return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
      return ENTITIES[code.toLowerCase()] ?? match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

export function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

/** 見出しの比較用に、記号と空白を除いて正規化する。 */
export function normalizeForCompare(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, "");
}

function bigrams(text: string): Set<string> {
  const chars = Array.from(text);
  const result = new Set<string>();
  if (chars.length === 1) result.add(chars[0]!);
  for (let i = 0; i < chars.length - 1; i++) result.add(chars[i]! + chars[i + 1]!);
  return result;
}

/** 文字バイグラムの Jaccard 係数（0〜1）。日本語でも単語分割なしで比べられる。 */
export function similarity(a: string, b: string): number {
  const x = bigrams(normalizeForCompare(a));
  const y = bigrams(normalizeForCompare(b));
  if (x.size === 0 || y.size === 0) return 0;
  let common = 0;
  for (const gram of x) if (y.has(gram)) common++;
  return common / (x.size + y.size - common);
}
