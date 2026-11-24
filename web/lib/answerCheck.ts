/**
 * 인터뷰 답을 코드로 확실히 따질 수 있는 것만 따진다 — AI 판정(judge)이 놓쳐도 막히는 바닥.
 * 지금은 연도만 본다: 아직 오지 않은 해, 너무 오래전 해(1900년 전)는 사건 시기일 수 없다.
 * 서버(답을 AI에 넘길 때 알림·AI 결과 바로잡기)와 클라이언트(사건 조건의 시기)가 함께 쓴다.
 */

/**
 * 방금 받은 답의 판정.
 * ok 질문에 맞는 답 · unknown 모름 · correction 앞의 답을 고침 ·
 * implausible 말이 안 됨(미래 연도, 불가능한 사실, 자료·앞의 답과 정면으로 어긋남) ·
 * off_topic 질문·사건과 무관 · asks_assistant 어시스턴트에게 묻는 말(의견·잡담)
 */
export const VERDICTS = ["ok", "unknown", "correction", "implausible", "off_topic", "asks_assistant"] as const;
export type Verdict = (typeof VERDICTS)[number];
/** 이 판정을 받은 답은 사건 조건(국가·시기 등)에 쓰지 않는다 */
export const REJECTED_VERDICTS: readonly Verdict[] = ["implausible", "off_topic", "asks_assistant"];
export const isVerdict = (v: unknown): v is Verdict => typeof v === "string" && (VERDICTS as readonly string[]).includes(v);
export const isRejected = (v: Verdict | undefined): boolean => v !== undefined && REJECTED_VERDICTS.includes(v);

/** 사건 시기로 받는 가장 이른 해 */
export const MIN_EVENT_YEAR = 1900;

/** 4자리 연도처럼 보이는 수 (전화번호 같은 긴 숫자 속 4자리는 뺀다) */
const YEAR_LIKE = /(?<![\d-])(1\d{3}|2\d{3})(?![\d-])/g;

/** 글 속 연도 중 사건 시기일 수 없는 것 (아직 오지 않은 해·MIN_EVENT_YEAR 전) */
export function impossibleYears(text: string, now: Date = new Date()): number[] {
  const thisYear = now.getFullYear();
  const out: number[] = [];
  for (const m of text.matchAll(YEAR_LIKE)) {
    const y = Number(m[1]);
    if ((y > thisYear || y < MIN_EVENT_YEAR) && !out.includes(y)) out.push(y);
  }
  return out;
}

/** 답 하나에 대한 코드 검사 결과 (AI에 넘기는 짧은 알림). 문제가 없으면 빈 배열 */
export function answerWarnings(answer: string, now: Date = new Date()): string[] {
  const thisYear = now.getFullYear();
  return impossibleYears(answer, now).map((y) =>
    y > thisYear ? `${y}년은 아직 오지 않은 해다(올해 ${thisYear}년)` : `${y}년은 사건 시기로 보기에 너무 이르다`,
  );
}

/** 사건 시기로 쓸 수 있는 연도인지 */
export function isPossibleYear(y: number, now: Date = new Date()): boolean {
  return y >= MIN_EVENT_YEAR && y <= now.getFullYear();
}
