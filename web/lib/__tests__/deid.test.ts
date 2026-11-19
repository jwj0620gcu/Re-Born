import { describe, expect, it } from "vitest";
import { applyMasks, carryOverMasks, detectMasks, hasUnmaskedPii, makeManualMasks, maskPattern } from "@/lib/deid";

// 가짜 데이터만 쓴다
const CERT = [
  "상 호 : 가상상사",
  "성 명 : 홍길동 생 년 월 일 : 1990 년 01 월 02 일",
  "사 업 장 소 재 지 : 서울특별시 가상구 가상로 1, 101동 202호",
  "등록번호 : 123-45-67890",
].join("\n");

const originals = (text: string, type: string) =>
  detectMasks(text)
    .filter((m) => m.type === type)
    .map((m) => m.original);

describe("띄어 쓴 라벨", () => {
  it("글자 사이를 띄운 성명·소재지 라벨 뒤의 값을 찾는다", () => {
    expect(originals(CERT, "이름")).toEqual(["홍길동"]);
    expect(originals(CERT, "주소")).toEqual(["서울특별시 가상구 가상로 1, 101동 202호"]);
  });

  it("주소가 다음 줄의 띄어 쓴 라벨까지 번지지 않는다", () => {
    const text = "소 재 지 : 서울특별시 가상구 가상로 1\n등 록 번 호 : 123-45-67890";
    expect(originals(text, "주소")).toEqual(["서울특별시 가상구 가상로 1"]);
    expect(originals(text, "사업자번호")).toEqual(["123-45-67890"]);
  });

  it("붙여 쓴 라벨은 전처럼 찾는다", () => {
    expect(originals("성명: 홍길동", "이름")).toEqual(["홍길동"]);
    expect(originals("주소: 서울특별시 가상구 가상로 1", "주소")).toEqual(["서울특별시 가상구 가상로 1"]);
  });

  it("마스킹 후 원문 값이 남지 않는다", () => {
    const out = applyMasks(CERT, detectMasks(CERT));
    for (const v of ["홍길동", "1990 년 01 월 02 일", "가상로 1", "123-45-67890"]) expect(out).not.toContain(v);
    expect(out).toContain("가상상사"); // 상호는 개인정보 유형이 아니다
  });
});

describe("생년월일", () => {
  it.each([
    ["생 년 월 일 : 1990 년 01 월 02 일", "1990 년 01 월 02 일"],
    ["생년월일: 1990년 1월 2일", "1990년 1월 2일"],
    ["생년월일: 1990.01.02", "1990.01.02"],
    ["출생: 1990-01-02", "1990-01-02"],
    ["생년월일: 02/01/1990", "02/01/1990"],
  ])("%s", (text, value) => {
    expect(originals(text, "생년월일")).toEqual([value]);
  });

  it("라벨 없는 날짜는 가리지 않는다 (사건 시기는 조사에 필요하다)", () => {
    expect(originals("2019년 3월 5일 체포되었다", "생년월일")).toEqual([]);
    expect(originals("개 업 연 월 일 : 2020 년 09 월 21 일", "생년월일")).toEqual([]);
  });

  it("서버 이중 방어도 남은 생년월일을 잡는다", () => {
    expect(hasUnmaskedPii("생년월일: 1990.01.02")).toBe(true);
    expect(hasUnmaskedPii("생년월일: [생년월일1]")).toBe(false);
  });
});

describe("직접 추가", () => {
  it("라벨 이름을 넣으면 그 뒤의 값을 가린다", () => {
    const [m] = makeManualMasks("생년월일", CERT);
    expect(m.original).toBe("1990 년 01 월 02 일");
    expect(m.count).toBe(1);
    expect(applyMasks(CERT, [m])).not.toContain("1990 년");
  });

  it("값은 같은 줄의 다음 라벨 앞에서 끊는다", () => {
    expect(makeManualMasks("성명", CERT).map((m) => m.original)).toEqual(["홍길동"]);
  });

  it("글자 사이 띄어쓰기가 달라도 찾는다", () => {
    const [m] = makeManualMasks("가상 상사", CERT);
    expect(m.count).toBe(1);
    expect(applyMasks(CERT, [m])).not.toContain("가상상사");
  });

  it("문서에 없으면 count 0", () => {
    const [m] = makeManualMasks("없는말", CERT);
    expect(m.count).toBe(0);
  });

  it("빈 입력은 항목을 만들지 않는다", () => {
    expect(makeManualMasks("   ", CERT)).toEqual([]);
  });
});

describe("파일 추가 후 비식별 설정 이어받기", () => {
  const added = CERT + "\n\n추가 문서: 홍길동이 작성함. 가상상사 소속.";

  it("해제한 자동 항목은 해제된 채로 남는다", () => {
    const prev = detectMasks(CERT).map((m) => (m.type === "이름" ? { ...m, enabled: false } : m));
    const next = carryOverMasks(detectMasks(added), prev, added);
    expect(next.find((m) => m.type === "이름")?.enabled).toBe(false);
    expect(next.find((m) => m.type === "주소")?.enabled).toBe(true);
  });

  it("직접 추가한 항목은 새 텍스트에서 다시 세어 남긴다", () => {
    const manual = makeManualMasks("가상상사", CERT);
    const next = carryOverMasks(detectMasks(added), [...detectMasks(CERT), ...manual], added);
    expect(next.find((m) => m.source === "manual")?.count).toBe(2);
  });

  it("빠진 파일에만 있던 직접 추가 항목은 없앤다", () => {
    const manual = makeManualMasks("추가 문서", added);
    expect(carryOverMasks(detectMasks(CERT), manual, CERT).some((m) => m.source === "manual")).toBe(false);
  });
});

describe("maskPattern", () => {
  it("자동 탐지는 공백·줄바꿈 차이만 무시한다", () => {
    const re = maskPattern({ original: "가상로 1", source: "auto" });
    expect("가상로\n1").toMatch(re);
    expect("가 상 로 1").not.toMatch(re);
  });
});
