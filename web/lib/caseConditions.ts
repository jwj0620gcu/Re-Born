/**
 * 인터뷰 결과(+자료 분석값)를 사건 조건 구조로 정리한다. 브라우저 안에서만, 규칙 기반.
 * 답변을 바꾸거나 지어내지 않는다 — 서술어·문장부호를 떼고 국가명만 뽑을 뿐, 모르는 값은 null(미상)로 둔다.
 * 시기(period)는 연 단위로만 남긴다: 월·일·문장 조각은 버린다(정확한 날짜가 밖으로 새지 않게).
 */
import type { Extracted } from "@/lib/deid";
import {
  findCountries,
  findCountry,
  isNoAnswer,
  isNothingAnswer,
  isUnknownAnswer,
  mentionsRegion,
  trimAnswer,
  withoutCountry,
  type QuestionKind,
} from "@/lib/interviewCheck";

export type ConditionKey = "country" | "region" | "period" | "profile" | "issues";

export interface CaseConditions {
  country: string | null;
  region: string | null;
  /** "2015" 또는 "2015~2017". 연도를 못 찾으면 null */
  period: string | null;
  /** 신청인 특성(profile 답변, 서술어만 뗌). "모름"이거나 답이 없으면 null */
  profile: string | null;
  issues: string[];
  /** null이거나 비어 있는 항목 */
  missing: ConditionKey[];
}

/** 조건 계산에 필요한 답변 필드만 (InterviewStep의 QA, interviewApi의 HistoryItem 모두 맞는다) */
export interface ConditionAnswer {
  a: string;
  kind: QuestionKind;
  issue?: string;
}

const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
const joinOrNull = (xs: string[]) => (xs.length > 0 ? xs.join(" · ") : null);
const YES = /^(네|넵|예|응|ㅇㅇ|좋|맞|그래|오케이|ok|okay|yes|확인|진행)/i;
// 앞뒤가 숫자가 아닌 19xx·20xx만 연도로 본다 (긴 번호 속 숫자 제외)
const YEAR = /(?<!\d)(?:19|20)\d{2}(?!\d)/g;
// 전화번호 꼴(010-2015-0000)의 가운데 묶음이 연도로 잡히지 않게 먼저 지운다
const PHONE_LIKE = /\d{2,4}-\d{3,4}-\d{4}/g;
const FILLER_WORD = /^(네|넵|예|응|ㅇㅇ|아니요|아니오|아뇨|없음|없습니다|없어요|모름|몰라요|괜찮아요|그냥)$/;

/** 내용 없는 답: 공백 뺀 길이 2자 이하이거나 짧은 응답어만으로 된 것 (끝 문장부호 무시) */
function isEmptyAnswer(a: string) {
  const words = a.split(/[\s,]+/).map((w) => w.replace(/[.!?~…]+$/, "")).filter(Boolean);
  return words.join("").length <= 2 || words.every((w) => FILLER_WORD.test(w));
}

/** 글에서 연도만 뽑아 "2015" 또는 "2015~2017"로. 연도가 없으면("최근"·"모름" 등) null */
export function normalizePeriod(texts: readonly string[]): string | null {
  const years = texts.flatMap((t) => t.replace(PHONE_LIKE, " ").match(YEAR) ?? []).map(Number);
  if (years.length === 0) return null;
  const lo = Math.min(...years);
  const hi = Math.max(...years);
  return lo === hi ? String(lo) : `${lo}~${hi}`;
}

/** 국가명을 빼면 "출신국가가", "국적은"처럼 출신을 밝히는 말만 남는 답 — 쟁점이 아니라 국가 답이다 */
const COUNTRY_ONLY_REST = /^(?:신청인의?\s*)?(?:출신\s*(?:국가|국|지)?|국적|나라|고향)?\s*(?:은|는|이|가)?$/;
function isCountryStatement(a: string) {
  return findCountries(a).length > 0 && COUNTRY_ONLY_REST.test(trimAnswer(withoutCountry(a)).replace(/\s+/g, " ").trim());
}

/** 사용자가 직접 답한 쟁점 (confirm은 "네"면 제안 쟁점, 다른 내용이면 그 내용) */
function issuesFrom(qa: readonly ConditionAnswer[]): string[] {
  const issues: string[] = [];
  for (const p of qa) {
    if (isUnknownAnswer(p.a)) continue;
    if (p.kind === "confirm" && YES.test(p.a.trim())) {
      issues.push(p.issue ?? p.a);
      continue;
    }
    // "출신국가가 미국"처럼 국가만 밝힌 답은 국가로 쓰고 쟁점에는 넣지 않는다
    if (isCountryStatement(p.a)) continue;
    if (p.kind === "issue") issues.push(p.a);
    if (p.kind === "confirm" && !isNoAnswer(p.a)) issues.push(p.a);
    if (p.kind === "open" && !isNothingAnswer(p.a) && !isEmptyAnswer(p.a)) issues.push(p.a);
  }
  return uniq(issues);
}

/** 신청인이 지금 머무는 나라 — 다른 답변에 나와도 출신국으로 보지 않는다 */
const HOST_COUNTRIES = new Set(["한국"]);
/** 출신을 밝히는 말이 함께 있는 답을 먼저 본다 ("북한 사람", "출신국가가 미국", "탈북민") */
const ORIGIN_CUE = /출신|국적|사람|탈북|에서\s*왔|태어|고향/;

/**
 * 국가 질문에 "모름"으로 답했거나 국가 질문이 없었을 때, 다른 답변에서 뒤늦게 밝힌 국가를 찾는다.
 * 추정하지 않는다: 출신을 밝히는 답에서 한 나라만 나오면 그 나라, 아니면 모든 답에서 한 나라만 나올 때만 쓴다.
 * 여러 나라가 나오면(경유국·박해 장소 등) 미상(null)으로 둔다.
 */
