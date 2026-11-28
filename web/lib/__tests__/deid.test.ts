import { describe, expect, it } from "vitest";
import { applyMasks, boxedRuns, boxedTerms, carryOverMasks, detectMasks, hasUnmaskedPii, makeManualMasks, maskDoneText, maskPattern, selectionTerm, selectionTerms, undoEdit, charRangeX, itemMaskRanges, joinRuns, makeSpotMask, maskRanges, pageMasks, removeMask, spotNth, spotTerms, type Mask } from "@/lib/deid";
import { lineSegments } from "@/components/intake/ScanMaskPreview";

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
    expect(maskDoneText(3)).toBe("3곳을 가렸어요. 빠진 곳이 없는지 확인해 주세요.");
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
  describe("한·영 병기 가족 표 (표준 신청서 꼴, 가짜 값)", () => {
    const FAMILY = [
      "관계 Relationship | 성 명 Full name | | | 생년월일 Date of birth | | 국적 Nationality | | 거주 도시 City of Residence |",
      "아버지 | 김가짜 | | | 1950. 1. 1. | | | 가상국 | | 가상시 |", // 합친 칸으로 칸 수가 하나 많다
      "| | | | | | | | | |",
      "(22쪽 중 제5쪽) | | | |",
      "어머니 | 박가상 | | | 1952. 2. 2. | | 가상국 | | 가상시 |",
    ].join("\n");

    it("한·영 병기 머리글, 쪽 표시·빈 칸 줄 너머, 칸 수가 다른 줄에서도 이름·생년월일을 가린다", () => {
      expect(originals(FAMILY, "이름")).toEqual(["김가짜", "박가상"]);
      expect(originals(FAMILY, "생년월일")).toEqual(["1950. 1. 1.", "1952. 2. 2."]);
    });
    it("쪽 표시 앞에 빈 줄이 하나 껴도 표를 잇는다 (빈 줄만이면 끊는다)", () => {
      const text = "관계 | 성 명 Full name | 국적 Nationality\n형 | 이가짜 | 가상국\n\n(22쪽 중 제6쪽) | |\n누나 | 최가상 | 가상국";
      expect(originals(text, "이름")).toEqual(["이가짜", "최가상"]);
      expect(originals("관계 | 성명\n형 | 이가짜\n\n누나 | 최가상", "이름")).toEqual(["이가짜"]);
    });
    it("값이 든 서식 칸('생년월일 Date of birth (…) 날짜')은 머리글이 아니다 — 다음 줄 국적을 가리지 않는다", () => {
      const text = "1.3 생년월일 Date of birth (yyyy/mm/dd) 1990. 1. 1. | 1.4 성별 Sex\n1.5 국적 Nationality 가상국 | 1.6 종교 Religion";
      expect(applyMasks(text, detectMasks(text))).toContain("1.5 국적 Nationality 가상국");
    });
    it("두 줄 머리글(학력 표 꼴)은 열을 확신할 수 없어 학교·도시를 가리지 않는다", () => {
      const text = [
        "학교 이름 Name of School | | 소재지 Location (city) |",
        "입학년월 From (yyyy/mm) | 졸업년월 To (yyyy/mm) | |",
        "2000. | 2005. | 가상학교 | 가상시 |",
      ].join("\n");
      expect(detectMasks(text)).toEqual([]);
    });
    it("관계·국적·도시는 가리지 않는다", () => {
      const out = applyMasks(FAMILY, detectMasks(FAMILY));
      for (const v of ["아버지", "어머니", "가상국", "가상시"]) expect(out).toContain(v);
      expect(out.match(/가상국/g)).toHaveLength(2);
    });
    it("영어 라벨만 있는 머리글도 알아본다 (뒤에 말이 붙은 'Name of school'은 아니다)", () => {
      expect(originals("Relationship | Full name | Address (village, town)\n형 | 이가짜 | 가상시 가상로 1", "이름")).toEqual(["이가짜"]);
      expect(originals("Relationship | Full name | Address (village, town)\n형 | 이가짜 | 가상시 가상로 1", "주소")).toEqual(["가상시 가상로 1"]);
      expect(originals("상세 주소 Address (village, …) | 비고\n가상시 가상로 2 | 가", "주소")).toEqual(["가상시 가상로 2"]);
      expect(detectMasks("학교 Name of school | 기간\n가상학교 | 2000-2005")).toEqual([]);
    });
    it("채운 칸 수도 머리글과 다르면 어느 열인지 모르니 가리지 않고 표를 끝낸다", () => {
      const text = "관계 | 성명 | 생년월일 | 국적\n형 | | 이가짜 | | 1990. 1. 1. | 가상국 | 가\n누나 | 최가상 | 1992. 2. 2. | 가상국";
      expect(originals(text, "이름")).toEqual([]);
    });
    it("표 사이 문장 줄·새 머리글에서 끊긴다", () => {
      expect(originals("관계 | 성명\n형 | 이가짜\n아래는 다른 내용이다.\n동생 | 최가상", "이름")).toEqual(["이가짜"]);
      // 새 머리글(라벨 있는 줄)부터는 그 머리글로 — 둘째 열은 이제 주소
      const two = "관계 | 성명\n형 | 이가짜\n관계 | 주소\n형 | 가상시 가상로 1";
      expect(originals(two, "이름")).toEqual(["이가짜"]);
      expect(originals(two, "주소")).toEqual(["가상시 가상로 1"]);
    });
  });
  it("머리글 열의 긴 칸(안내 문단)은 값으로 보지 않는다", () => {
    const guide = "이 칸에는 신청인 본인의 이름을 여권에 적힌 그대로 적고, 이름이 바뀐 적이 있으면 모두 적습니다.";
    expect(guide.length).toBeGreaterThan(40);
    expect(originals(`성명 | 비고\n${guide} | 가\n이가짜 | 나`, "이름")).toEqual(["이가짜"]);
  });
  it("끝 칸이 비어 '|'로 끝나도 칸 수를 맞추고, 가린 뒤에는 남은 후보가 없다", () => {
    const text = "성 명 | 주소(현재) | 비고\n이가짜 | 인천광역시 가상구 표안로 56 |";
    expect(originals(text, "이름")).toEqual(["이가짜"]);
    expect(originals(text, "주소")).toEqual(["인천광역시 가상구 표안로 56"]);
    expect(hasUnmaskedPii(applyMasks(text, detectMasks(text)))).toBe(false);
  });
});

