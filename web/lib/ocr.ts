// 스캔 PDF·사진의 글자를 브라우저 안에서 읽는다 (tesseract.js).
// worker·wasm 코어·언어 데이터는 모두 앱의 public/ocr/에서 받는다 — 기본값(jsdelivr CDN)을 쓰지 않는다.
// 쪽 이미지와 읽은 글자는 브라우저 메모리에만 있고 어디로도 보내지 않는다.

/** 미리보기 PDF 항목과 같은 모양: 낱말 하나, 쪽 크기 대비 %, 쪽 글자(text)에서의 [start, end) */
export interface OcrItem {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
  start: number;
  end: number;
}
/** OCR 한 쪽: 쪽 글자, 낱말 상자, 쪽 세로/가로 비율 */
export interface OcrPage {
  text: string;
  items: OcrItem[];
  aspect: number;
}

/** 파일 하나의 쪽별 OCR (쪽 번호 - 1). null = 글자 층이 있어 pdf.js로 읽은 쪽 — 글자 PDF에 이미지 쪽이 섞였을 때 */
export type FileOcr = (OcrPage | null)[];

type Box ={ x0: number; y0: number; x1: number; y1: number };
/** tesseract 결과 중 쓰는 부분: 줄마다 낱말과 그 상자(이미지 px) */
export type OcrLine = { words: { text: string; bbox: Box }[] };

/** 상자를 낱말 높이의 이 비율만큼 넓힌다 — OCR 상자는 잉크에 꼭 맞아 덜 가리지 않게 */
const PAD_RATIO = 0.15;
/**
 * 한글 낱말 사이 틈이 줄 글자 높이의 이 비율보다 좁으면 띄어쓰기가 아니라 붙여 쓴 글자로 본다.
 * tesseract 한국어는 "홍길동에"를 "홍 길 동 에", "2099구단99999"를 "2099 구 단 99999"처럼 음절마다 끊어 읽는다 —
 * 그대로 두면 이름·사건번호 패턴이 못 찾는다. 실측(가짜 스캔 2쪽): 음절 틈 0~0.2, 띄어쓰기 0.3~0.6.
 * shortcut: 틈만 보는 추정이라 좁게 띄운 낱말은 붙고 넓게 쓴 음절은 떨어진다 — 놓침이 보고되면 형태소 기준으로 바꾼다.
 */
const JOIN_GAP_RATIO = 0.25;
const HANGUL = /[가-힣]/;

/**
 * OCR 줄·낱말 → 쪽 글자 + 낱말 항목. 같은 줄 낱말은 " "(틈이 좁은 한글 음절은 붙여서), 줄 사이는 "\n"으로 잇는다.
 * readPdfText의 정리(공백 줄이기·trim)를 거쳐도 그대로인 글자를 만들어, 쪽 글자가 rawText의 그 쪽 부분과 같다.
 */
export function ocrPageFromLines(lines: readonly OcrLine[], width: number, height: number): OcrPage {
  let text = "";
  const items: OcrItem[] = [];
  for (const line of lines) {
    const kept = line.words.map((w) => ({ ...w, text: w.text.replace(/\s+/g, "") })).filter((w) => w.text);
    // tesseract가 가끔 낱말 상자를 다음 낱말들 위까지 길게 준다("부" 상자가 "부족하다." 전체) — 오른쪽 끝을 다음 낱말 시작에서 자른다
    const words = kept.map((w, i) => {
      const next = kept[i + 1]?.bbox.x0;
      return next !== undefined && next > w.bbox.x0 && next < w.bbox.x1 ? { ...w, bbox: { ...w.bbox, x1: next } } : w;
    });
    if (!words.length) continue;
    if (text) text += "\n";
    // 줄 글자 높이 = 낱말 높이의 가운데 값 (쉼표·괄호처럼 낮거나 높은 낱말에 흔들리지 않게)
    const hs = words.map((w) => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b);
    const lineH = hs[hs.length >> 1];
    for (const [i, w] of words.entries()) {
      const prev = words[i - 1];
      // 영문·숫자끼리는 띄어 둔다("HONG GILDONG") — 한쪽이 한글일 때만 붙인다
      const glued = prev && (HANGUL.test(prev.text.at(-1)!) || HANGUL.test(w.text[0])) && w.bbox.x0 - prev.bbox.x1 < lineH * JOIN_GAP_RATIO;
      if (i && !glued) text += " ";
      const pad = (w.bbox.y1 - w.bbox.y0) * PAD_RATIO;
      const x0 = Math.max(0, w.bbox.x0 - pad);
      const y0 = Math.max(0, w.bbox.y0 - pad);
      const x1 = Math.min(width, w.bbox.x1 + pad);
      const y1 = Math.min(height, w.bbox.y1 + pad);
      items.push({
        str: w.text,
        x: (x0 / width) * 100,
        y: (y0 / height) * 100,
        w: ((x1 - x0) / width) * 100,
        h: ((y1 - y0) / height) * 100,
        start: text.length,
        end: text.length + w.text.length,
      });
      text += w.text;
    }
  }
  return { text, items, aspect: height / width };
}

/** 업로드 묶음 하나가 쓰는 OCR. worker는 처음 쓸 때 하나 만들어 쪽들에 재사용하고, end()로 끝낸다 */
export interface Ocr {
  read(canvas: HTMLCanvasElement): Promise<OcrPage>;
  end(): Promise<void>;
}

export function createOcr(): Ocr {
  let worker: Promise<import("tesseract.js").Worker> | null = null;
  const start = async () => {
    const { createWorker, OEM } = await import("tesseract.js");
    const base = `${location.origin}/ocr`;
    // tessdata_fast에는 legacy 모델이 없어 LSTM 전용
    return createWorker(["kor", "eng"], OEM.LSTM_ONLY, {
      workerPath: `${base}/worker.min.js`,
      corePath: `${base}/core`, // worker 안 importScripts라 절대 URL
      langPath: `${base}/lang`, // kor.traineddata.gz, eng.traineddata.gz
      workerBlobURL: false, // blob worker 대신 같은 출처 파일
    });
  };
  return {
    async read(canvas) {
      worker ??= start();
      const { data } = await (await worker).recognize(canvas, {}, { blocks: true });
      const lines = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
      return ocrPageFromLines(lines, canvas.width, canvas.height);
    },
    async end() {
      const w = worker;
      worker = null;
      if (w) await (await w.catch(() => null))?.terminate();
    },
  };
}

/** 사진(jpg·png) → canvas. EXIF 회전을 적용해 <img>로 보이는 방향과 OCR 좌표를 맞춘다 */
export async function imageCanvas(file: File): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const canvas = document.createElement("canvas");
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  canvas.getContext("2d")?.drawImage(bmp, 0, 0);
  bmp.close();
  return canvas;
}
