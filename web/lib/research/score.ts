/**
 * 3.I3 쟁점-문단 타당성 %.
 *
 * AI는 범주(assessment)만 고르고, 숫자는 여기서 고정 가중치로 계산한다 — 모델이 % 를 직접 쓰지 않는다.
 * 가중치는 tools/coi.py ASSESS(v3, 2026-11-11 r2 382카드 보정)와 같아야 한다. 바꾸면 양쪽을 함께 바꾼다
 * (score.test.ts가 coi.py 표와 대조한다).
 * 합계 최대 100. 변호사 판정(동등/부분/무관)으로 보정하기 전까지는 "근거 적합도 추정치"다 — 난민 인정 가능성이 아니다.
 */
import type { Assessment, EvidenceCard, ScorePart } from "./types";

type Weighted = Exclude<keyof Assessment, "stance">;

export const ASSESS: { [K in Weighted]: Record<Assessment[K], number> } = {
  issue_fit: { direct: 34, partial: 14, background: 4, none: 0 },
  time: { match: 15, adjacent: 9, unknown: 4, mismatch: 2 },
  region: { match: 8, national: 8, unknown: 3, other: 2 },
  group: { match: 8, broader: 6, other: 1 },
  activity_level: { match: 5, broader: 4, unknown: 3, higher_only: 1 },
  risk_type: { match: 12, related: 3, other: 0 },
  source_tier: {
    gov_io: 10,
    ngo_major: 9,
    tribunal_coi: 10,
    research: 7,
    news_international: 6,
    news_local: 5,
    other: 2,
  },
  specificity: { concrete: 3, general: 1 },
};

export const READING_MAX = 5;

export const ASSESS_LABEL: Record<Weighted | "reading", string> = {
  issue_fit: "쟁점 적합",
  time: "시기",
  region: "지역",
  group: "대상 집단",
  activity_level: "활동 수준",
  risk_type: "위험 유형",
  source_tier: "출처",
  specificity: "구체성",
  reading: "열람 범위",
};

/** 범주 값의 화면 표기 */
export const VALUE_LABEL: Record<string, string> = {
  direct: "직접",
  partial: "일부",
  background: "배경",
  none: "무관",
  match: "일치",
  adjacent: "인접(±2년)",
  mismatch: "불일치",
  unknown: "미상",
  national: "전국 서술",
  other: "다름",
  broader: "상위 범주",
  higher_only: "지도부 사례만",
  related: "관련",
  gov_io: "정부·국제기구",
  tribunal_coi: "심판소 COI",
  ngo_major: "주요 NGO",
  research: "연구·조사",
  news_international: "국제 언론",
  news_local: "현지 언론",
  concrete: "구체적",
  general: "일반적",
  supports: "지지",
  limits: "불리·한정",
};

export const WEIGHTED_KEYS = Object.keys(ASSESS) as Weighted[];
export const STANCES = ["supports", "limits"] as const;

/**
 * 열람 범위(도구 기록): 문서의 20% 이상 또는 30문단 이상을 모델이 실제로 봤으면 문맥 확인으로 5점, 아니면 3점.
 * coi.py reading_points와 같다.
 */
export function readingPoints(readCount: number, totalParagraphs: number): number {
  if (totalParagraphs <= 0) return 0;
  return readCount >= 30 || readCount / totalParagraphs >= 0.2 ? READING_MAX : 3;
}

/** 범주 값이 표에 있는지 검사한다. 틀린 키 목록을 돌려준다(빈 배열이면 통과). */
export function invalidAssessmentKeys(a: Record<string, unknown>): string[] {
  const bad: string[] = WEIGHTED_KEYS.filter((k) => typeof a[k] !== "string" || !(String(a[k]) in ASSESS[k]));
  if (!STANCES.includes(a.stance as (typeof STANCES)[number])) bad.push("stance");
  return bad;
}

export function validity(a: Assessment, readCount: number, totalParagraphs: number): { pct: number; parts: ScorePart[] } {
  const parts: ScorePart[] = WEIGHTED_KEYS.map((k) => {
    const table = ASSESS[k] as Record<string, number>;
    const value = a[k] as string;
    return {
      key: k,
      label: ASSESS_LABEL[k],
      value: VALUE_LABEL[value] ?? value,
      points: table[value] ?? 0,
      max: Math.max(...Object.values(table)),
    };
  });
  const reading = readingPoints(readCount, totalParagraphs);
  parts.push({
    key: "reading",
    label: ASSESS_LABEL.reading,
    value: `${readCount}/${totalParagraphs}문단`,
    points: reading,
    max: READING_MAX,
  });
  const pct = parts.reduce((s, p) => s + p.points, 0);
  return { pct: Math.max(0, Math.min(100, pct)), parts };
}