describe("직접 더 가리기 (#81)", () => {
  // 쪽 텍스트 "성명 홍길동 주소 가상로 1" 의 항목 4개 (x·y·w·h는 쪽 크기 대비 %)
  const text = "성명 홍길동\n주소 가상로 1";
  const items = [
    { x: 10, y: 10, w: 8, h: 3, start: 0, end: 2 }, // 성명
    { x: 20, y: 10, w: 12, h: 3, start: 3, end: 6 }, // 홍길동
    { x: 10, y: 15, w: 8, h: 3, start: 7, end: 9 }, // 주소
    { x: 20, y: 15, w: 20, h: 3, start: 10, end: 15 }, // 가상로 1
  ];

  it("한글만: 상자와 겹치는 글자만, 낱말 중간에서 잘려도 고른 그대로", () => {
    // 홍길동 x 20~32 → 글자마다 4%: 홍 20~24, 길 24~28, 동 28~32
    expect(boxedTerms(items, text, { x: 21, y: 9, w: 5, h: 2 })).toEqual(["홍길"]);
    expect(boxedTerms(items, text, { x: 21, y: 9, w: 10, h: 2 })).toEqual(["홍길동"]);
    // 1글자만 겹치면 무시
    expect(boxedTerms(items, text, { x: 25, y: 9, w: 2, h: 2 })).toEqual([]);
  });
  it("영문·숫자 섞임: 글자 폭 가중치로 위치를 추정하고 앞뒤 공백은 정리", () => {
    // "AB12 cd" 가중치 .6 .6 .6 .6 .3 .5 .5 = 3.7, 폭 37 → A 0~6 B 6~12 1 12~18 2 18~24 ' ' 24~27 c 27~32 d 32~37
    const it2 = [{ x: 0, y: 0, w: 37, h: 3, start: 0, end: 7 }];
    expect(boxedTerms(it2, "AB12 cd", { x: 13, y: 0, w: 17, h: 3 })).toEqual(["12 c"]);
    expect(boxedTerms(it2, "AB12 cd", { x: 25, y: 0, w: 12, h: 3 })).toEqual(["cd"]);
  });
  it("가로 가운데 기준(\"x\"): 가장자리가 스친 옆 글자는 빼고, 세로는 겹치기만 해도 고른다", () => {
    // 홍 20~24, 길 24~28, 동 28~32 — 상자 x 23~29: 겹침이면 홍·길·동 모두, 가운데 기준이면 길(26)만… 동 가운데 30은 밖
    const runs = (b: { x: number; y: number; w: number; h: number }, c: boolean | "x") =>
      boxedRuns(items, text, b, c).map(([s, e]) => text.slice(s, e));
    expect(runs({ x: 23, y: 9, w: 6, h: 2 }, false)).toEqual(["홍길동"]);
    expect(runs({ x: 21, y: 9, w: 8, h: 2 }, "x")).toEqual(["홍길"]);
    expect(runs({ x: 21, y: 9, w: 10, h: 2 }, "x")).toEqual(["홍길동"]);
    // 세로로 얇게(줄 윗부분만 스쳐도) 그려도 그 줄을 잡는다 — 세로까지 가운데 기준이면 놓친다
    expect(runs({ x: 21, y: 9, w: 10, h: 1.5 }, "x")).toEqual(["홍길동"]);
    expect(runs({ x: 21, y: 9, w: 10, h: 1.5 }, true)).toEqual([]);
  });
  it("줄 일부·여러 줄: 줄마다 겹치는 글자만 따로, 같은 줄의 이어진 항목은 한 덩어리", () => {
    // 오른쪽 열 두 줄 — 가상로 1: 가 20~25.1 상 ~30.3 로 ~35.4
    expect(boxedTerms(items, text, { x: 21, y: 9, w: 10, h: 8 })).toEqual(["홍길동", "가상로"]);
    // 두 줄 전체: 줄마다 한 덩어리
    expect(boxedTerms(items, text, { x: 5, y: 9, w: 40, h: 8 })).toEqual(["성명 홍길동", "주소 가상로 1"]);
    // 겹치는 항목이 없으면 없음
    expect(boxedTerms(items, text, { x: 60, y: 60, w: 5, h: 5 })).toEqual([]);
  });
  it("가린 조각에서 끊긴 글자 선택은 조각마다 따로, 1글자·공백만은 뺀다", () => {
    expect(selectionTerms(["가상로 ", " 1", " 출신 지역", "출신 지역"])).toEqual(["가상로", "출신 지역"]);
  });
  it("되돌리기: 그때 넣은 마스킹만 빼고, 그린 상자는 그 상자만 지운다", () => {
    const doc = "가상마을 가상로";
    const [a] = makeManualMasks("가상마을", doc);
    const [b] = makeManualMasks("가상로", doc);
    expect(undoEdit({ maskIds: [b.id] }, [a, b], new Map()).masks).toEqual([a]);
    const f = new File([""], "scan.pdf");
    const keep = { x: 0, y: 0, w: 1, h: 1 };
    const drawn = { x: 5, y: 5, w: 1, h: 1 };
    const out = undoEdit({ file: f, pageNo: 2, box: drawn }, [a], new Map([[f, { 1: [keep], 2: [keep, drawn] }]]));
    expect(out.masks).toEqual([a]);
    expect(out.boxes.get(f)).toEqual({ 1: [keep], 2: [keep] });
  });
  it("고른 글자는 앞뒤 공백을 정리해 한 줄로, 2글자 미만이면 null", () => {
    expect(selectionTerm("  홍길동\n 가상로  ")).toBe("홍길동 가상로");
    expect(selectionTerm(" 가 ")).toBeNull();
    expect(selectionTerm(" \n ")).toBeNull();
  });
  it("직접 가린 글자는 문서 모든 곳에서, 띄어 쓴 곳까지 applyMasks 결과에서 가려진다", () => {
    const doc = "신청인은 가상마을 출신이다.\n고향 가 상 마 을 에서\n가상마을이 위험하다.";
    const [m] = makeManualMasks("가상마을", doc);
    expect(m.count).toBe(3);
    const out = applyMasks(doc, [...detectMasks(doc), m]);
    expect(out).not.toMatch(/가\s*상\s*마\s*을/);
    expect(out.split(m.placeholder)).toHaveLength(4);
    // 끌어 고른 PDF 글자도 같은 길로 가린다
    const [b] = boxedTerms(items, text, { x: 21, y: 9, w: 10, h: 2 }).flatMap((t) => makeManualMasks(t, text));
    expect(applyMasks(text, [b])).toBe(`성명 ${b.placeholder}\n주소 가상로 1`);
  });
});

