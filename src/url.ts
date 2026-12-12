/** 記事の中身を変えない、追跡用のクエリパラメータ */
const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "yclid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "ref",
  "ref_src",
  "ref_url",
]);

function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith("utm_") || TRACKING_PARAMS.has(lower);
}

/**
 * リンクに使うため、追跡用のパラメータ（utm_* など）だけを外す。ほかは元の URL のまま変えない。
 * http(s) の URL として読めなければ null を返す。
 */
export function stripTracking(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  for (const name of [...url.searchParams.keys()]) {
    if (isTrackingParam(name)) url.searchParams.delete(name);
  }
  return url.toString();
}

/**
 * 同じ記事を指す URL を同じ文字列にする。重複の判定にだけ使い、リンクには使わない。
 * - http と https、先頭の www.、ホスト名の大文字小文字を区別しない
 * - フラグメントと追跡用のパラメータ（utm_* など）を外し、残りのパラメータは名前順に並べる
 * - 末尾のスラッシュを外す
 * URL として読めなければ、前後の空白を除いた元の文字列を返す。
 */
export function normalizeUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return raw.trim();
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return raw.trim();

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const port = url.port ? `:${url.port}` : "";
  const path = url.pathname.replace(/\/+$/, "");
  const params = [...url.searchParams.entries()]
    .filter(([name]) => !isTrackingParam(name))
    .sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  const query = params.length > 0 ? `?${new URLSearchParams(params).toString()}` : "";
  return `${host}${port}${path}${query}`;
}
