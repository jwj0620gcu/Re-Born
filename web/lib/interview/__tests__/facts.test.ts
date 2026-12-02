import { describe, expect, it } from "vitest";
import { askMissing, buildCaseConditions, interviewProgress, type ConditionAnswer } from "@/lib/interview/caseConditions";
import {
  EMPTY_FACTS,
  NEXT_QUESTION_SCHEMA,
  buildInterviewRequest,
  docNotesOf,
  mergeFacts,
  parseInterviewRequest,
  parseNextQuestion,
  type InterviewFacts,
} from "@/lib/interview/api";

// 가짜 데이터만 쓴다
const facts = (f: Partial<InterviewFacts>): InterviewFacts => ({ ...EMPTY_FACTS, issues: [], ...f });

describe("AI 응답 검증 (facts 포함)", () => {
  const base = { question: "어떤 이유로 구금됐나요?", kind: "persecution", ctx: "", done: false };

  it("facts가 있으면 받는다", () => {
    const r = parseNextQuestion({ ...base, facts: facts({ country: "에티오피아", period: "2019년", issues: [" 귀국 시 위험 "] }) });
    expect(r?.facts.country).toBe("에티오피아");
    expect(r?.facts.issues).toEqual(["귀국 시 위험"]);
  });

  it("facts가 없거나 모양이 틀리면 거절한다", () => {
    expect(parseNextQuestion(base)).toBeNull();
    expect(parseNextQuestion({ ...base, facts: { ...facts({}), country: 3 } })).toBeNull();
  });

  it("빈 문자열 사실은 null로 본다", () => {
    expect(parseNextQuestion({ ...base, facts: facts({ region: "  " }) })?.facts.region).toBeNull();
  });

  it("스키마가 facts의 모든 항목을 요구한다 (strict 모드)", () => {
    expect(NEXT_QUESTION_SCHEMA.required).toContain("facts");
    expect(NEXT_QUESTION_SCHEMA.properties.facts.required).toEqual(["country", "region", "period", "profile", "persecution", "issues", "unsure"]);
    expect(NEXT_QUESTION_SCHEMA.required[0]).toBe("judge");
  });
});

describe("facts 합치기", () => {
  it("새 응답이 비운 항목은 이전 값을 지킨다", () => {
    const m = mergeFacts(facts({ country: "에티오피아", issues: ["A"] }), facts({ period: "2019" }));
    expect(m).toMatchObject({ country: "에티오피아", period: "2019", issues: ["A"] });
  });
  it("쟁점은 새로 정리한 목록으로 바꾼다 (말만 바뀐 쟁점이 쌓이지 않게)", () => {
    expect(mergeFacts(facts({ issues: ["귀국 후 재구금 위험"] }), facts({ issues: ["귀국 시 재구금 위험"] })).issues).toEqual([
      "귀국 시 재구금 위험",
    ]);
  });
});

describe("한 답에 여러 항목을 말했을 때", () => {
  const qa: ConditionAnswer[] = [{ kind: "story", a: "에티오피아 출신 야당 지지자로 2019년에 경찰에 구금됐어요" }];
  const said = facts({
    country: "에티오피아",
    period: "2019년",
    profile: "야당 지지자",
    persecution: "경찰에 의한 구금",
  });

  it("facts로 조건을 채우고, 시기는 연 단위로만 남긴다", () => {
    const c = buildCaseConditions(null, qa, said);
    expect(c).toMatchObject({ country: "에티오피아", period: "2019", profile: "야당 지지자" });
    expect(askMissing(c, qa)).toEqual(["region", "issues"]);
  });

  it("사건 개요(story) 답은 쟁점으로 넣지 않는다", () => {
    expect(buildCaseConditions(null, qa, said).issues).toEqual([]);
  });

  it("진행 표시에 facts로 채운 항목과 박해가 들어간다", () => {
    expect(interviewProgress(null, qa, said)).toEqual({ n: 4, total: 6 });
    // facts 없이도 답 속 국가명은 원래 규칙(뒤늦게 밝힌 국가)으로 잡힌다
    expect(interviewProgress(null, qa).n).toBe(1);
  });

  it("정정이 반영된 facts가 질문 종류별 답보다 앞선다", () => {
    const answered: ConditionAnswer[] = [{ kind: "country", a: "투발루" }, { kind: "open", a: "투발루가 아니라 키리바시예요" }];
    expect(buildCaseConditions(null, answered, facts({ country: "키리바시" })).country).toBe("키리바시");
    // AI를 못 써서 facts가 없으면 질문의 답 그대로
    expect(buildCaseConditions(null, [{ kind: "country", a: "투발루" }]).country).toBe("투발루");
  });

  it("facts 시기가 없으면 시기 질문의 답을 쓴다", () => {
    const c = buildCaseConditions(null, [...qa, { kind: "time", a: "2018년" }], facts({ country: "에티오피아" }));
    expect(c.period).toBe("2018");
  });

  it("AI가 정리한 쟁점이 있으면 쟁점 질문의 답 그대로보다 앞선다", () => {
    const withIssue: ConditionAnswer[] = [...qa, { kind: "issue", a: "아까 말했듯이 2019년이요" }];
    expect(buildCaseConditions(null, withIssue, facts({ issues: ["귀국 시 재구금 위험"] })).issues).toEqual(["귀국 시 재구금 위험"]);
    expect(buildCaseConditions(null, withIssue).issues).toEqual(["아까 말했듯이 2019년이요"]);
  });

  it("지역 질문에 지역이 아닌 말로 답하면 지역으로 쓰지 않는다", () => {
    const c = buildCaseConditions(null, [...qa, { kind: "region", a: "아까 말했듯이 2019년이요" }], said);
    expect(c.region).toBeNull();
    expect(buildCaseConditions(null, [...qa, { kind: "region", a: "오로미아주예요" }], said).region).toBe("오로미아주");
  });

  it("'모름' 사실은 채우지 않는다", () => {
    expect(buildCaseConditions(null, qa, facts({ region: "모름" })).region).toBeNull();
  });
});

describe("자료 요약(doc)을 AI 요청에 싣기", () => {
  // 가짜 데이터만 쓴다
  const ex = {
    country: "가상국",
    region: "북부주",
    events: [{ when: "2019년 3월 14일", what: "집회 참가 뒤 구금" }],
    risks: [{ risk: "체포·구금", actor: "경찰" }],
    needsConfirm: ["사건 시기"],
  };

  it("국가·사건·위험·확인 안 된 점을 한 줄씩 만든다", () => {
    expect(docNotesOf(ex)).toEqual([
      "자료에 나온 국가·지역: 가상국 북부주",
      "자료의 사건(2019년 3월 14일): 집회 참가 뒤 구금",
      "자료의 위험: 체포·구금 (행위자: 경찰)",
      "자료에서 확인되지 않은 점: 사건 시기",
    ]);
    expect(docNotesOf(null)).toEqual([]);
  });

  it("요청에는 마스킹·일반화를 거쳐 실린다 (정확한 날짜 → 연도)", () => {
    const req = buildInterviewRequest([], [], [], { country: null, region: null, period: null, profile: null }, [], docNotesOf(ex));
    expect(req.doc[1]).toBe("자료의 사건(2019년): 집회 참가 뒤 구금");
    expect(parseInterviewRequest(req)?.doc).toEqual(req.doc);
  });

  it("doc이 없는 예전 요청도 받고, 형식이 틀리면 거절한다", () => {
    const base = { history: [], issues: [] };
    expect(parseInterviewRequest(base)?.doc).toEqual([]);
    expect(parseInterviewRequest({ ...base, doc: [3] })).toBeNull();
  });
});
