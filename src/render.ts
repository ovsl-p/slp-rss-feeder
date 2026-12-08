import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import satori, { type Font } from "satori";
import { IMAGE_WIDTH, type ImageNode } from "./digest-image.js";

/** 画像に使うフォント。`npm run fonts` で FONT_DIR に取得する */
const FONT_FILES: { file: string; name: string; weight: 400 | 700 | 900 }[] = [
  { file: "NotoSansJP-Regular.otf", name: "Noto Sans JP", weight: 400 },
  { file: "NotoSansJP-Bold.otf", name: "Noto Sans JP", weight: 700 },
  { file: "NotoSerifJP-Bold.otf", name: "Noto Serif JP", weight: 700 },
  { file: "NotoSerifJP-Black.otf", name: "Noto Serif JP", weight: 900 },
];

export async function loadFonts(dir: string): Promise<Font[]> {
  return Promise.all(
    FONT_FILES.map(async ({ file, name, weight }) => ({
      name,
      weight,
      style: "normal" as const,
      data: await readFile(join(dir, file)),
    })),
  );
}

/** satori で SVG にし、resvg で PNG にする。 */
export async function renderPng(node: ImageNode, fonts: Font[]): Promise<Buffer> {
  const svg = await satori(node as unknown as Parameters<typeof satori>[0], { width: IMAGE_WIDTH, fonts });
  const png = new Resvg(svg, { fitTo: { mode: "original" }, font: { loadSystemFonts: false } }).render().asPng();
  return png;
}
