import { describe, expect, it } from "vitest";
import { applyMasks, carryOverMasks, detectMasks, hasUnmaskedPii, makeManualMasks, maskDoneText, maskPattern } from "@/lib/deid";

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

describe("비식별 정규식 보강", () => {
  const types = (text: string) => detectMasks(text).map((m) => `${m.type}:${m.original}`);

  it("라벨 뒤 영문 이름은 낱말 전체를 한 이름으로 가린다", () => {
    expect(originals("성명: JOHN DOE", "이름")).toEqual(["JOHN DOE"]);
    expect(originals("Name: John Doe", "이름")).toEqual(["John Doe"]);
    expect(types("The Name of the party was banned.")).toEqual([]);
  });

  it("잡힌 한글 이름 뒤 괄호 속 영문 이름도 이름으로 가린다 (#74)", () => {
    expect(originals("신청인: 김가짜 (KIM GAJJA)", "이름")).toEqual(["김가짜", "KIM GAJJA"]);
    expect(originals("신청인: 홍길동(Hong Gil-dong)", "이름")).toEqual(["홍길동", "Hong Gil-dong"]);
    expect(originals("신청인 김가짜 (MOHAMMED ABDUL RAHMAN)는", "이름")).toEqual(["김가짜", "MOHAMMED ABDUL RAHMAN"]);
    expect(applyMasks("신청인: 김가짜 (KIM GAJJA)", detectMasks("신청인: 김가짜 (KIM GAJJA)"))).toBe("신청인: [이름1] ([이름2])");
  });

  it("호칭 라벨 뒤 영문 이름만 와도 가린다 (#74)", () => {
    expect(originals("원고: KIM GAJJA", "이름")).toEqual(["KIM GAJJA"]);
  });

  it("이름 뒤가 아닌 괄호 속 기관명·약어는 가리지 않는다 (#74)", () => {
    expect(types("유엔난민기구 (UNHCR) 보고서")).toEqual([]);
    expect(types("휴먼라이츠워치 (Human Rights Watch) 보고서")).toEqual([]);
    expect(types("출신국정보 (COI) 를 찾는다")).toEqual([]);
  });

  it("유선·국제·괄호·점 구분 전화번호를 가린다", () => {
    for (const v of ["02-123-4567", "031-000-0000", "+82-10-0000-0000", "(010) 0000-0000", "010.0000.0000"])
      expect(originals(`연락: ${v} 로`, "연락처")).toEqual([v]);
    expect(originals("+82-010-0000-0000", "연락처")).toEqual(["+82-010-0000-0000"]);
    expect(types("버전 1.2.3 보고서는 2019-03-05 발행, 약 300명 구금")).toEqual([]);
  });

  it("호칭 뒤 '씨'가 붙거나 괄호로 감싼 이름을 가린다", () => {
    expect(originals("신청인 홍길동씨는 출석했다", "이름")).toEqual(["홍길동"]);
    expect(originals("원고(김철수)는 주장한다", "이름")).toEqual(["김철수"]);
    expect(types("원고(이하 신청인)는 주장한다")).toEqual([]);
  });

  it("콜론 없는 이름 라벨을 찾는다", () => {
    expect(originals("성 명 홍길동", "이름")).toEqual(["홍길동"]);
    expect(originals("성명 - 김철수", "이름")).toEqual(["김철수"]);
    expect(types("성명 불상의 남성이 찾아왔다")).toEqual([]);
  });

  it("콜론 없는 생년월일과 영문 DOB 라벨", () => {
    expect(originals("생년월일 1990년 1월 2일", "생년월일")).toEqual(["1990년 1월 2일"]);
    expect(originals("DOB: 1990-01-02", "생년월일")).toEqual(["1990-01-02"]);
    expect(originals("Date of Birth: 02/01/1990", "생년월일")).toEqual(["02/01/1990"]);
    expect(types("출생 이후 2019년 3월 5일 출국했다")).toEqual([]);
  });

  it("en-dash로 구분한 주민번호를 가린다", () => {
    expect(originals("900102–1234567", "주민번호")).toEqual(["900102–1234567"]);
    expect(originals("주민등록번호: 900102 – 1234567", "주민번호")).toEqual(["900102 – 1234567"]);
    expect(types("2019–2020년 사이 세 차례 구금")).toEqual([]);
  });
});

describe("maskDoneText", () => {
  it("가린 개수를 넣고 확인을 요청한다", () => {
    expect(maskDoneText(3)).toBe("자동으로 3곳을 가렸어요. 빠진 곳이 없는지 확인해 주세요.");
  });
  it("0건이면 문서 확인을 요청한다", () => {
    expect(maskDoneText(0)).toBe("자동으로 찾은 항목이 없어요. 문서를 확인해 주세요.");
  });
});

describe("표 머리글 기준 가리기 (#79)", () => {
  const TABLE = [
    "가족 관계는 다음과 같다.",
    "",
    "관계 | 성명 | 연락처 | 주소",
    "배우자 | 이가짜 | 010-3333-4444 | 인천광역시 가상구 표안로 56",
    "자녀 | 박가상 | - | 없음",
    "부친 |  | 없음 |",
    "",
    "본문 관계 | 다른 칸",
  ].join("\n");

  it("머리글이 이름·연락처·주소인 열의 값을 그 종류로 가린다", () => {
    expect(originals(TABLE, "이름")).toEqual(["이가짜", "박가상"]);
    expect(originals(TABLE, "연락처")).toEqual(["010-3333-4444"]);
    expect(originals(TABLE, "주소")).toEqual(["인천광역시 가상구 표안로 56"]);
  });
  it("'관계' 열·빈 칸·'-'·'없음'·표 밖 줄은 가리지 않는다", () => {
    const all = detectMasks(TABLE).map((m) => m.original);
    for (const v of ["배우자", "자녀", "부친", "-", "없음", "본문 관계", "다른 칸"]) expect(all).not.toContain(v);
    // 연락처는 값 패턴과 머리글이 같은 자리를 잡아도 한 번으로 센다
    expect(detectMasks(TABLE).find((m) => m.type === "연락처")?.count).toBe(1);
  });
  it("머리글 없는 표, 칸 수가 다른 줄·빈 줄 뒤는 가리지 않는다", () => {
    expect(detectMasks("관계 | 가족\n배우자 | 이가짜").map((m) => m.original)).toEqual([]);
    expect(originals("성명 | 비고\n이가짜 | 가\n김가상 | 나 | 다\n최가상 | 라", "이름")).toEqual(["이가짜"]);
    expect(originals("성명 | 비고\n\n이가짜 | 가", "이름")).toEqual([]);
  });
  it("끝 칸이 비어 '|'로 끝나도 칸 수를 맞추고, 가린 뒤에는 남은 후보가 없다", () => {
    const text = "성 명 | 주소(현재) | 비고\n이가짜 | 인천광역시 가상구 표안로 56 |";
    expect(originals(text, "이름")).toEqual(["이가짜"]);
    expect(originals(text, "주소")).toEqual(["인천광역시 가상구 표안로 56"]);
    expect(hasUnmaskedPii(applyMasks(text, detectMasks(text)))).toBe(false);
  });
});
