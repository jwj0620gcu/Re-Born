import { describe, expect, it } from "vitest";
import {
  assignSheetText,
  buildSheet,
  disagreement,
  encodeBmp,
  fuseLine,
  groupRows,
  isRtl,
  joinSplitWords,
  segmentWords,
  splitWords,
  toGray,
  type Gray,
} from "@/lib/ocria/wordSheet";

/** 흰 바탕에 검은 사각형(글자 대신)을 그린 회색조 이미지 */
function canvas(width: number, height: number, rects: [number, number, number, number][]): Gray {
  const data = new Uint8Array(width * height).fill(255);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[y * width + x] = 0;
  return { width, height, data };
}
const box = (x0: number, x1: number) => ({ x0, y0: 0, x1, y1: 10 });

describe("낱말 자르기 (segmentWords)", () => {
  it("글자 높이 대비 넓은 틈에서만 자른다 — 음절 사이 좁은 틈은 잇는다", () => {
    // 글자 높이 20px: 음절 틈 3px(0.15), 낱말 틈 10px(0.5)
    const img = canvas(200, 40, [[10, 10, 30, 30], [33, 10, 53, 30], [63, 10, 83, 30], [86, 10, 106, 30]]);
    const words = segmentWords(img, { x0: 0, y0: 0, x1: 200, y1: 40 });
    expect(words.map((w) => [w.x0, w.x1])).toEqual([[10, 53], [63, 106]]);
    expect(words[0].y0).toBe(10);
    expect(words[0].y1).toBe(30);
  });
  it("표 세로선(줄 높이를 채우는 선)은 글자로 보지 않는다", () => {
    const img = canvas(200, 40, [[0, 0, 2, 40], [10, 10, 30, 30], [100, 0, 102, 40], [120, 10, 140, 30]]);
    expect(segmentWords(img, { x0: 0, y0: 0, x1: 200, y1: 40 }).map((w) => [w.x0, w.x1])).toEqual([[10, 30], [120, 140]]);
  });
});

describe("두 읽기 합치기 (fuseLine)", () => {
  it("한·영 섞인 줄: 영문은 낱말 읽기, 한글 조사는 줄 읽기", () => {
    // 줄 읽기는 한글 인식기라 영문이 깨지고, 낱말 읽기는 라틴 인식기라 조사 "는"을 "E"로 읽는다
    expect(fuseLine("신청인KIMGAJA는2019년", ["신청인", "KIM", "GAJJAE", "201"])).toEqual(["신청인", "KIM", "GAJJA는", "2019년"]);
  });
  it("낱말 읽기가 놓친 한 글자 조각은 빈 조각 자리에 줄 읽기 글자로 채운다", () => {
    expect(fuseLine("신청인은두차례", ["신청인은", "", "차례"])).toEqual(["신청인은", "두", "차례"]);
  });
  it("줄 읽기에만 있는 영문(깨진 글자)은 버린다", () => {
    expect(fuseLine("(Narme in Ful)", ["(Name", "in", "Full)"])).toEqual(["(Name", "in", "Full)"]);
  });
  it("한글끼리 다르면 줄 읽기를 믿는다", () => {
    expect(fuseLine("생년월일", ["생년원일"])).toEqual(["생년월일"]);
  });
  it("낱말 읽기에만 있는 한글·한자·가나는 이웃 줄이 섞여 든 잡글자로 보고 버린다", () => {
    expect(fuseLine("활동하였습니다", ["활동하였습니다作", "レロン"])).toEqual(["활동하였습니다", ""]);
  });
  it("낱말 읽기의 조각 안 띄어쓰기는 남긴다", () => {
    expect(fuseLine("Iparticipatedin", ["I participated in"])).toEqual(["I participated in"]);
  });
});

describe("잘못 갈린 조각 다시 잇기 (joinSplitWords)", () => {
  const w = (text: string, x0: number, x1: number) => ({ text, bbox: { x0, y0: 0, x1, y1: 20 } });
  it("숫자 1의 넓은 여백으로 갈린 번호·날짜를 잇는다", () => {
    expect(joinSplitWords([w("88072", 0, 50), w("1-5234567", 58, 150)], "88072 1-5234567").map((x) => x.text)).toEqual(["880721-5234567"]);
    expect(joinSplitWords([w(":1", 0, 10), w("990년", 25, 60)], "생년월일: 1990년").map((x) => x.text)).toEqual([":1990년"]);
  });
  it("마침표로 갈린 전자우편은 줄 읽기에 붙어 있으면 잇는다", () => {
    const out = joinSplitWords([w("m.", 0, 10), w("hassan@example", 30, 120), w(".", 135, 138), w("com", 150, 170)], "m.hassan@example.com");
    expect(out.map((x) => x.text)).toEqual(["m.hassan@example.com"]);
  });
  it("띄어 쓴 영문 낱말과 한글 낱말은 그대로 둔다", () => {
    expect(joinSplitWords([w("Kim", 0, 30), w("Gajja", 40, 90)], "Kim Gajja").map((x) => x.text)).toEqual(["Kim", "Gajja"]);
    expect(joinSplitWords([w("3월", 0, 30), w("15일", 40, 80)], "3월15일").map((x) => x.text)).toEqual(["3월", "15일"]);
  });
});

