import { describe, expect, it, vi } from "vitest";
import { applyMasks, boxedRuns, boxShown, carryOverMasks, detectMasks, makeManualMasks, makeSpotMask, readFileText, spotNth, spotTerms, undoEdit, type DrawnBox } from "@/lib/deid";
import { asciiDigits, ocrPageFromLines, type Ocr, type OcrLine, type OcrPage } from "@/lib/ocr";

// node에는 createImageBitmap·canvas가 없다 — 사진 → canvas만 가짜로 (OCR 결과 변환·연결은 진짜)
vi.mock("@/lib/ocr", async (orig) => ({
  ...(await orig<typeof import("@/lib/ocr")>()),
  imageCanvas: async () => ({ width: 1000, height: 2000 }) as HTMLCanvasElement,
}));

/** 낱말 하나: 왼쪽 x, 위 y, 폭 w (px), 높이 20 */
const word = (text: string, x: number, y: number, w: number) => ({ text, bbox: { x0: x, y0: y, x1: x + w, y1: y + 20 } });
const LINES: OcrLine[] = [
  { words: [word("신청인", 100, 100, 120), word("홍길동", 240, 100, 120)] },
  { words: [word(" ", 100, 140, 10)] }, // 빈 낱말만 있는 줄은 건너뛴다
  { words: [word("주소", 100, 180, 80), word("가상로", 200, 180, 120)] },
];

describe("OCR 낱말 → 항목", () => {
  it("같은 줄은 공백, 줄 사이는 줄바꿈으로 잇고, 낱말마다 쪽 글자 위치와 % 상자를 단다", () => {
    const pg = ocrPageFromLines(LINES, 1000, 2000);
    expect(pg.text).toBe("신청인 홍길동\n주소 가상로");
    expect(pg.aspect).toBe(2);
    expect(pg.items.map((it) => pg.text.slice(it.start, it.end))).toEqual(["신청인", "홍길동", "주소", "가상로"]);
    expect(pg.items.map((it) => it.str)).toEqual(["신청인", "홍길동", "주소", "가상로"]);
    // 홍길동: x 240px, 폭 120px, 높이 20px → 양쪽 3px(높이의 15%)씩 넓힌다
    const h = pg.items[1];
    expect(h.x).toBeCloseTo(23.7);
    expect(h.w).toBeCloseTo(12.6);
    expect(h.y).toBeCloseTo(4.85);
    expect(h.h).toBeCloseTo(1.3);
  });
  it("쪽 글자는 readPdfText의 정리(공백 줄이기·trim)를 거쳐도 그대로다", () => {
    const { text } = ocrPageFromLines(LINES, 1000, 2000);
    expect(text.replace(/[ \t]+/g, " ").trim()).toBe(text);
  });
});

/** 한 쪽마다 정해 둔 OCR 결과를 돌려주는 가짜 OCR */
const fakeOcr = (pages: OcrPage[]): Ocr => {
  let i = 0;
  return { read: async () => pages[i++], end: async () => {} };
};

describe("사진(jpg·png) 읽기", () => {
  it("1쪽 스캔으로 OCR해 글자와 쪽을 넘긴다", async () => {
    // 글자가 거의 없는 쪽(MIN_CHARS_PER_PAGE 미만)으로 보지 않을 만큼 긴 쪽
    const page = ocrPageFromLines([...LINES, { words: [word("출신국에서의경위를적은진술서의둘째줄입니다", 100, 220, 800)] }], 1000, 2000);
    const onPage = vi.fn();
    const res = await readFileText(new File([new Uint8Array([1])], "a.jpg", { type: "image/jpeg" }), undefined, { ocr: fakeOcr([page]), onPage });
    expect(res).toEqual({ supported: true, scan: true, text: page.text + "\n\n", pages: [page] });
    expect(onPage).toHaveBeenCalledWith(1, 1);
  });
  it("OCR 없이(또는 글자가 거의 없으면) 지금처럼 직접 가리는 스캔", async () => {
    const png = new File([new Uint8Array([1])], "a.png", { type: "image/png" });
    expect(await readFileText(png)).toEqual({ supported: true, scan: true, text: "" });
    const sparse = ocrPageFromLines([{ words: [word("1", 0, 0, 10)] }], 1000, 2000);
    expect(await readFileText(png, undefined, { ocr: fakeOcr([sparse]) })).toEqual({ supported: true, scan: true, text: "" });
  });
  it("HEIC는 지금처럼 안내만", async () => {
    const res = await readFileText(new File([new Uint8Array([1])], "a.heic", { type: "image/heic" }));
    expect(res.supported).toBe(false);
  });
});