describe("가린 글자만 칠하기 (#81)", () => {
  // 이 PDF처럼 줄 하나가 항목 하나인 경우
  const line = "신청인 가나다 출신";
  const item = { x: 0, y: 0, w: 86, h: 3, start: 0, end: line.length }; // 가중치 8.6 → 글자 1.0 = 폭 10, 공백 = 3

  it("입력 칸으로 추가한 낱말은 다음 단계로 넘기는 글에서 그 글자만 가려진다(줄 전체가 아님)", () => {
    const [m] = makeManualMasks("가나", line);
    expect(applyMasks(line, [m])).toBe(`신청인 ${m.placeholder}다 출신`);
  });
  it("입력 칸 낱말은 대소문자를 무시하고 넘기는 글에서 가려진다(미리보기와 같게)", () => {
    const doc = "Applicant KIM GAJJA, kim family";
    const [m] = makeManualMasks("kim", doc);
    expect(m.count).toBe(2);
    expect(applyMasks(doc, [m])).toBe(`Applicant ${m.placeholder} GAJJA, ${m.placeholder} family`);
  });
  it("charRangeX: 항목 안 글자 범위 → x 시작·폭, 양끝을 끝 글자 폭의 0.3만큼 넓힌다", () => {
    // 가 33~43, 나 43~53 → 30 ~ 56
    const r = charRangeX(item, line, 4, 6)!;
    expect(r.x).toBeCloseTo(30);
    expect(r.w).toBeCloseTo(26);
    expect(charRangeX(item, line, 4, 6, 0)).toEqual({ x: 33, w: 20 });
    expect(charRangeX(item, line, 50, 60)).toBeNull();
  });
  it("한 항목에 마스킹 둘이면 범위도 둘, 줄 전체가 아님", () => {
    const masks = [...makeManualMasks("신청인", line), ...makeManualMasks("출신", line)];
    const [ranges] = itemMaskRanges([item], line, masks);
    expect(ranges.map((r) => line.slice(r.s, r.e))).toEqual(["신청인", "출신"]);
    expect(ranges.map((r) => r.id)).toEqual(masks.map((m) => m.id));
  });
  it("자동 가리기도 라벨은 두고 값만 칠한다", () => {
    const text = "사건번호: 2099구합12345";
    const it2 = { x: 0, y: 0, w: 50, h: 3, start: 0, end: text.length };
    const masks = detectMasks(text).filter((m) => m.type === "사건번호");
    expect(masks).toHaveLength(1);
    const [ranges] = itemMaskRanges([it2], text, masks);
    expect(ranges.map((r) => text.slice(r.s, r.e))).toEqual(["2099구합12345"]);
    const r = charRangeX(it2, text, ranges[0].s, ranges[0].e)!;
    // 라벨 "사건번호:"(가중치 4.4)가 차지하는 앞쪽은 칠하지 않는다
    expect(r.x).toBeGreaterThan(it2.w * 0.2);
    expect(r.x + r.w).toBeGreaterThanOrEqual(it2.x + it2.w);
  });
  it("disabled 마스킹·1글자 마스킹은 칠하지 않는다", () => {
    const [m] = makeManualMasks("가나", line);
    expect(itemMaskRanges([item], line, [{ ...m, enabled: false }])).toEqual([[]]);
  });
});

