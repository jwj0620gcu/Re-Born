import { afterEach, describe, expect, it, vi } from "vitest";
import { applyMasks, boxedRuns, makeSpotMask, readFileText, spotNth, spotTerms } from "@/lib/deid";
import { ocrPageFromLines, type Ocr, type OcrPage } from "@/lib/ocr";

// 3쪽 글자 PDF: 1·3쪽은 글자 층이 있고, 2쪽은 글자 층이 없는 이미지 쪽
const TEXT_PAGES: Record<number, string> = {
  1: "신청인 홍길동은 출신국에서 종교 활동을 이유로 위협을 받았다고 진술하였다. 신청인은 귀국하면 다시 위협을 받을 것이라고 두려워한다.",
  2: "",
  3: "출신국 정보에 비추어 보면 국가 보호를 기대하기 어렵다는 보고가 있다. 같은 지역의 다른 사례에서도 경찰은 신고를 받고도 움직이지 않았다.",
};
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 3,
      getPage: async (p: number) => ({
        getTextContent: async () => ({
          items: TEXT_PAGES[p] ? [{ str: TEXT_PAGES[p], transform: [10, 0, 0, 10, 0, 0], width: 300, hasEOL: false }] : [],
        }),
        getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 141 * scale }),
        render: () => ({ promise: Promise.resolve() }),
      }),
      destroy: async () => {},
    }),
  }),
}));

/** 2쪽 OCR: 이름이 1쪽과 같다 */
const word = (text: string, x: number, y: number, w: number) => ({ text, bbox: { x0: x, y0: y, x1: x + w, y1: y + 20 } });
const OCR_PAGE: OcrPage = ocrPageFromLines(
  [
    { words: [word("결정서", 100, 100, 120)] },
    { words: [word("신청인", 100, 140, 120), word("홍길동에", 240, 140, 160), word("대하여", 420, 140, 120), word("다음과", 560, 140, 120)] },
    { words: [word("같이", 100, 180, 80), word("결정한다.", 200, 180, 160)] },
  ],
  1000,
  1410,
);
const fakeOcr = (): Ocr & { reads: number } => {
  const o = { reads: 0, read: async () => (o.reads++, OCR_PAGE), end: async () => {} };
  return o;
};
const pdf = () => new File([new Uint8Array([1])], "mixed.pdf", { type: "application/pdf" });

// node에는 canvas가 없다 — 쪽 이미지 그리기만 가짜로 (measureText 폭 0 → 글자 폭 가중치로 대신)
const stubCanvas = () =>
  vi.stubGlobal("document", {
    createElement: () => ({ width: 0, height: 0, getContext: () => ({ measureText: () => ({ width: 0 }) }) }),
  });
afterEach(() => vi.unstubAllGlobals());

describe("글자 PDF에 섞인 이미지 쪽", () => {
  it("글자가 적은 쪽만 OCR하고, 쪽 순서대로 pdf.js 글자·OCR 글자를 잇는다", async () => {
    stubCanvas();
    const ocr = fakeOcr();
    const onPage = vi.fn();
    const res = await readFileText(pdf(), undefined, { ocr, onPage });
    expect(ocr.reads).toBe(1);
    expect(onPage.mock.calls).toEqual([[1, 1]]); // 스캔 쪽 수 기준 1/1쪽
    expect(res.scan).toBeUndefined(); // 전체 스캔이 아니다
    expect(res.pages).toEqual([null, OCR_PAGE, null]);
    expect(res.text).toBe(`${TEXT_PAGES[1]}\n\n${OCR_PAGE.text}\n\n${TEXT_PAGES[3]}\n\n`);
  });
  it("OCR이 없으면 지금처럼 글자 층만", async () => {
    expect(await readFileText(pdf())).toEqual({ supported: true, text: `${TEXT_PAGES[1]}\n\n${TEXT_PAGES[3]}\n\n` });
  });
  it("스캔 쪽에 그린 상자는 넘기는 글에서 그 쪽 자리만 가린다 (1쪽 같은 이름은 남는다)", async () => {
    stubCanvas();
    const { text: rawText } = await readFileText(pdf(), undefined, { ocr: fakeOcr() });
    const pageTexts = [TEXT_PAGES[1], OCR_PAGE.text, TEXT_PAGES[3]];
    // 2쪽 "홍길동에" 낱말 상자에서 앞 세 글자만 덮는 상자
    const it2 = OCR_PAGE.items.find((i) => i.str === "홍길동에")!;
    const rect = { x: it2.x, y: it2.y, w: it2.w * 0.72, h: it2.h };
    const spots = spotTerms(OCR_PAGE.text, boxedRuns(OCR_PAGE.items, OCR_PAGE.text, rect, true));
    expect(spots.map((s) => s.term)).toEqual(["홍길동"]);
    const masks = spots.flatMap(({ term, at }) => makeSpotMask(term, spotNth(term, pageTexts, 1, at)!, rawText) ?? []);
    const out = applyMasks(rawText, masks);
    expect(out.match(/홍길동/g)).toHaveLength(1);
    expect(out.indexOf("홍길동")).toBeLessThan(out.indexOf("결정서")); // 1쪽 이름은 남고 2쪽 이름만 가려진다
  });
});