function lateCountry(qa: readonly ConditionAnswer[]): string | null {
  const texts = qa.filter((p) => !isUnknownAnswer(p.a)).map((p) => p.a);
  const countriesIn = (ts: string[]) =>
    uniq(ts.flatMap((t) => [...findCountries(t), ...(/탈북/.test(t) ? ["북한"] : [])])).filter((c) => !HOST_COUNTRIES.has(c));
  const cued = countriesIn(texts.filter((t) => ORIGIN_CUE.test(t)));
  if (cued.length > 0) return cued.length === 1 ? cued[0] : null;
  const any = countriesIn(texts);
  return any.length === 1 ? any[0] : null;
}

export function buildCaseConditions(extracted: Extracted | null, qa: readonly ConditionAnswer[]): CaseConditions {
  const answers = (...kinds: QuestionKind[]) =>
    uniq(qa.filter((p) => kinds.includes(p.kind) && !isUnknownAnswer(p.a)).map((p) => p.a));

  // "가나입니다." → "가나": 국가명이 있으면 그것만, 없으면 서술어만 뗀 답변
  const countryAnswers = uniq(answers("country", "countryRegion").map((a) => findCountry(a) ?? trimAnswer(a)));
  // 국가 질문 답 → 다른 답변에서 뒤늦게 밝힌 국가 → 자료에서 읽은 국가 순
  const country = joinOrNull(countryAnswers) ?? lateCountry(qa) ?? extracted?.country ?? null;
  // 국가+지역 답변("가나의 아샨티주")은 국가명을 뺀 나머지를 지역으로
  const regionOf = (a: string) => trimAnswer(withoutCountry(a).replace(/^[\s,·]*(의\s*)?/, ""));
  const regionAnswers = uniq([
    ...answers("region").map(trimAnswer),
    ...answers("countryRegion").filter(mentionsRegion).map(regionOf),
  ]);
  const region = joinOrNull(regionAnswers) ?? extracted?.region ?? null;

  // 시기 답변에서 연도를 뽑으면 그 답변만 쓴다. 모두 "모름"이거나 연도가 없으면 문서 사건의 when(연·월)을 쓴다
  // — what(문장 조각)은 쓰지 않는다. ("모름"이 문서에서 읽은 시기를 지우지 않게)
  const timeAnswers = qa.filter((p) => p.kind === "time" && !isUnknownAnswer(p.a)).map((p) => p.a);
  const period =
    normalizePeriod(timeAnswers) ?? normalizePeriod((extracted?.events ?? []).flatMap((e) => (e.when ? [e.when] : [])));

  // 길이는 여기서 자르지 않는다 — 밖으로 나갈 때 buildInterviewRequest가 known 규칙(MAX_KNOWN_TEXT)으로 자른다
  const profile = joinOrNull(uniq(answers("profile").map(trimAnswer)));

  const issues = issuesFrom(qa);
  const base = { country, region, period, profile, issues };
  const missing = (Object.keys(base) as ConditionKey[]).filter((k) => {
    const v = base[k];
    return v === null || (Array.isArray(v) && v.length === 0);
  });
  return { ...base, missing };
}

/** 인터뷰에서 물어볼 수 있는 항목 */
export const ASK_KEYS = ["country", "region", "period", "profile", "issues"] as const;
export type AskKey = (typeof ASK_KEYS)[number];

const ASK_KINDS: Record<AskKey, readonly QuestionKind[]> = {
  country: ["country", "countryRegion"],
  region: ["region", "countryRegion"],
  period: ["time"],
  profile: ["profile"],
  issues: ["issue"],
};

/**
 * 아직 물어볼 항목: 값이 비어 있고 그 종류의 질문에 답한 적도 없는 것.
 * "모름"으로 답한 항목은 빼서 같은 질문을 반복하지 않는다.
 * issues는 confirm/open에 내용 있는 답이 있으면 이미 채워져 있으므로 값만 보면 된다.
 */
export function askMissing(c: CaseConditions, qa: readonly ConditionAnswer[]): AskKey[] {
  return ASK_KEYS.filter((k) => c.missing.includes(k) && !qa.some((p) => ASK_KINDS[k].includes(p.kind)));
}

/** 조사를 시작할 수 있는지: 서버(/api/research)는 국가 없는 요청을 400으로 거절한다. 공백뿐인 값도 없는 것으로 본다. */
export function canStartResearch(conditions: { country: string | null }): boolean {
  return Boolean(conditions.country?.trim());
}

/** 쟁점이 없을 때 국가만으로 조사하기 위한 기본 쟁점 */
export const DEFAULT_ISSUE = "해당 국가의 전반적인 인권 상황";

/** 조사에 보낼 쟁점: 공백뿐인 쟁점은 빼고, 남는 게 없으면 기본 쟁점 1개 */
export function researchIssues(issues: string[]): string[] {
  const real = issues.filter((s) => s.trim());
  return real.length > 0 ? real : [DEFAULT_ISSUE];
}

/**
 * 진행 표시: 물어볼 항목(ASK_KEYS) + 박해 질문 1개.
 * 박해는 CaseConditions 항목이 아니라 따로 센다 — 답했으면("모름" 포함) 살펴본 것으로 친다.
 */
export function interviewProgress(extracted: Extracted | null, qa: readonly ConditionAnswer[]): { n: number; total: number } {
  const total = ASK_KEYS.length + 1;
  const asked = ASK_KEYS.length - askMissing(buildCaseConditions(extracted, qa), qa).length;
  return { n: asked + (qa.some((p) => p.kind === "persecution") ? 1 : 0), total };
}