describe("고른 자리 한 곳만 가리기 (#81)", () => {
  const doc = "가나 회의에 갔다. 가나 출신이다.\n\n다시 가나";

  it("위치 마스킹은 그 등장 한 곳만, 같은 낱말 다른 곳은 그대로", () => {
    const m = makeSpotMask("가나", 1, doc)!;
    expect(m).toMatchObject({ type: "직접", nth: 1, count: 1, source: "manual" });
    expect(applyMasks(doc, [m])).toBe(`가나 회의에 갔다. ${m.placeholder} 출신이다.\n\n다시 가나`);
    // 없는 등장·1글자는 만들지 않는다
    expect(makeSpotMask("가나", 3, doc)).toBeNull();
    expect(makeSpotMask("가", 0, doc)).toBeNull();
  });
  it("입력 칸 마스킹은 지금처럼 문서 전체", () => {
    const [m] = makeManualMasks("가나", doc);
    expect(applyMasks(doc, [m]).split(m.placeholder)).toHaveLength(4);
  });
  it("미리보기 쪽 위치 → 문서 전체 등장 번호 → rawText에서 같은 곳 (쪽 공백이 rawText와 달라도)", () => {
    // 미리보기 쪽 텍스트(공백 그대로)와 rawText(쪽마다 공백을 줄이고 빈 줄로 이음)
    const pagesText = ["가나   회의에 갔다.", "가나 출신이다.   가 나 사람"];
    const raw = "가나 회의에 갔다.\n\n가나 출신이다. 가 나 사람\n\n";
    const [spot] = spotTerms(pagesText[1], [[9, 15]]); // "  가 나 " → "가 나", at 11
    expect(spot).toEqual({ term: "가 나", at: 11 });
    const nth = spotNth(spot.term, pagesText, 1, spot.at)!;
    expect(nth).toBe(2);
    const m = makeSpotMask(spot.term, nth, raw)!;
    expect(applyMasks(raw, [m])).toBe(`가나 회의에 갔다.\n\n가나 출신이다. ${m.placeholder} 사람\n\n`);
    // 미리보기 쪽마다: 그 쪽에 있을 때만, 쪽 안 번호로
    const local = pageMasks([m], pagesText);
    expect(local[0]).toEqual([]);
    expect(local[1].map((x) => x.nth)).toEqual([1]);
    expect(itemMaskRanges([{ start: 0, end: pagesText[1].length }], pagesText[1], local[1])[0].map((r) => pagesText[1].slice(r.s, r.e))).toEqual(["가 나"]);
  });
  it("위치 마스킹이 자동 가리기와 일부만 겹치면 합쳐 덮는다", () => {
    const text = "성명: 가상인 귀하";
    const auto = { id: "a", type: "이름" as const, original: "가상인", placeholder: "[이름1]", enabled: true, source: "auto" as const, count: 1 };
    const spot = makeSpotMask("상인 귀하", 0, text)!;
    expect(maskRanges(text, [auto, spot])).toEqual([[4, 10, spot.placeholder]]);
    expect(applyMasks(text, [auto, spot])).toBe(`성명: ${spot.placeholder}`);
  });
  it("hasUnmaskedPii: 위치 마스킹으로 한 곳만 가리면 남은 곳은 그대로 잡힌다", () => {
    const text = "연락처 010-1234-5678, 다시 010-1234-5678";
    const first = makeSpotMask("010-1234-5678", 0, text)!;
    expect(hasUnmaskedPii(applyMasks(text, [first]))).toBe(true);
    const second = makeSpotMask("010-1234-5678", 1, text)!;
    expect(hasUnmaskedPii(applyMasks(text, [first, second]))).toBe(false);
  });
  it("Ctrl+Z: 위치 마스킹도 그 한 칸만 되돌린다", () => {
    const a = makeSpotMask("가나", 0, doc)!;
    const b = makeSpotMask("가나", 2, doc)!;
    expect(a.id).not.toBe(b.id);
    expect(undoEdit({ maskIds: [b.id] }, [a, b], new Map()).masks).toEqual([a]);
  });
  it("글자 선택 범위: 공백만 사이에 두면 잇고, 가린 글자를 사이에 두면 따로", () => {
    const text = "가나 다라\n마바 사아";
    expect(joinRuns(text, [[6, 8], [0, 2], [2, 5]])).toEqual([[0, 8]]);
    expect(joinRuns(text, [[0, 2], [6, 8]])).toEqual([[0, 2], [6, 8]]);
  });
  it("글자 문서 줄 조각: 가릴 범위만 가림 조각, 글자 조각은 쪽 텍스트 위치를 단다", () => {
    const text = "가나 다라\n마바";
    const lines = lineSegments(text, [[3, 8, "[가림1]"]]); // "다라\n마바" 줄을 넘는 범위
    expect(lines).toEqual([
      [{ t: "가나 ", mask: false, at: 0 }, { t: "[가림1]", mask: true, w: 3 }],
      [{ t: "[가림1]", mask: true, w: 3 }],
    ]);
  });
});

