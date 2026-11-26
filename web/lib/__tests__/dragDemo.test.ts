import { describe, expect, it } from "vitest";
import { demoTarget } from "@/components/intake/PdfMaskPreview";

const item = (str: string, x: number, y: number, w: number) => ({ str, x, y, w, h: 3, start: 0, end: str.length });

describe("끌어서 가리기 시범을 보여 줄 낱말 고르기", () => {
  it("아직 안 가린 낱말 중 숫자가 든 것을 먼저 고른다", () => {
    const items = [item("거래정보", 5, 10, 12), item("12345678", 70, 20, 16), item("신한", 85, 30, 6)];
    const box = demoTarget(items, [[], [], []]);
    expect(box && box.x < 70 && box.x + box.w > 86).toBe(true); // 숫자 낱말을 여유 있게 덮는다
  });
  it("이미 가린 낱말은 건너뛴다", () => {
    const items = [item("12345678", 70, 20, 16), item("신한카드", 60, 30, 10)];
    const box = demoTarget(items, [[{}], []]);
    expect(box && Math.round(box.y + box.h / 2)).toBe(32); // 둘째 낱말(y 30 + 높이 3의 가운데)
  });
  it("마땅한 낱말이 없으면 보여 주지 않는다", () => {
    expect(demoTarget([], [])).toBeNull();
    expect(demoTarget([item("가", 5, 10, 2), item("아래쪽 낱말", 5, 90, 20)], [[], []])).toBeNull();
  });
});