describe("표 칸 잇기·상자 나누기", () => {
  it("나란한 칸은 한 줄로, 위아래로 기운 두 줄은 따로 (groupRows)", () => {
    const cell = (t: string, x0: number, x1: number, y0: number) => ({ text: t, bbox: { x0, y0, x1, y1: y0 + 20 } });
    const rows = groupRows([[cell("성명", 0, 40, 0)], [cell("아무개", 100, 160, 2)], [cell("다음줄", 0, 200, 12)]]);
    expect(rows.map((r) => r.map((x) => x.text))).toEqual([["성명", "아무개"], ["다음줄"]]);
  });
  it("띄어쓰기가 든 글자는 글자 수에 비례한 상자로 나눈다 (splitWords)", () => {
    const out = splitWords("ab cd", box(0, 50));
    expect(out.map((x) => x.text)).toEqual(["ab", "cd"]);
    expect(out[0].bbox.x1).toBe(20);
    expect(out[1].bbox.x0).toBe(30);
  });
  it("disagreement: 공백을 무시한 편집거리 비율", () => {
    expect(disagreement("가 나다", "가나다")).toBe(0);
    expect(disagreement("abcd", "abxx")).toBe(0.5);
  });
});

describe("시트 쌓기·BMP", () => {
  it("조각을 한 줄에 하나씩 쌓고, 읽은 항목을 가운데 높이로 조각에 붙인다", () => {
    const img = canvas(100, 30, [[5, 5, 25, 25], [60, 5, 90, 25]]);
    const sheet = buildSheet(img, [{ x0: 5, y0: 5, x1: 25, y1: 25 }, { x0: 60, y0: 5, x1: 90, y1: 25 }]);
    expect(sheet.rows).toHaveLength(2);
    expect(sheet.rows[1].y0).toBeGreaterThan(sheet.rows[0].y1);
    // 시트 픽셀 = pt (pxPerPt 1)
    const items = [
      { text: "둘째", x: 16, y: sheet.rows[1].y0, width: 30, height: 20 },
      { text: "첫째", x: 16, y: sheet.rows[0].y0, width: 20, height: 20 },
    ];
    expect(assignSheetText(sheet, items, 1)).toEqual(["첫째", "둘째"]);
  });
  it("BMP 머리: 크기·8비트·해상도", () => {
    const bmp = encodeBmp({ width: 3, height: 2, data: new Uint8Array(6) }, 254);
    const v = new DataView(bmp.buffer);
    expect(String.fromCharCode(bmp[0], bmp[1])).toBe("BM");
    expect(v.getInt32(18, true)).toBe(3);
    expect(v.getInt32(22, true)).toBe(2);
    expect(v.getUint16(28, true)).toBe(8);
    expect(v.getInt32(38, true)).toBe(10000); // 254dpi = 10000 px/m
    expect(bmp.length).toBe(14 + 40 + 1024 + 4 * 2); // 줄 4바이트 맞춤
  });
  it("toGray: RGBA → 밝기", () => {
    expect([...toGray(new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]), 2, 1).data]).toEqual([255, 0]);
  });
});

describe("오른쪽→왼쪽 문자 줄 (아랍·페르시아·히브리)", () => {
  it("splitWords: 첫 낱말 상자가 오른쪽 끝", () => {
    const out = splitWords("من کشور خود", box(0, 110));
    expect(out.map((x) => x.text)).toEqual(["من", "کشور", "خود"]);
    expect(out[0].bbox.x1).toBe(110);
    expect(out[2].bbox.x0).toBe(0);
  });
  it("groupRows: 줄 안 낱말을 오른쪽부터 읽는 순서로 둔다", () => {
    const at = (t: string, x0: number, x1: number) => ({ text: t, bbox: { x0, y0: 0, x1, y1: 20 } });
    expect(groupRows([[at("کشور", 40, 80), at("من", 90, 110), at("خود", 0, 30)]]).map((r) => r.map((w) => w.text))).toEqual([["من", "کشور", "خود"]]);
  });
  it("isRtl: 아랍 글자가 더 많은 줄만", () => {
    expect(isRtl("لقد غادرت 2019")).toBe(true);
    expect(isRtl("Name: علی Hassan Mohammed")).toBe(false);
    expect(isRtl("성명 아무개")).toBe(false);
  });
});