describe("한·영 병기 결정통지서 서식", () => {
  // 가짜 서식 — 번호 항목, 라벨 뒤 영어 괄호, 콜론 없음, 다음 줄 값
  const FORM = [
    "불인정번호 No. 2099-999",
    "KIM GAJJA MD 귀하",
    "1. 성명(Name in Full) 홍길동",
    "2. 생년월일(Date of Birth) 1990.01.01",
    "3. 국적(Nationality) 가상국",
    "4. 대한민국 내 주소(Address in Korea)",
    "   인천광역시 가상구 가상로 12, B01호 (가상동, 가상빌라)",
    "5. 국적(Nationality) 파키스탄",
    "6. 신청일(Date of Application) 2099 년(Year) 12 월(Month) 30 일(Day)",
    "접수번호 No. 2099-12345",
  ].join("\n");
  const all = () => detectMasks(FORM).map((m) => `${m.type}:${m.original}`);

  it("라벨 뒤 영어 괄호를 건너뛰고 같은 줄·다음 줄 값을 가린다", () => {
    expect(originals(FORM, "이름")).toContain("홍길동");
    expect(originals(FORM, "생년월일")).toEqual(["1990.01.01"]);
    expect(originals(FORM, "주소")).toEqual(["인천광역시 가상구 가상로 12, B01호 (가상동, 가상빌라)"]);
    expect(originals("1. 성명(Name in Full)\nHONG GILDONG\n2. 생년월일(Date of Birth)", "이름")).toEqual(["HONG GILDONG"]);
  });
  it("영문 이름 + 귀하·님·씨", () => {
    expect(originals(FORM, "이름")).toContain("KIM GAJJA MD");
    expect(originals("Hong Gildong 귀하", "이름")).toEqual(["Hong Gildong"]);
    expect(originals("Hong Gildong님께", "이름")).toEqual(["Hong Gildong"]);
    expect(all().filter((s) => s.startsWith("이름:"))).toHaveLength(2);
  });
  it("번호 라벨 + No. 값은 사건번호", () => {
    expect(originals(FORM, "사건번호")).toEqual(["2099-999", "2099-12345"]);
  });
  it("신청일·입국일·생년월일 뒤 한·영 병기 날짜만 가린다", () => {
    expect(originals(FORM, "기타")).toEqual(["2099 년(Year) 12 월(Month) 30 일(Day)"]);
    expect(originals("입국일 2099 년(Year) 1 월(Month) 2 일(Day)", "기타")).toEqual(["2099 년(Year) 1 월(Month) 2 일(Day)"]);
    expect(originals("생년월일(Date of Birth)\n1990 년(Year) 01 월(Month) 01 일(Day)", "생년월일")).toEqual(["1990 년(Year) 01 월(Month) 01 일(Day)"]);
    expect(detectMasks("결정일 2099 년(Year) 12 월(Month) 31 일(Day)")).toEqual([]);
    // 표준 신청서 꼴: 대괄호 영어 라벨 안 형식 괄호, 괄호 없는 영어 라벨 + 형식 괄호
    expect(originals("생년월일[Date of Birth(YY-MM-DD)] : 1990-1-2", "생년월일")).toEqual(["1990-1-2"]);
    expect(originals("1.3 생년월일 Date of birth (yyyy/mm/dd) 1990. 1. 2. | 1.4 성별", "생년월일")).toEqual(["1990. 1. 2"]);
  });
  it("OCR이 한글 라벨·No.·년월일을 망가뜨려도 영어 괄호로 찾는다", () => {
    // 실제 스캔 OCR에서 본 망가짐 꼴을 가짜 값으로
    const ocr = [
      "불인정번호40. 2099-999",
      "1, M9 (Name in Ful!) 홍, 길동",
      "3. #9 (Nationality) PAKISTAN",
      "4, 대한민국 내 A (Address in Korea)",
      "인 천 광역시 가상구 가상로 12, B01호 (가상동, 가 상 빌라)",
      "6, 가 가 (2ate of Application for Recognition of Refugee status)",
      "2099 “(Year) 12 B (Month) 30 일 (123)",
    ].join("\n");
    const ms = detectMasks(ocr).map((m) => `${m.type}:${m.original}`);
    expect(ms).toEqual(
      expect.arrayContaining([
        "사건번호:2099-999",
        "이름:홍, 길동",
        "주소:인 천 광역시 가상구 가상로 12, B01호 (가상동, 가 상 빌라)",
        "기타:2099 “(Year) 12 B (Month) 30 일 (123)",
      ]),
    );
    expect(applyMasks(ocr, detectMasks(ocr))).toContain("(Nationality) PAKISTAN");
    expect(detectMasks("등록번호 : 123-45-67890").map((m) => m.type)).toEqual(["사업자번호"]);
  });
  it("외국 고소·접수 번호(숫자/숫자)는 사건번호", () => {
    expect(originals("고소번호 1234/2099 접수", "사건번호")).toEqual(["1234/2099"]);
    expect(originals("접수번호: 12/99", "사건번호")).toEqual(["12/99"]);
  });
  it("넓힌 규칙이 일반 문장은 가리지 않는다", () => {
    for (const s of ["번호 12. 다음 항목", "등록 번호 순서대로", "(Name of the organization)는 기관 이름이다", "주소를 옮겼다", "여권을 잃어버렸다", "번호 3/4쪽 참고"])
      expect(detectMasks(s), s).toEqual([]);
  });
  it("국적 값은 가리지 않는다", () => {
    const out = applyMasks(FORM, detectMasks(FORM));
    expect(out).toContain("3. 국적(Nationality) 가상국");
    expect(out).toContain("5. 국적(Nationality) 파키스탄");
    expect(all().some((s) => /가상국|파키스탄/.test(s))).toBe(false);
  });
});

