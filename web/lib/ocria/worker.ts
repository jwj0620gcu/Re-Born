/// <reference lib="webworker" />
/**
 * OCRia-nano-1 Web Worker — 쪽 이미지를 받아 낱말·상자(OcrLine[])를 돌려준다. 화면이 멈추지 않게 따로 돈다.
 * LiteParse WASM과 모델은 앱 경로(/ocr/ocria/)에서만 받는다 — Hugging Face·CDN에 접속하지 않고, 쪽 이미지는 이 기기 밖으로 나가지 않는다.
 */
import type * as LiteParseWasm from "@llamaindex/liteparse-wasm";
import { readPageWords, type OcriaParser } from "./readPage";
import { toGray } from "./wordSheet";

export type OcriaRequest =
  | { type: "init"; base: string }
  | { type: "read"; id: number; width: number; height: number; rgba: ArrayBuffer };
export type OcriaResponse =
  | { type: "ready" }
  | { type: "lines"; id: number; lines: import("../ocr").OcrLine[] }
  | { type: "error"; id?: number; message: string };

let parser: Promise<OcriaParser> | null = null;

async function load(base: string): Promise<OcriaParser> {
  // 번들러를 거치지 않고 앱 경로의 LiteParse를 그대로 불러온다(public/ocr/ocria — scripts/copy-ocr.mjs)
  const lp = (await import(/* webpackIgnore: true */ `${base}/liteparse_wasm.js`)) as typeof LiteParseWasm;
  await lp.default({ module_or_path: `${base}/liteparse_wasm_bg.wasm` });
  // 인식기 넷 다(영문·키릴 / 한·중·일 / 아랍·페르시아·히브리 / 암하라·버마·데바나가리 등 약 17개 문자) — 줄마다 라우터가 고른다.
  // 표 모델(17MB)은 받지 않는다. 파일마다 크기·sha256을 확인한다(verify)
  const ocria = await lp.OcriaNano.fromUrl({ baseUrl: base, scripts: ["latin", "cjk", "rtl", "world"], layout: false, verify: true });
  // dpi는 readPage가 이미지에 적는 해상도와 같아야 다시 늘이거나 줄이지 않는다
  return lp.LiteParse.withOcriaNano({ ocrEnabled: true, outputFormat: "json", dpi: 250 }, ocria) as unknown as OcriaParser;
}

const post = (msg: OcriaResponse) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);

self.onmessage = async (e: MessageEvent<OcriaRequest>) => {
  const msg = e.data;
  if (msg.type === "init") {
    parser ??= load(msg.base);
    try {
      await parser;
      post({ type: "ready" });
    } catch (err) {
      parser = null;
      post({ type: "error", message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  try {
    if (!parser) throw new Error("OCRia가 준비되지 않았어요");
    const img = toGray(new Uint8ClampedArray(msg.rgba), msg.width, msg.height);
    const { lines } = await readPageWords(await parser, img);
    post({ type: "lines", id: msg.id, lines });
  } catch (err) {
    post({ type: "error", id: msg.id, message: err instanceof Error ? err.message : String(err) });
  }
};
