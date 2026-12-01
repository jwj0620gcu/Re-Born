import { describe, expect, it } from "vitest";
import { applyMasks, detectMasks } from "@/lib/deid";
import { hangulVariants } from "@/lib/deid/translit";

// 모두 지어낸 이름이다
const names = (t: string) => detectMasks(t).filter((m) => m.type === "이름").map((m) => m.original);

describe("영문 이름 → 한글 표기 후보 (hangulVariants)", () => {
  it.each([
    ["MOHAMMED", "모하메드"],
    ["MOHAMMED", "모함메드"],
    ["HASSAN", "하산"],
    ["AHMED", "아흐메드"],
    ["DANIEL", "다니엘"],
    ["OMAR", "오마르"],
    ["KHALID", "칼리드"],
    ["KHALID", "하리드"],
    ["SHARIF", "샤리프"],
    ["YUSUF", "유수프"],
    ["LAILA", "라일라"],
  ])("%s → %s", (en, ko) => expect(hangulVariants(en)).toContain(ko));
});

describe("찾은 영문 이름의 한글 표기도 가린다", () => {
  const doc = "NOTICE ON NON-RECOGNITION OF REFUGEE STATUS\nHASSAN MOHAMMED KARIMI 귀하\n1. (Name in Full)\n\n";
  it("인터뷰 기록의 한글 표기(조사 붙음)", () => {
    const text = doc + "문. 이름의 뜻은?\n답. 모하메드는 예언자의 이름입니다. 카리미는 집안 이름입니다.";
    expect(names(text)).toEqual(expect.arrayContaining(["모하메드", "카리미"]));
    const out = applyMasks(text, detectMasks(text));
    expect(out).not.toMatch(/모하메드|카리미/);
    expect(out).toContain("예언자의 이름입니다");
  });
  it("4음절 이상은 한 음절 다른 표기도", () => {
    expect(names(doc + "답. 모하마드는 제 이름입니다.")).toContain("모하마드");
  });
  it("영문 이름이 없으면 한글 낱말을 건드리지 않는다", () => {
    expect(names("답. 모하메드는 예언자입니다.")).toEqual([]);
  });
  it("2음절·일반어는 가리지 않는다", () => {
    // HASSAN → "하산"(2음절)은 "하산했다"와 겹친다
    const text = doc + "답. 산에서 하산하였습니다. 하스는 없습니다. 한국에 도착하였습니다.";
    expect(names(text)).not.toEqual(expect.arrayContaining(["하산"]));
    expect(applyMasks(text, detectMasks(text))).toContain("하산하였습니다");
  });
});