describe("실제 서식 OCR 꼴 (#85)", () => {
  // 실제 스캔에서 본 꼴을 가짜 값으로 — 이름은 GAJJA HONG·가나다라 등 지어낸 것
  const TITLE = "NOTICE ON NON-RECOGNITION OF REFUGEE STATUS";
  it("결정통지서 제목 다음 줄 대문자 이름: OCR이 귀하를 다른 글자로 읽어도 (Name in Full) 줄 앞이면 가린다", () => {
    const ocr = [TITLE, "GAJJA | HONGGIL! DONG aaa", "1. M9 (Name in Full)", "3. #9 (Nationality) PAKISTAN"].join("\n");
    expect(originals(ocr, "이름")).toEqual(["GAJJA | HONGGIL! DONG"]);
    const out = applyMasks(ocr, detectMasks(ocr));
    expect(out).toContain("[이름1] aaa\n");
    expect(out).toContain("(Nationality) PAKISTAN");
    // 낱말 사이 "|"로 끊겨도 귀하 앞 이름 전체를 가리고, 귀하는 남긴다
    const glued = [TITLE, "GAJJA| HONG GILDONG 귀하", "2. 생년월일 (Date of Birth)"].join("\n");
    expect(applyMasks(glued, detectMasks(glued))).toMatch(/\n\[이름\d\] 귀하\n/);
  });
  it("제목 다음 대문자 줄이라도 이름 라벨·귀하가 없거나, 제목이 없으면 가리지 않는다", () => {
    expect(originals([TITLE, "REPUBLIC OF KOREA MINISTRY", "1. 사유(Reasons)"].join("\n"), "이름")).toEqual([]);
    expect(detectMasks(["UNITED NATIONS HIGH COMMISSIONER", "1. M9 (Name in Full)"].join("\n"))).toEqual([]);
  });
  it("'원고 ○○(이하 '원고'라 합니다)' 정의 괄호 앞 1~2낱말 이름", () => {
    expect(originals("원고 가나다라(이하 '원고'라 합니다)은 2099. 1. 1. 입국하였다.", "이름")).toEqual(["가나다라"]);
    const two = "원고 홍길 가나다(이하 ‘원고’라 합니다)는";
    expect(applyMasks(two, detectMasks(two))).toBe("원고 [이름1](이하 ‘원고’라 합니다)는");
  });
  it("정의 괄호라도 이름이 아닌 말·피고 기관은 가리지 않는다", () => {
    for (const s of ["신청인 및 그 가족(이하 '신청인'이라 한다)", "원고 본인(이하 '원고'라 한다)", "피고 가상출입국외국인청장(이하 '피고'라 한다)"])
      expect(detectMasks(s), s).toEqual([]);
  });
});

describe("결정통지서 OCR 꼴 2차 (#85)", () => {
  // 실제 스캔에서 본 꼴을 가짜 값으로
  const TITLE = "NOTICE ON NON-RECOGNITION OF REFUGEE STATUS";
  it("이름 줄 첫 낱말을 숫자·섞인 글자로 읽어도 줄 전체를 가리고 귀하는 남긴다", () => {
    const ocr = [TITLE, "G4JJA HONG GILDONG 귀하", "1. M9 (Name in Full)"].join("\n");
    expect(originals(ocr, "이름")).toContain("G4JJA HONG GILDONG");
    expect(applyMasks(ocr, detectMasks(ocr))).toMatch(/\n\[이름\d\] 귀하\n/);
  });
  it("제목 다음 숫자로 시작하는 줄이라도 이름 라벨·귀하가 없으면 두기", () => {
    expect(detectMasks([TITLE, "2099 REFUGEE ACT", "1. 사유(Reasons)"].join("\n"))).toEqual([]);
  });
  it("불인정번호: 라벨과 No.가 두 줄로 갈리거나 No,·띄운 대시로 읽혀도 가린다", () => {
    expect(originals("불인정번호\nNo. 2099-999", "사건번호")).toEqual(["2099-999"]);
    expect(originals("불인정번호 No, 2099 - 999", "사건번호")).toEqual(["2099 - 999"]);
  });
  it("번호 라벨 다음 줄 No로 시작하는 일반 문장·숫자 없는 값은 두기", () => {
    for (const s of ["결정번호\nNo problem 12", "번호 No, 다음 항목"]) expect(detectMasks(s), s).toEqual([]);
  });
  it("이의신청일: 날짜 앞 부스러기, (Year)를 숫자로 읽은 날짜도 가린다", () => {
    const s = "5. 이의신청일(Date of Application for Appeal) _2099 년 (2099) 12 @(Month) 30 (Day)";
    expect(originals(s, "기타")).toEqual(["2099 년 (2099) 12 @(Month) 30 (Day)"]);
  });
  it("신청일이 아닌 라벨 뒤 같은 꼴 날짜는 두기", () => {
    expect(detectMasks("4. 결정일(Date of Decision) _2099 년 (2099) 12 월(Month) 30 일")).toEqual([]);
  });
  it("팩스 머리줄: To:·From:·Fax·TEL 바로 뒤 0(OCR은 @)으로 시작하는 9~11자리만 연락처", () => {
    const s = "2099-NOV-30 10:00 From: To:0312345678 Page:1/6";
    expect(originals(s, "연락처")).toEqual(["0312345678"]);
    expect(applyMasks(s, detectMasks(s))).toBe("2099-NOV-30 10:00 From: To:[연락처1] Page:1/6");
    expect(originals("From: To: @31234567 Page:2/6", "연락처")).toEqual(["@31234567"]);
  });
  it("팩스 날짜·Page·0으로 시작 안 하는 숫자·라벨 없는 숫자는 두기", () => {
    for (const s of ["2099-NOV-30 10:00 From: To: Page:1/6", "To: 1234567890 people", "Total 0312345678"]) expect(detectMasks(s), s).toEqual([]);
  });
});

