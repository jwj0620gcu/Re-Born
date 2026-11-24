/**
 * 인터뷰 답의 코드 검사 — 서버(/api/interview)가 AI를 부르기 전·후에 쓴다.
 * 전: 마지막 답의 문제(있을 수 없는 연도)와 연달아 걸린 답 수를 AI에 함께 넘긴다.
 * 후: AI가 놓친 문제를 코드로 바로잡는다.
 */
import { answerWarnings, impossibleYears, isRejected } from "@/lib/answerCheck";
import type { InterviewRequest, NextQuestion } from "@/lib/interviewApi";

/** 코드가 마지막 답을 따진 결과 — AI에 함께 넘긴다 */
export interface AnswerChecks {
  lastAnswer: string[];
  rejectedInARow: number;
}

/** 마지막 답의 코드 검사와, 그 앞에서 연달아 판정에 걸린 답 수 */
export function answerChecks(req: InterviewRequest, now: Date = new Date()): AnswerChecks {
  const last = req.history.at(-1);
  let rejectedInARow = 0;
  for (let i = req.history.length - 2; i >= 0 && isRejected(req.history[i].verdict); i--) rejectedInARow++;
  return { lastAnswer: last ? answerWarnings(last.a, now) : [], rejectedInARow };
}

/**
 * AI 결과를 코드로 바로잡는다 (AI 판정이 놓쳐도 막히는 바닥).
 * - 마지막 답에 코드가 찾은 문제가 있는데 ok·correction으로 판정했으면 implausible로 바꾼다.
 * - facts.period에 있을 수 없는 연도가 들어 있으면 지우고 확인 필요(unsure)로 옮긴다.
 */
export function enforceChecks(next: NextQuestion, checks: AnswerChecks, now: Date = new Date()): NextQuestion {
  let judge = next.judge;
  if (checks.lastAnswer.length > 0 && (judge.verdict === "ok" || judge.verdict === "correction")) {
    judge = { verdict: "implausible", reason: checks.lastAnswer.join(" / ") };
  }
  let facts = next.facts;
  const bad = facts.period ? impossibleYears(facts.period, now) : [];
  if (bad.length > 0) {
    const note = `시기: ${facts.period}(있을 수 없는 연도)`;
    facts = { ...facts, period: null, unsure: facts.unsure.includes(note) ? facts.unsure : [...facts.unsure, note] };
  }
  return { ...next, judge, facts };
}