/**
 * 쟁점별 뒷받침 %: 서로 다른 발행처의 상위 3개 지지 카드로 0.6/0.25/0.15 가중합 (coi.py issue_support와 같다).
 * 같은 기관 문서를 여러 장 모아도 올라가지 않고, 독립 출처가 겹칠 때 올라간다.
 */
export function issueSupport(
  issueId: string,
  cards: readonly { issueId: string; pct: number; stance: Assessment["stance"]; publisherKey: string }[],
): { supportPct: number; publishers: number; counterCards: number; cards: number } {
  const best = new Map<string, number>();
  let counter = 0;
  let n = 0;
  for (const c of cards) {
    if (c.issueId !== issueId) continue;
    n += 1;
    if (c.stance === "limits") {
      counter += 1;
      continue;
    }
    const key = c.publisherKey.trim().toLowerCase();
    best.set(key, Math.max(best.get(key) ?? 0, c.pct));
  }
  const top = [...best.values()].sort((x, y) => y - x).concat([0, 0, 0]);
  // coi.py는 Python round(은행가 반올림)지만 입력이 정수 가중합이라 .5 경계가 드물다 — Math.round로 둔다
  return {
    supportPct: Math.round(0.6 * top[0] + 0.25 * top[1] + 0.15 * top[2]),
    publishers: best.size,
    counterCards: counter,
    cards: n,
  };
}

/** % 구간 색 (UI용): 0~30 낮음 · 31~50 부분 · 51~70 보통 · 71~89 높음 · 90~ 매우 높음 */
export function pctTone(pct: number) {
  if (pct <= 30) return { label: "낮음", badge: "bg-red-50 text-red-700 ring-red-200", bar: "bg-red-500" };
  if (pct <= 50) return { label: "부분", badge: "bg-orange-50 text-orange-700 ring-orange-200", bar: "bg-orange-500" };
  if (pct <= 70) return { label: "보통", badge: "bg-yellow-50 text-yellow-800 ring-yellow-300", bar: "bg-yellow-400" };
  if (pct <= 89) return { label: "높음", badge: "bg-lime-50 text-lime-800 ring-lime-300", bar: "bg-lime-500" };
  return { label: "매우 높음", badge: "bg-green-50 text-green-800 ring-green-300", bar: "bg-green-600" };
}


/** 각 쟁점의 직접 뒷받침과 관련 제한 근거를 먼저 보여 준다. */
export function orderForReview(cards: readonly EvidenceCard[]): EvidenceCard[] {
  const byFit = [...cards].sort((a, b) =>
    ASSESS.issue_fit[b.assessment.issue_fit] - ASSESS.issue_fit[a.assessment.issue_fit] || b.pct - a.pct,
  );
  const first = new Map<string, EvidenceCard>();
  for (const card of byFit) {
    const { issue_fit, stance } = card.assessment;
    if (issue_fit !== "direct" && !(issue_fit === "partial" && stance === "limits")) continue;
    const key = `${card.issueId}:${stance}`;
    if (!first.has(key)) first.set(key, card);
  }
  const leading = new Set(first.values());
  return [...leading, ...byFit.filter(card => !leading.has(card))];
}

/** 쟁점 하나의 근거가 이 수 이상이면 타당성이 낮은 카드를 검토 목록에서 뺀다 */
export const CROWDED_ISSUE_CARDS = 25;
/** 근거가 많은 쟁점에서 검토 목록에 남기는 최소 타당성 % */
export const CROWDED_MIN_PCT = 60;

/**
 * 검토 화면에 올릴 카드. 일반 정황(배경) 카드는 항상 빼고, 근거가 많은 쟁점에서는 타당성이 낮은 카드도 뺀다.
 * 조사 결과는 그대로 두고 화면 목록만 줄인다. keep이 참인 카드(채택한 근거)는 빼지 않는다.
 */
export function cardsForReview<T extends Pick<EvidenceCard, "issueId" | "pct" | "assessment">>(
  cards: readonly T[],
  keep: (card: T) => boolean = () => false,
): T[] {
  const shown = cards.filter(card => card.assessment.issue_fit !== "background");
  const total = new Map<string, number>();
  const strong = new Map<string, number>();
  for (const card of shown) {
    total.set(card.issueId, (total.get(card.issueId) ?? 0) + 1);
    if (card.pct >= CROWDED_MIN_PCT) strong.set(card.issueId, (strong.get(card.issueId) ?? 0) + 1);
  }
  // 남길 카드가 하나도 없는 쟁점은 줄이지 않는다 — 빈 화면보다 낮은 근거라도 보여 준다
  const crowded = (issueId: string) => (total.get(issueId) ?? 0) >= CROWDED_ISSUE_CARDS && (strong.get(issueId) ?? 0) > 0;
  return shown.filter(card => !crowded(card.issueId) || card.pct >= CROWDED_MIN_PCT || keep(card));
}
