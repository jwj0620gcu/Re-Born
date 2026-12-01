import { describe, expect, it } from "vitest";
import { answerWarnings, impossibleYears, isRejected } from "@/lib/interview/answerCheck";
import { answerChecks, enforceChecks } from "@/lib/interview/serverChecks";
import { buildCaseConditions, askMissing, normalizePeriod, type ConditionAnswer } from "@/lib/interview/caseConditions";
import {
  EMPTY_FACTS,
  NEXT_QUESTION_SCHEMA,
  parseInterviewRequest,
  parseJudge,
  parseNextQuestion,
  mergeFacts,
  type InterviewRequest,
  type NextQuestion,
} from "@/lib/interview/api";

// 가짜 데이터만 쓴다. 기준일은 2026년으로 고정
const NOW = new Date("2026-06-01T00:00:00Z");
const known = { country: null, region: null, period: null, profile: null };
const req = (history: InterviewRequest["history"]): InterviewRequest => ({
  history,
  issues: [],
  known,
  missing: [],
  doc: [],
  docText: "",
  docTruncated: false,
});
const next = (over: Partial<NextQuestion> = {}): NextQuestion => ({
  judge: { verdict: "ok", reason: "" },
  question: "다음 질문",
  kind: "open",
  ctx: "",
  done: false,
  suggestions: [],
  facts: { ...EMPTY_FACTS, issues: [], unsure: [] },
  ...over,
});

describe("코드로 따지는 연도 (answerCheck)", () => {
  it("아직 오지 않은 해·1900년 전은 사건 시기일 수 없다", () => {
    expect(impossibleYears("2060년이요", NOW)).toEqual([2060]);
    expect(impossibleYears("1850년쯤", NOW)).toEqual([1850]);
    expect(impossibleYears("2019년, 올해 2026년", NOW)).toEqual([]);
  });

  it("전화번호 속 숫자는 연도로 보지 않는다", () => {
    expect(impossibleYears("010-2080-1234", NOW)).toEqual([]);
  });

  it("문제를 AI에 넘길 짧은 알림으로", () => {
    expect(answerWarnings("2080년", NOW)[0]).toContain("아직 오지 않은 해");
    expect(answerWarnings("2019년", NOW)).toEqual([]);
  });
});

describe("판정 형식", () => {
  it("스키마가 판정을 맨 앞에 요구한다", () => {
    expect(NEXT_QUESTION_SCHEMA.required[0]).toBe("judge");
    expect(NEXT_QUESTION_SCHEMA.properties.judge.properties.verdict.enum).toContain("off_topic");
  });

  it("판정이 없으면 ok(예전 응답), 모르는 판정이면 거절", () => {
    expect(parseJudge(undefined)).toEqual({ verdict: "ok", reason: "" });
    expect(parseJudge({ verdict: "weird", reason: "" })).toBeNull();
    const base = { question: "q", kind: "open", ctx: "", done: false, facts: EMPTY_FACTS };
    expect(parseNextQuestion({ ...base, judge: { verdict: "implausible", reason: "미래 연도" } })?.judge.verdict).toBe("implausible");
  });

  it("요청의 이력은 판정을 실어 나른다 (모르는 판정은 거절)", () => {
    const ok = parseInterviewRequest({ history: [{ q: "q", a: "a", kind: "time", verdict: "implausible" }], issues: [] });
    expect(ok?.history[0].verdict).toBe("implausible");
    expect(parseInterviewRequest({ history: [{ q: "q", a: "a", kind: "time", verdict: "nope" }], issues: [] })).toBeNull();
  });

  it("확인 필요 목록은 AI가 새로 정리한 것으로 바꾼다", () => {
    const prev = { ...EMPTY_FACTS, issues: [], unsure: ["시기: 2080년"] };
    expect(mergeFacts(prev, { ...EMPTY_FACTS, issues: [], unsure: [] }).unsure).toEqual([]);
  });
});

describe("서버의 코드 검사 (serverChecks)", () => {
  it("마지막 답의 문제와 연달아 걸린 답 수를 센다", () => {
    const c = answerChecks(
      req([
        { q: "언제?", a: "2060년", kind: "time", verdict: "implausible" },
        { q: "실제로는 언제?", a: "2080년", kind: "time" },
      ]),
      NOW,
    );
    expect(c.lastAnswer).toHaveLength(1);
    expect(c.rejectedInARow).toBe(1);
  });

  it("AI가 미래 연도를 ok로 넘기면 implausible로 바꾼다", () => {
    const out = enforceChecks(next(), { lastAnswer: ["2080년은 아직 오지 않은 해다"], rejectedInARow: 0 }, NOW);
    expect(out.judge.verdict).toBe("implausible");
  });

  it("facts.period에 있을 수 없는 연도가 들어오면 지우고 확인 필요로 옮긴다", () => {
    const out = enforceChecks(next({ facts: { ...EMPTY_FACTS, period: "2080년", issues: [], unsure: [] } }), { lastAnswer: [], rejectedInARow: 0 }, NOW);
    expect(out.facts.period).toBeNull();
    expect(out.facts.unsure[0]).toContain("2080");
  });

  it("문제가 없으면 그대로", () => {
    const n = next({ facts: { ...EMPTY_FACTS, period: "2019년", issues: [], unsure: [] } });
    expect(enforceChecks(n, { lastAnswer: [], rejectedInARow: 0 }, NOW)).toEqual(n);
  });
});

describe("판정에 걸린 답은 사건 조건에 쓰지 않는다", () => {
  it("말이 안 되는 시기·무관한 말은 조건에서 빠진다", () => {
    const qa: ConditionAnswer[] = [
      { a: "2080년", kind: "time", verdict: "implausible" },
      { a: "너는 어느 정당 좋아해?", kind: "issue", verdict: "asks_assistant" },
    ];
    const c = buildCaseConditions(null, qa);
    expect(c.period).toBeNull();
    expect(c.issues).toEqual([]);
    // 걸린 답은 아직 답하지 않은 항목으로 본다
    expect(askMissing(c, qa)).toContain("period");
    expect(isRejected("off_topic")).toBe(true);
    expect(isRejected("unknown")).toBe(false);
  });

  it("시기 정리에서도 아직 오지 않은 해는 뺀다", () => {
    expect(normalizePeriod(["2019년", "2080년"], NOW)).toBe("2019");
    expect(normalizePeriod(["2080년"], NOW)).toBeNull();
  });
});
