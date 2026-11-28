/**
 * OCRia-nano-1로 쪽 하나 읽기: ① 쪽 전체로 줄 상자를 찾고 ② 줄을 낱말 조각으로 잘라 ③ 낱말 시트를 한 번 더 읽는다.
 * 결과는 tesseract 경로와 같은 OcrLine[](줄마다 낱말·픽셀 상자) — lib/ocr.ts의 ocrPageFromLines가 그대로 쪽 글자로 만든다.
 */
import type { OcrLine } from "../ocr";
import { assignSheetText, buildSheet, disagreement, encodeBmp, fuseLine, groupRows, joinSplitWords, segmentWords, splitWords, type Gray, type ParsedItem, type PxBox } from "./wordSheet";

/** LiteParse(WASM)에서 쓰는 부분 — 이미지 바이트 → 쪽 크기(pt)와 줄 항목 */
export interface OcriaParser {
  parse(bytes: Uint8Array): Promise<{ pages: { width: number; height: number; textItems: ParsedItem[] }[] }>;
}

/** BMP 머리에 적는 해상도 = LiteParse가 쪽을 그릴 해상도(LiteParse 설정 dpi와 같게 — 다시 늘리거나 줄이지 않게) */
export const OCRIA_DPI = 250;
/** 시트 한 장의 최대 높이(px). 넘으면 여러 장으로 나눠 읽는다 */
const SHEET_MAX_H = 8000;

/**
 * 낱말 읽기를 믿는 한계. 깨끗한 줄에서 두 읽기는 띄어쓰기와 섞인 문자 몇 글자만 다르다.
 * 기울어진 사진은 줄 상자가 이웃 줄과 겹쳐 조각이 엉망이 되고 낱말 읽기가 크게 어긋난다 — 그때는 줄 읽기를 쓴다.
 */
export const MAX_DISAGREEMENT = 0.3;

/**
 * 낱말 시트로 다시 읽을 줄: 한글과 영문이 섞였거나(섞인 문자 인식), 띄어쓰기 없는 한글이 길게 이어질 때(빠진 띄어쓰기).
 * 영문만 있거나 띄어쓰기가 제대로 된 줄은 줄 읽기로 충분하다 — 시트 읽기는 쪽당 시간을 두 배 가까이 늘린다.
 */
export function needsWordSheet(lineText: string): boolean {
  const t = lineText.trim();
  if (/[가-힣]/.test(t) && /[A-Za-z].*[A-Za-z]/.test(t)) return true;
  return (t.match(/[가-힣]+/g) ?? []).some((run) => run.length >= 8);
}

/** 줄 상자를 위아래로 조금 넓힌다 — OCRia 줄 상자는 잉크에 꼭 맞아 받침·꼬리가 잘릴 수 있다 */
const LINE_PAD = 0.15;

export interface ReadStats {
  lines: number;
  words: number;
  /** 낱말 읽기를 버리고 줄 읽기를 쓴 줄 (못 읽었거나 줄 읽기와 너무 달라서 — 기울어진 사진 등) */
  fallbackLines: number;
}

export interface ReadOptions {
  /** 낱말 틈 문턱(글자 높이 대비) — 기본 WORD_GAP_RATIO */
  gapRatio?: number;
  /** 낱말 읽기가 줄 읽기와 이만큼 넘게 다르면 줄 읽기를 쓴다 — 기본 MAX_DISAGREEMENT */
  maxDisagreement?: number;
  /** false면 낱말 시트 없이 줄 읽기만 (비교·빠른 경로용). "needed"면 필요한 줄만(needsWordSheet). 기본 "needed" */
  wordSheet?: boolean | "needed";
}

export async function readPageWords(parser: OcriaParser, img: Gray, opts: ReadOptions = {}): Promise<{ lines: OcrLine[]; stats: ReadStats }> {
  const first = (await parser.parse(encodeBmp(img, OCRIA_DPI))).pages[0];
  if (!first) return { lines: [], stats: { lines: 0, words: 0, fallbackLines: 0 } };
  const s = img.width / first.width;
  const lineBoxes = first.textItems
    .filter((it) => it.text.trim())
    .map((it) => {
      const pad = it.height * s * LINE_PAD;
      const box: PxBox = { x0: it.x * s - pad, y0: it.y * s - pad, x1: (it.x + it.width) * s + pad, y1: (it.y + it.height) * s + pad };
      const use = opts.wordSheet === true || (opts.wordSheet !== false && needsWordSheet(it.text));
      return { item: it, box, words: use ? segmentWords(img, box, opts.gapRatio) : [] };
    });
  if (opts.wordSheet === false) {
    const lines = groupRows(lineBoxes.map((l) => splitWords(l.item.text, l.box))).map((words) => ({ words }));
    return { lines, stats: { lines: lineBoxes.length, words: 0, fallbackLines: 0 } };
  }
  const all = lineBoxes.flatMap((l) => l.words);
  const texts = await readSheets(parser, img, all);
  let k = 0;
  let fallbackLines = 0;
  const maxDis = opts.maxDisagreement ?? MAX_DISAGREEMENT;
  const perLine = lineBoxes.map((l) => {
    // 시트로 다시 읽지 않은 줄은 줄 읽기 그대로(낱말 상자는 글자 수로 추정)
    if (!l.words.length) return splitWords(l.item.text, l.box);
    const raw = l.words.map(() => texts[k++] ?? "");
    // 줄 전체 읽기와 낱말 읽기를 글자 단위로 합친다 (한글은 줄 읽기, 영문은 낱말 읽기, 빠진 한 글자 조각은 줄 읽기에서)
    const fused = fuseLine(l.item.text, raw);
    const words = joinSplitWords(l.words.flatMap((b, i) => splitWords(fused[i], b)), l.item.text);
    // 믿을지는 합치기 전 낱말 읽기로 판단한다 — 합친 글자는 줄 읽기를 닮아 어긋남이 가려진다
    if (words.length && disagreement(l.item.text, raw.join("")) <= maxDis) return words;
    // 낱말 읽기를 못 믿으면 줄 읽기를 쓴다 — 글자를 잃지 않게. 낱말 상자는 글자 수로 나눠 추정
    fallbackLines++;
    return splitWords(l.item.text, l.box);
  });
  const lines: OcrLine[] = groupRows(perLine).map((words) => ({ words }));
  return { lines, stats: { lines: lineBoxes.length, words: all.length, fallbackLines } };
}

/** 낱말 조각들을 시트(들)로 쌓아 읽고, 조각 순서대로 글자를 돌려준다 */
async function readSheets(parser: OcriaParser, img: Gray, words: PxBox[]): Promise<string[]> {
  const out: string[] = [];
  let batch: PxBox[] = [];
  let h = 0;
  const flush = async () => {
    if (!batch.length) return;
    const sheet = buildSheet(img, batch);
    const page = (await parser.parse(encodeBmp(sheet.image, OCRIA_DPI))).pages[0];
    out.push(...(page ? assignSheetText(sheet, page.textItems, sheet.image.width / page.width) : batch.map(() => "")));
    batch = [];
    h = 0;
  };
  for (const b of words) {
    const bh = (b.y1 - b.y0) * 2 + 16;
    if (h + bh > SHEET_MAX_H) await flush();
    batch.push(b);
    h += bh;
  }
  await flush();
  return out;
}