describe("목록의 ×로 항목 지우기 (removeMask)", () => {
  // 가짜 데이터만 쓴다
  const mk = (id: string): Mask => ({ id, type: "직접", original: id, placeholder: `[${id}]`, enabled: true, source: "manual", count: 1 });
  const file = new File(["x"], "scan.png");

  it("항목만 지우고 상자는 그대로 (연결 없음)", () => {
    const boxes = new Map([[file, { 1: [{ x: 0, y: 0, w: 1, h: 1 }] }]]);
    const out = removeMask("a", [mk("a"), mk("b")], boxes);
    expect(out.masks.map((m) => m.id)).toEqual(["b"]);
    expect(out.boxes).toBe(boxes);
  });

  it("연결된 마스킹이 다 지워진 상자는 같이 지우고, 남은 게 있으면 그 id만 뗀다", () => {
    const solo = { x: 0, y: 0, w: 1, h: 1, maskIds: ["a"] };
    const pair = { x: 5, y: 5, w: 1, h: 1, maskIds: ["a", "b"] };
    const out = removeMask("a", [mk("a"), mk("b")], new Map([[file, { 1: [solo, pair] }]]));
    expect(out.boxes.get(file)?.[1]).toEqual([{ ...pair, maskIds: ["b"] }]);
  });
});

// 멘토 QA: 이름에 띄어쓰기가 다르게 들어가거나 대소문자가 다르면 가려지지 않던 문제
describe("이름 표기 흔들림 (띄어쓰기·대소문자·일부만 쓴 이름)", () => {
  const masked = (text: string) => applyMasks(text, detectMasks(text));

  it("한 곳에서 찾은 한글 이름은 띄어쓰기가 다른 곳도 가린다", () => {
    expect(masked("성명: 홍길동\n신청인 홍 길동은 진술하였다. 홍길 동이 말했다. 홍 길 동의 주장."))
      .toBe("성명: [이름1]\n신청인 [이름1]은 진술하였다. [이름1]이 말했다. [이름1]의 주장.");
  });
  it("OCR이 글자를 띄운 라벨 값('성명: 홍 길 동')도 가리고, 붙여 쓴 곳과 한 항목으로 센다", () => {
    const text = "성명: 홍 길 동\n신청인 홍길동은 진술하였다.";
    expect(originals(text, "이름")).toEqual(["홍 길 동"]);
    expect(masked(text)).toBe("성명: [이름1]\n신청인 [이름1]은 진술하였다.");
  });
  it("라벨 뒤 띄어 쓴 외국인 이름은 낱말을 모두 받는다 (예전엔 첫 낱말만 가려 뒷부분이 드러났다)", () => {
    const text = "성명: 아무개 가나다\n원고 아무개가나다는, 아무개  가나다는";
    expect(originals(text, "이름")).toEqual(["아무개 가나다"]);
    expect(masked(text)).toBe("성명: [이름1]\n원고 [이름1]는, [이름1]는");
    expect(originals("성명: 김 철수\n", "이름")).toEqual(["김 철수"]);
  });
  it("영문 이름: 대소문자·붙여 쓰기·하이픈·쉼표가 달라도 가린다", () => {
    const text = "Name: KIM GAJJA\n원고 Kim Gajja, kim  gajja, KIMGAJJA, Kim-Gajja, KIM, GAJJA.";
    expect(masked(text)).toBe("Name: [이름1]\n원고 [이름1], [이름1], [이름1], [이름1], [이름1].");
    expect(originals("Name: KIM GAJJA\nKim Gajja", "이름")).toEqual(["KIM GAJJA"]);
  });
  it("여러 낱말 이름의 일부만 쓴 곳·순서를 바꾼 곳도 따로 항목을 만들어 가린다", () => {
    const text = "Name: Mohammed Ali Hassan\n원고 Mohammed Hassan은, HASSAN 씨는";
    expect(originals(text, "이름")).toEqual(["Mohammed Ali Hassan", "Mohammed", "Hassan"]);
    expect(masked(text)).toBe("Name: [이름1]\n원고 [이름2] [이름3]은, [이름3] 씨는");
    // 온 이름 안에서만 나오는 낱말은 항목을 더하지 않는다
    expect(originals("Name: KIM GAJJA\nKim Gajja", "이름")).toEqual(["KIM GAJJA"]);
  });
  it("과하게 가리지 않는다", () => {
    // 영문 이름 낱말은 다른 낱말 속에서 가리지 않는다
    expect(masked("Name: Ali Reza\nAlimony and Reza")).toBe("Name: [이름1]\nAlimony and [이름2]");
    // 두 글자 이름은 글자 사이를 띄운 글("이 수치")까지 받지 않는다
    expect(masked("성명: 이수\n이 수치는 높다")).toBe("성명: [이름1]\n이 수치는 높다");
    // 다음 라벨 글자를 이름에 넣지 않는다
    expect(originals("성명: 아무개 가나다 국적: 미상", "이름")).toEqual(["아무개 가나다"]);
    expect(originals("성 명 : 홍길동 생 년 월 일 : 1990", "이름")).toEqual(["홍길동"]);
    // 이름 꼴이 아닌 값은 예전처럼 첫 낱말만 본다
    expect(originals("이름: 알 수 없음\n", "이름")).toEqual([]);
    expect(detectMasks("원고(이하 신청인)는 주장한다")).toEqual([]);
  });
  it("바뀐 패턴은 서버 이중 방어(hasUnmaskedPii)와도 맞는다", () => {
    const text = "성명: 홍길동\n신청인 홍 길동은 진술하였다.";
    expect(hasUnmaskedPii(masked(text))).toBe(false);
  });
});