describe("스캔 쪽에 그린 상자 → 넘기는 글", () => {
  // 1쪽·2쪽에 같은 이름이 있고, 2쪽 이름에만 상자를 그린다
  const pages = [ocrPageFromLines(LINES, 1000, 2000), ocrPageFromLines(LINES, 1000, 2000)];
  const pageTexts = pages.map((p) => p.text);
  const rawText = pageTexts.map((t) => t + "\n\n").join("");
  // 2쪽 홍길동 자리(x 24~36%, y 5~6%)를 덮는 상자
  const rect = { x: 23, y: 4.5, w: 14, h: 2 };
  const spots = spotTerms(pageTexts[1], boxedRuns(pages[1].items, pageTexts[1], rect)).map(({ term, at }) => ({ term, nth: spotNth(term, pageTexts, 1, at)! }));
  const masks = spots.flatMap((p) => makeSpotMask(p.term, p.nth, rawText) ?? []);

  it("상자 아래 낱말은 그 자리 한 곳만 가린다", () => {
    expect(spots).toEqual([{ term: "홍길동", nth: 1 }]);
    const out = applyMasks(rawText, masks);
    expect(out.match(/홍길동/g)).toHaveLength(1);
    expect(out.indexOf("홍길동")).toBeLessThan(out.indexOf("주소")); // 1쪽 이름은 남는다
  });
  it("되돌리기·×는 상자와 상자로 생긴 마스킹을 같이 지운다", () => {
    const f = new File([""], "scan.pdf");
    const keep: DrawnBox = { x: 0, y: 0, w: 1, h: 1 };
    const box: DrawnBox = { ...rect, maskIds: masks.map((m) => m.id) };
    const other = makeSpotMask("가상로", 0, rawText)!;
    const out = undoEdit({ file: f, pageNo: 2, box }, [other, ...masks], new Map([[f, { 2: [keep, box] }]]));
    expect(out.masks).toEqual([other]);
    expect(out.boxes.get(f)).toEqual({ 2: [keep] });
    expect(applyMasks(rawText, out.masks).match(/홍길동/g)).toHaveLength(2);
  });
});

describe("OCR 음절 끊김 보정", () => {
  // tesseract 한국어처럼 음절마다 끊어 읽은 줄: 틈이 좁은(높이 20의 0.25 미만) 한글은 붙이고, 넓은 틈·영문끼리는 띄운다
  const pg = ocrPageFromLines(
    [
      { words: [word("신청인", 0, 0, 60), word("홍", 70, 0, 20), word("길", 92, 0, 20), word("동", 114, 0, 20), word("에", 136, 0, 20)] },
      { words: [word("2099", 0, 40, 80), word("구", 82, 40, 20), word("단", 104, 40, 20), word("99999", 126, 40, 100)] },
      { words: [word("HONG", 0, 80, 80), word("GILDONG", 82, 80, 140)] },
    ],
    1000,
    2000,
  );
  it("붙인 글자로 이름·사건번호가 잡히고, 낱말 항목은 그대로 쪽 글자 위치를 가리킨다", () => {
    expect(pg.text).toBe("신청인 홍길동에\n2099구단99999\nHONG GILDONG");
    expect(pg.items.map((it) => pg.text.slice(it.start, it.end))).toEqual(pg.items.map((it) => it.str));
    const out = applyMasks(pg.text, detectMasks(pg.text));
    expect(out).not.toMatch(/홍길동|2099구단99999/);
  });
  it("다음 낱말 위까지 길게 잡힌 상자는 다음 낱말 시작에서 자른다", () => {
    // "부" 상자가 "족하다" 끝(x 200)까지 — 잘라야 "부" 가운데가 제자리에 온다
    const p = ocrPageFromLines([{ words: [word("부", 100, 0, 100), word("족", 122, 0, 20), word("하다", 144, 0, 56)] }], 1000, 2000);
    expect(p.text).toBe("부족하다");
    expect(p.items[0].x + p.items[0].w).toBeCloseTo(12.5); // 122px + 여유 3px
  });
  it("스캔 상자는 글자 가운데가 상자 안인 글자만 고른다 (여유 상자가 겹친 옆 글자는 빼고)", () => {
    // "길동" 두 음절 항목을 딱 덮는 상자 — 양옆 "홍"·"에"의 여유 상자와는 겹친다
    const [g, d] = [pg.items[2], pg.items[3]];
    const rect = { x: g.x, y: g.y, w: d.x + d.w - g.x, h: g.h };
    expect(spotTerms(pg.text, boxedRuns(pg.items, pg.text, rect, true)).map((s) => s.term)).toEqual(["길동"]);
    expect(spotTerms(pg.text, boxedRuns(pg.items, pg.text, rect)).map((s) => s.term)).toEqual(["홍길동에"]);
  });
});

