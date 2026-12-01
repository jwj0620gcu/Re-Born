import { describe, expect, it } from "vitest";
import {
  buildCaseConditions,
  canStartResearch,
  DEFAULT_ISSUE,
  interviewProgress,
  researchIssues,
  type ConditionAnswer,
} from "@/lib/interview/caseConditions";
import {
  checkAnswer,
  displayAnswer,
  endsWithUnknowns,
  ISSUE_EXAMPLES,
  isUnknownAnswer,
  mentionsRegion,
  isMeaningless,
} from "@/lib/interview/questionCheck";
import { parseSuggestions } from "@/lib/interview/api";

// 가짜 데이터만 쓴다
describe("연속 모름", () => {
  it("직전 답변 2개가 모두 모름이면 true", () => {
    expect(endsWithUnknowns([{ a: "가나" }, { a: "모름" }, { a: "잘 모르겠어요" }])).toBe(true);
  });
  it("하나만 모름이거나 사이에 답이 있으면 false", () => {
    expect(endsWithUnknowns([{ a: "모름" }])).toBe(false);
    expect(endsWithUnknowns([{ a: "모름" }, { a: "2020년" }])).toBe(false);
  });
});

describe("AI 질문 답변 검사", () => {
  it("의미 없는 입력만 막는다", () => {
    expect(isMeaningless("ㅋㅋㅋ")).toBe(true);
    expect(isMeaningless("   ")).toBe(true);
    expect(isMeaningless("asdf")).toBe(true);
  });
  it("질문과 다른 내용이어도 문장이면 받는다 (되묻기는 AI가 한다)", () => {
    expect(isMeaningless("아까 말했듯이 2019년이요")).toBe(false);
    expect(isMeaningless("He was detained by police")).toBe(false);
  });
});

describe("확인 화면 표시 정리", () => {
  it("끝 서술어·마침표를 뗀다", () => {
    expect(displayAnswer("가나입니다.")).toBe("가나");
    expect(displayAnswer("기독교 종교적 탄압입니다.")).toBe("기독교 종교적 탄압");
    expect(displayAnswer("요르단이에요")).toBe("요르단");
  });
  it("낱말 끝 '이다'는 그대로 둔다", () => {
    expect(displayAnswer("아이다")).toBe("아이다");
    expect(displayAnswer("가나입니다.")).toBe("가나");
  });
  it("정리 결과가 비면 원문을 쓴다", () => {
    expect(displayAnswer("입니다.")).toBe("입니다.");
  });
});

describe("안내 문구", () => {
  it("모든 질문 종류가 모름을 받는다 (모름 버튼 노출 조건)", () => {
    for (const k of ["country", "region", "time", "persecution", "profile", "issue", "confirm", "open"] as const)
      expect(checkAnswer(k, "모름").ok).toBe(true);
  });
});

describe("빠른 답변 칩", () => {
  it("‘모르겠습니다’는 모름으로 인식한다", () => {
    expect(isUnknownAnswer("모르겠습니다")).toBe(true);
  });
  // AI가 국가 칩으로 주는 나라 이름 예 — 답으로 통과하고 지역으로 잡히지 않아야 한다
  const COUNTRY_CHIPS = ["러시아", "인도", "미얀마", "방글라데시", "말레이시아"];
  it("국가 칩은 국가·국가+지역 질문을 통과한다", () => {
    for (const c of COUNTRY_CHIPS) {
      expect(checkAnswer("country", c).ok).toBe(true);
      expect(checkAnswer("countryRegion", c).ok).toBe(true);
    }
  });
  it("국가 칩은 지역으로 잡히지 않는다 (‘인도’의 ‘도’ 포함)", () => {
    for (const c of COUNTRY_CHIPS) expect(mentionsRegion(c)).toBe(false);
  });
  it("쟁점 칩은 쟁점 질문을 통과하고 쟁점으로 정리된다", () => {
    for (const s of ISSUE_EXAMPLES) {
      expect(checkAnswer("issue", s).ok).toBe(true);
      expect(buildCaseConditions(null, [{ kind: "issue", a: s }]).issues).toContain(s);
    }
  });
  it("AI 추천 칩 정리: 공백·빈 것·긴 것·중복·모름 류를 빼고 4개까지", () => {
    expect(parseSuggestions(undefined)).toEqual([]);
    expect(parseSuggestions(" 미얀마 ")).toBeNull();
    expect(parseSuggestions([" 미얀마 ", "방글라데시", "미얀마", "", "모르겠습니다", "가".repeat(31), "네", "아니요", "기타"])).toEqual([
      "미얀마",
      "방글라데시",
      "네",
      "아니요",
    ]);
    expect(parseSuggestions([1])).toBeNull();
  });
});

describe("진행 표시", () => {
  const base: ConditionAnswer[] = [
    { kind: "country", a: "가나" },
    { kind: "region", a: "북부" },
    { kind: "time", a: "2020년" },
    { kind: "profile", a: "기독교인" },
    { kind: "issue", a: "종교 박해" },
  ];
  it("박해 답변이 없으면 n < total", () => {
    const { n, total } = interviewProgress(null, base);
    expect(n).toBeLessThan(total);
  });
  it("박해에 모름으로 답해도 1이 더해진다", () => {
    const before = interviewProgress(null, base).n;
    expect(interviewProgress(null, [...base, { kind: "persecution", a: "모름" }]).n).toBe(before + 1);
  });
  it("모든 항목을 살펴보면 n === total", () => {
    const { n, total } = interviewProgress(null, [...base, { kind: "persecution", a: "무장단체의 위협" }]);
    expect(n).toBe(total);
  });
});

describe("조사 시작 가능 여부", () => {
  it("국가가 없거나 공백뿐이면 시작할 수 없다", () => {
    expect(canStartResearch({ country: null })).toBe(false);
    expect(canStartResearch({ country: "" })).toBe(false);
    expect(canStartResearch({ country: "  " })).toBe(false);
  });
  it("국가가 있으면 시작할 수 있다", () => {
    expect(canStartResearch({ country: "가나" })).toBe(true);
  });
});

describe("기본 쟁점", () => {
  it("쟁점이 있으면 그대로", () => {
    expect(researchIssues(["가짜 쟁점 A", "가짜 쟁점 B"])).toEqual(["가짜 쟁점 A", "가짜 쟁점 B"]);
  });
  it("쟁점이 없으면 기본 쟁점 1개", () => {
    expect(researchIssues([])).toEqual([DEFAULT_ISSUE]);
  });
  it("공백뿐인 쟁점이면 기본 쟁점", () => {
    expect(researchIssues(["  ", "\n"])).toEqual([DEFAULT_ISSUE]);
  });
});