describe("띄어쓰기 없이 읽힌 글의 이름 (OCR)", () => {
  const masked = (t: string) => applyMasks(t, detectMasks(t));
  it("호칭에 붙은 한글 이름은 조사 앞까지 가린다", () => {
    expect(masked("신청인홍길동은2019년입국하였다.")).toBe("신청인[이름1]은2019년입국하였다.");
    expect(masked("참고인박철수의진술")).toBe("참고인[이름1]의진술");
  });
  it("호칭에 붙은 대문자 영문 이름", () => {
    expect(masked("신청인KIMGAJJA는2019년")).toBe("신청인[이름1]는2019년");
  });
  it("라벨에 붙은 이름은 다음 칸 라벨 앞에서 끊는다", () => {
    expect(masked("성명:홍길동국적:이집트")).toBe("성명:[이름1]국적:이집트");
    expect(masked("성명홍길동생년월일:1990.1.2")).toBe("성명[이름1]생년월일:[생년월일1]");
  });
  it("호칭 뒤 조사·일반어는 이름으로 보지 않는다", () => {
    const glued = "신청인이본국에서박해를받았다.신청인신문결과신청인진정성이인정된다.원고정부는신청인가족과함께신청인국적은청구인정치적의견";
    expect(detectMasks(glued).filter((m) => m.type === "이름")).toEqual([]);
  });
});

describe("라벨 없는 이름·쉼표 이름 등 빈틈", () => {
  const masked = (t: string) => applyMasks(t, detectMasks(t));
  it("쉼표로 성을 나눈 영문 이름과, 순서를 바꾼 같은 이름", () => {
    const out = masked("성명 (Name in Full) HASSAN, Mohammed Ali\nMohammed Ali Hassan stated that");
    expect(out).not.toMatch(/HASSAN|Hassan|Mohammed/);
  });
  it("이름 뒤 괄호 속 한글 음역, 단 (이하 …)는 아니다", () => {
    expect(masked("신청인: KIM GAJJA (무함마드 알리 하산)")).not.toContain("무함마드");
    expect(detectMasks("원고 김가자 (이하 원고)").map((m) => m.original)).toEqual(["김가자"]);
  });
  it("콜론 없는 라벨 뒤 줄 전체가 성씨 목록에 없는 한글 이름", () => {
    expect(masked("성 명 아무개 가나다\n신청인 아무개 가나다는 입국하였다")).not.toContain("아무개");
    expect(detectMasks("성명 국적 생년월일\n성명 불상\n이름 기재 생략").filter((m) => m.type === "이름")).toEqual([]);
  });
  it("영어 본문의 호칭·가족 낱말 뒤 이름, 한글 가족 낱말에 붙은 영문 이름", () => {
    expect(masked("To: Mr. GAJJA KIM, born 15 March 1990")).toBe("To: Mr. [이름1], born [생년월일1]");
    expect(masked("My brother Omar Hassan was arrested.")).toBe("My brother [이름1] was arrested.");
    expect(masked("답변:동생Omar Hassan이 체포되었습니다.")).toBe("답변:동생[이름1]이 체포되었습니다.");
    expect(detectMasks("My brother was arrested. My mother and sister fled to Turkey. A group called Hezbollah attacked.")).toEqual([]);
  });
  it("영문 신분증 번호, 덜 닫힌 영어 괄호 뒤 생년월일", () => {
    expect(masked("Identity Card No. AT-4471902")).toBe("Identity Card No. [주민번호1]");
    expect(masked("2.생년월일(Date of Brt 1990.03.15")).toBe("2.생년월일(Date of Brt [생년월일1]");
    expect(detectMasks("The Identity Card No. field was left blank.")).toEqual([]);
  });
  it("OCR이 한 글자 잘못 읽은 영문 이름도 가린다, 나라 이름은 두고", () => {
    expect(masked("Name: KIM GAJJA\nThe applicant Km Gaja stated")).not.toContain("Gaja");
    expect(masked("Name: Omar Hassan\nHe fled Oman.")).toContain("Oman");
  });
});

describe("실물 스캔에서 새던 결정통지서 이름 (#246)", () => {
  // 모두 지어낸 이름이다
  const names = (t: string) => detectMasks(t).filter((m) => m.type === "이름").map((m) => m.original);
  it("귀하를 숫자로 읽은 꼬리·괄호 없는 라벨", () => {
    expect(names("NOTICE ON NON-RECOGNITION OF REFUGEE STATUS\nGAJJA KIM DOE 73\n1. (Name in Full)\n2. (Date of Birth)")).toContain("GAJJA KIM DOE");
    expect(names("NOTICE ON NON-RECOGNITION OF REFUGEE STATUS\nHONG GILDONG 2l\n1. (Name in Full)")).toContain("HONG GILDONG");
    expect(names("DISAPPROVAL NOTICE ON APPEAL\nGAJJA KIM DOE 7\n1. Name in Full)\n2. ) (Date of Birth)")).toContain("GAJJA KIM DOE");
  });
  it("성명 뒤 대문자 이름(붙은 꼴 포함), 서식 낱말은 아님", () => {
    expect(names("난민불인정사유서\n신청인성명 HONGGILDONGKIM\n신청인은 …")).toContain("HONGGILDONGKIM");
    expect(names("성명 KIM GAJJA\n국적 가나")).toContain("KIM GAJJA");
    expect(names("성명 NAME 국적 NATIONALITY")).toEqual([]);
  });
  it("법조문·OCR 라벨 오탐 없음", () => {
    expect(names("4. 원고 국적국 정부의 박해 정황")).toEqual([]);
    expect(names("한 종류의 박해가 가해지는지, 4. (신청인)처럼 외국에서")).toEqual([]);
    expect(names("Authorized Name: Dato of Birth:")).toEqual([]);
  });
});