describe("상자 연결 마스킹 해제·파일 교체", () => {
  const text = "신청인 홍길동\n주소 가상로\n\n신청인 홍길동\n";
  const spot = makeSpotMask("홍길동", 1, text)!;
  const box: DrawnBox = { x: 0, y: 0, w: 1, h: 1, maskIds: [spot.id] };

  it("연결된 마스킹을 끄면 상자를 숨기고, 다시 켜면 보인다. 마스킹 없이 그린 상자는 늘 보인다", () => {
    expect(boxShown(box, [spot])).toBe(true);
    expect(boxShown(box, [{ ...spot, enabled: false }])).toBe(false);
    expect(boxShown({ x: 0, y: 0, w: 1, h: 1 }, [{ ...spot, enabled: false }])).toBe(true);
  });
  it("파일이 바뀌면 위치·상자 마스킹은 버리고, 입력 칸 마스킹은 새 글에 있으면 이어받는다", () => {
    const typed = makeManualMasks("가상로", text)[0];
    const next = "주소 가상로\n신청인 홍길동\n";
    const out = carryOverMasks(detectMasks(next), [spot, typed], next);
    expect(out.some((m) => m.nth !== undefined)).toBe(false);
    expect(out.find((m) => m.id === typed.id)?.count).toBe(1);
  });
});

describe("OCR 글의 한·영 병기 서식", () => {
  // 음절마다 끊어 읽은 OCR(좁은 틈) → 붙임 보정 후 글에서 가린다
  const syl = (s: string, x: number, y: number) => [...s].map((c, i) => word(c, x + i * 22, y, 20));
  const lines: OcrLine[] = [
    { words: [...syl("불인정번호", 100, 100), word("No.", 230, 100, 40), word("2099-999", 280, 100, 100)] },
    { words: [word("KIM", 100, 140, 50), word("GAJJA", 160, 140, 70), word("MD", 240, 140, 30), ...syl("귀하", 272, 140)] },
    { words: [word("1.", 100, 180, 20), ...syl("성명", 130, 180), word("(Name", 176, 180, 60), word("in", 246, 180, 20), word("Full)", 276, 180, 50), ...syl("홍길동", 328, 180)] },
    { words: [word("2.", 100, 220, 20), ...syl("국적", 130, 220), word("(Nationality)", 176, 220, 120), ...syl("파키스탄", 306, 220)] },
    { words: [word("3.", 100, 260, 20), ...syl("신청일", 130, 260), word("2099", 210, 260, 50), ...syl("년", 262, 260), word("(Year)", 284, 260, 60), word("12", 354, 260, 20), ...syl("월", 376, 260), word("(Month)", 398, 260, 70), word("30", 478, 260, 20), ...syl("일", 500, 260), word("(Day)", 522, 260, 50)] },
  ];
  it("붙임 보정한 OCR 글에서 4종을 가리고 국적은 남긴다", () => {
    const { text } = ocrPageFromLines(lines, 1000, 2000);
    const ms = detectMasks(text);
    const has = (type: string, v: string) => ms.some((m) => m.type === type && m.original === v);
    expect(has("사건번호", "2099-999")).toBe(true);
    expect(has("이름", "KIM GAJJA MD")).toBe(true);
    expect(has("이름", "홍길동")).toBe(true);
    expect(ms.some((m) => m.type === "기타" && m.original.startsWith("2099") && m.original.endsWith("(Day)"))).toBe(true);
    expect(applyMasks(text, ms)).toContain("파키스탄");
  });
});

describe("다른 꼴 숫자·전각 글자 (asciiDigits)", () => {
  it("전각·아랍·페르시아·데바나가리 숫자를 보통 숫자로, 길이는 그대로", () => {
    expect(asciiDigits("880721–52345６7")).toBe("880721–5234567");
    expect(asciiDigits("۲۰۱۹ ٢٠١٩ २०१९")).toBe("2019 2019 2019");
    expect(asciiDigits("ＡＢ：１")).toBe("AB:1");
    expect(asciiDigits("홍길동")).toBe("홍길동");
  });
  it("OCR 쪽 글자에 바로 적용돼 주민번호 패턴이 맞는다", () => {
    const line: OcrLine = { words: [{ text: "880721-52345６7", bbox: { x0: 0, y0: 0, x1: 300, y1: 30 } }] };
    expect(ocrPageFromLines([line], 1000, 1000).text).toBe("880721-5234567");
  });
});
