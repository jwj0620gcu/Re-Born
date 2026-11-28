// 스캔 PDF·사진의 글자를 브라우저 안에서 읽는다 (OCRia-nano-1, 못 쓰면 tesseract.js).
// worker·wasm·모델·언어 데이터는 모두 앱의 public/ocr/에서 받는다 — CDN·Hugging Face에서 받지 않는다.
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

/** 숫자 "0" 자리: 전각(０)·아랍(٠)·페르시아(۰)·데바나가리(०)·벵골(০)·태국(๐)·버마(၀)·크메르(០) */
const DIGIT_ZEROS = [0xff10, 0x0660, 0x06f0, 0x0966, 0x09e6, 0x0e50, 0x1040, 0x17e0];
/**
 * OCR이 내놓은 다른 꼴 숫자·전각 영문/기호를 보통 글자로: "52345６7" → "5234567", "۲۰۱۹" → "2019", "ＡＢ：" → "AB:".
 * 비식별 규칙은 보통 숫자·영문만 찾는다 — 한·중 인식기는 숫자를 전각으로, 아랍 인식기는 아랍 숫자로 읽기도 한다.
 * 한 글자를 한 글자로만 바꿔(길이 그대로) 낱말 상자와 글자 위치가 어긋나지 않는다.
 */
export function asciiDigits(s: string): string {
  let out = "";
  for (const c of s) {
    const cp = c.codePointAt(0)!;
    const zero = DIGIT_ZEROS.find((z) => cp >= z && cp <= z + 9);
    if (zero !== undefined) out += String(cp - zero);
    else if (cp >= 0xff01 && cp <= 0xff5e) out += String.fromCharCode(cp - 0xfee0);
    else if (cp === 0x3000) out += " ";
    else out += c;
  }
  return out;
}

/**
 * OCR 줄·낱말 → 쪽 글자 + 낱말 항목. 같은 줄 낱말은 " "(틈이 좁은 한글 음절은 붙여서), 줄 사이는 "\n"으로 잇는다.
 * readPdfText의 정리(공백 줄이기·trim)를 거쳐도 그대로인 글자를 만들어, 쪽 글자가 rawText의 그 쪽 부분과 같다.
 */
export function ocrPageFromLines(lines: readonly OcrLine[], width: number, height: number): OcrPage {
  let text = "";
  const items: OcrItem[] = [];
  for (const line of lines) {
    const kept = line.words.map((w) => ({ ...w, text: asciiDigits(w.text).replace(/\s+/g, "") })).filter((w) => w.text);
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

/**
 * 스캔 OCR 엔진. 기본은 OCRia-nano-1(LlamaIndex, lib/ocria) — 표·휴대폰 사진·흐린 한글 스캔을 tesseract보다 잘 읽는다.
 * NEXT_PUBLIC_OCR_ENGINE=tesseract면 tesseract만 쓴다. OCRia를 못 불러오거나 한 쪽을 못 읽으면 그 쪽은 tesseract로 읽는다.
 */
const ENGINE = process.env.NEXT_PUBLIC_OCR_ENGINE === "tesseract" ? "tesseract" : "ocria";
/** OCRia 준비(WASM 23MB + 모델 6.5MB 첫 다운로드 포함)를 기다리는 한도 — 넘으면 tesseract로 */
const OCRIA_INIT_MS = 120_000;

export function createOcr(): Ocr {
  const tesseract = createTesseractOcr();
  if (ENGINE === "tesseract" || typeof Worker === "undefined") return tesseract;
  let ocria: Promise<Ocr | null> | null = null;
  return {
    async read(canvas) {
      ocria ??= createOcriaOcr().catch((err: unknown) => {
        // 원인 파악용 (쪽 내용·파일 이름은 남기지 않음)
        console.warn("[ocr] OCRia를 불러오지 못해 tesseract로 읽어요:", err);
        return null;
      });
      const engine = await ocria;
      if (engine) {
        try {
          return await engine.read(canvas);
        } catch (err) {
          console.warn("[ocr] OCRia가 이 쪽을 못 읽어 tesseract로 읽어요:", err);
        }
      }
      return tesseract.read(canvas);
    },
    async end() {
      const o = ocria;
      ocria = null;
      await Promise.all([o?.then((e) => e?.end()), tesseract.end()]);
    },
  };
}

/** OCRia-nano-1: Web Worker(lib/ocria/worker.ts)에서 돌린다. 쪽 이미지는 이 기기 안에서만 오간다 */
async function createOcriaOcr(): Promise<Ocr> {
  const worker = new Worker(new URL("./ocria/worker.ts", import.meta.url), { type: "module" });
  const pending = new Map<number, { resolve: (lines: OcrLine[]) => void; reject: (err: Error) => void }>();
  let nextId = 0;
  type Res = import("./ocria/worker").OcriaResponse;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("OCRia 준비 시간 초과")), OCRIA_INIT_MS);
    worker.onmessage = (e: MessageEvent<Res>) => {
      const m = e.data;
      if (m.type === "ready") {
        clearTimeout(timer);
        resolve();
      } else if (m.type === "error" && m.id === undefined) {
        clearTimeout(timer);
        reject(new Error(m.message));
      }
    };
    worker.onerror = (e) => {
      clearTimeout(timer);
      reject(new Error(e.message || "OCRia worker 오류"));
    };
    worker.postMessage({ type: "init", base: `${location.origin}/ocr/ocria` } satisfies import("./ocria/worker").OcriaRequest);
  }).catch((err: unknown) => {
    worker.terminate();
    throw err;
  });
  worker.onmessage = (e: MessageEvent<Res>) => {
    const m = e.data;
    if (m.type === "ready" || m.id === undefined) return;
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.type === "lines") p.resolve(m.lines);
    else p.reject(new Error(m.message));
  };
  return {
    async read(canvas) {
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas 2d를 쓸 수 없어요");
      const { width, height } = canvas;
      const rgba = ctx.getImageData(0, 0, width, height).data.buffer;
      const id = nextId++;
      const lines = await new Promise<OcrLine[]>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        // 쪽 픽셀은 복사하지 않고 worker로 넘긴다(transfer)
        worker.postMessage({ type: "read", id, width, height, rgba } satisfies import("./ocria/worker").OcriaRequest, [rgba]);
      });
      return ocrPageFromLines(lines, width, height);
    },
    async end() {
      for (const p of pending.values()) p.reject(new Error("OCR을 끝냈어요"));
      pending.clear();
      worker.terminate();
    },
  };
}

function createTesseractOcr(): Ocr {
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
