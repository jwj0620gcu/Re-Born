import { describe, expect, it } from "vitest";
import { askMissing, buildCaseConditions, type ConditionAnswer } from "@/lib/interview/caseConditions";
import { checkAnswer } from "@/lib/interview/questionCheck";

// 가짜 데이터만 쓴다
const unknownCountry: ConditionAnswer = { kind: "country", a: "모름" };

describe("뒤늦게 밝힌 출신 국가", () => {
  it("국가는 모름이라 했다가 쟁점 답에서 밝히면 그 나라로 본다", () => {
    const c = buildCaseConditions(null, [unknownCountry, { kind: "issue", a: "북한사람 탈북민" }]);
    expect(c.country).toBe("북한");
    expect(c.missing).not.toContain("country");
    expect(c.issues).toEqual(["북한사람 탈북민"]);
  });

  it("'탈북'만 말해도 북한으로 본다", () => {
    expect(buildCaseConditions(null, [unknownCountry, { kind: "profile", a: "탈북민입니다" }]).country).toBe("북한");
  });

  it("국가만 밝힌 답은 국가로 쓰고 쟁점에서는 뺀다", () => {
    const c = buildCaseConditions(null, [
      unknownCountry,
      { kind: "region", a: "앨라배마주" },
      { kind: "issue", a: "귀국 시 재박해 위험" },
      { kind: "open", a: "출신국가가 미국" },
    ]);
    expect(c.country).toBe("미국");
    expect(c.region).toBe("앨라배마주");
    expect(c.issues).toEqual(["귀국 시 재박해 위험"]);
  });

  it("체류국 한국은 출신국으로 보지 않는다", () => {
    expect(buildCaseConditions(null, [unknownCountry, { kind: "open", a: "한국에서 난민 신청함" }]).country).toBeNull();
  });

  it("여러 나라가 나오면 추정하지 않고 미상으로 둔다", () => {
    const c = buildCaseConditions(null, [unknownCountry, { kind: "persecution", a: "중국 공안이 체포해 북한으로 송환" }]);
    expect(c.country).toBeNull();
  });

  it("출신을 밝힌 답이 있으면 그 답의 나라를 쓴다", () => {
    const c = buildCaseConditions(null, [
      unknownCountry,
      { kind: "persecution", a: "중국에서 체포됨" },
      { kind: "profile", a: "에리트레아 출신" },
    ]);
    expect(c.country).toBe("에리트레아");
  });

  it("따옴표로 감싼 국가명도 알아듣는다", () => {
    expect(buildCaseConditions(null, [{ kind: "country", a: "'가나'" }]).country).toBe("가나");
    expect(buildCaseConditions(null, [{ kind: "country", a: "“가나”입니다" }]).country).toBe("가나");
  });

  it("국가만 답한 국가+지역 답(country로 기록)은 지역을 아직 안 물은 항목으로 남긴다", () => {
    const qa: ConditionAnswer[] = [{ kind: "country", a: "가나" }];
    const c = buildCaseConditions(null, qa);
    expect(c.country).toBe("가나");
    expect(askMissing(c, qa)).toContain("region");
  });

  it("국가 질문에 답했으면 그 답이 먼저다", () => {
    const c = buildCaseConditions(null, [
      { kind: "country", a: "가나입니다" },
      { kind: "open", a: "나이지리아 출신 남편" },
    ]);
    expect(c.country).toBe("가나");
  });
});

describe("국가 답 확인", () => {
  it.each(["가나", "'가나'", "\"가나\"", "(가나)", "가나입니다"])("국가+지역 질문에 %s 만 답해도 받는다", (a) => {
    expect(checkAnswer("countryRegion", a).ok).toBe(true);
  });
  it("국가가 없는 답은 다시 묻는다", () => {
    expect(checkAnswer("countryRegion", "아샨티주").ok).toBe(false);
  });
});