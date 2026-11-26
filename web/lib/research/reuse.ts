/**
 * 이전 조사 결과 재사용 — 쟁점 확정으로 돌아갔다가 다시 조사를 시작할 때 토큰을 아낀다.
 *
 * - 국가·지역·시기가 그대로이고 쟁점도 그대로면: 새로 조사하지 않고 이전 결과를 그대로 보여 준다.
 * - 국가·지역·시기가 그대로이고 쟁점 일부만 바뀌었으면: 그대로인 쟁점의 결과는 가져오고, 바뀐(새) 쟁점만 조사한다.
 * - 국가·지역·시기가 바뀌었거나 겹치는 쟁점이 없으면: 처음부터 조사한다(null).
 *
 * 쟁점은 문장이 똑같을 때만 "그대로"로 본다. 쟁점 번호(id)는 화면 순서라서 바뀔 수 있으므로,
 * 가져온 카드·문서·지지도의 쟁점 번호를 새 번호로 바꿔 준다.
 */
import { evidenceIdentity } from "./evidenceIdentity";
import type { DocRow, EvidenceCard, IssueSupport, ResearchInput } from "./types";

export interface IssuePlanInfo {
  caseTypes: string[];
  queries: string[];
  editions: string[];
}

/** 끝난 조사 한 번의 결과 (화면 상태에서 쟁점별로 나눌 수 있는 부분) */
export interface ResearchResult {
  docs: DocRow[];
  cards: EvidenceCard[];
  support: IssueSupport[];
  plans: Record<string, IssuePlanInfo>;
  /** sha256 → 원문 파일 (제출 서류용) */
  originals: Readonly<Record<string, Blob>>;
  elapsedMs: number | null;
}

export interface ReusePlan {
  /** 새로 조사할 쟁점만 담은 요청. null이면 조사 없이 carried를 그대로 보여 준다 */
  request: ResearchInput | null;
  /** 이전 결과에서 가져온 부분 (쟁점 번호는 새 번호) */
  carried: ResearchResult;
  /** 이전 근거 정체성(evidenceIdentity) → 새 정체성. 채택 표시를 이어 가는 데 쓴다 */
  identityMap: ReadonlyMap<string, string>;
  /** 쟁점 번호가 하나도 바뀌지 않았는가 (저장된 실행을 그대로 이어 쓸 수 있는가) */
  sameIds: boolean;
}

const norm = (s: string | null | undefined) => (s ?? "").trim();

/** 국가·지역·시기가 같은가 — 하나라도 다르면 모든 쟁점의 검색어가 달라지므로 재사용하지 않는다 */
export function sameConditions(a: ResearchInput, b: ResearchInput): boolean {
  return norm(a.country) === norm(b.country) && norm(a.region) === norm(b.region) && norm(a.period) === norm(b.period);
}

/** 카드 id는 `${docId}:${issueId}:...` 모양이다 — 쟁점 번호 부분만 바꾼다 */
function remapCardId(card: EvidenceCard, to: string): string {
  const prefix = `${card.docId}:${card.issueId}:`;
  return card.id.startsWith(prefix) ? `${card.docId}:${to}:${card.id.slice(prefix.length)}` : `${card.id}~${to}`;
}

export function planReuse(previous: { input: ResearchInput; result: ResearchResult } | null, next: ResearchInput): ReusePlan | null {
  if (!previous || !sameConditions(previous.input, next)) return null;

  // 이전 쟁점 번호 → 새 쟁점 번호 (문장이 똑같은 쟁점끼리, 한 번씩만 짝짓는다)
  const unused = new Map<string, string[]>();
  for (const issue of previous.input.issues) {
    const key = norm(issue.text);
    unused.set(key, [...(unused.get(key) ?? []), issue.id]);
  }
  const idMap = new Map<string, string>();
  const fresh: ResearchInput["issues"] = [];
  for (const issue of next.issues) {
    const old = unused.get(norm(issue.text))?.shift();
    if (old !== undefined) idMap.set(old, issue.id);
    else fresh.push(issue);
  }
  if (idMap.size === 0) return null;

  const { result } = previous;
  const identityMap = new Map<string, string>();
  const cards: EvidenceCard[] = [];
  for (const card of result.cards) {
    const to = idMap.get(card.issueId);
    if (to === undefined) continue;
    const moved = to === card.issueId ? card : { ...card, id: remapCardId(card, to), issueId: to };
    identityMap.set(evidenceIdentity(card), evidenceIdentity(moved));
    cards.push(moved);
  }
  const docs = result.docs.flatMap((doc) => {
    const issueIds = doc.issueIds.flatMap((id) => {
      const to = idMap.get(id);
      return to === undefined ? [] : [to];
    });
    return issueIds.length > 0 ? [{ ...doc, issueIds }] : [];
  });
  const support = result.support.flatMap((s) => {
    const to = idMap.get(s.issueId);
    return to === undefined ? [] : [{ ...s, issueId: to }];
  });
  const plans = Object.fromEntries(
    Object.entries(result.plans).flatMap(([id, plan]) => {
      const to = idMap.get(id);
      return to === undefined ? [] : [[to, plan] as const];
    }),
  );
  const hashes = new Set(cards.map((card) => card.sha256));
  const originals = Object.fromEntries(Object.entries(result.originals).filter(([digest]) => hashes.has(digest)));

  return {
    request: fresh.length > 0 ? { ...next, issues: fresh } : null,
    carried: { docs, cards, support, plans, originals, elapsedMs: fresh.length > 0 ? null : result.elapsedMs },
    identityMap,
    sameIds: fresh.length === 0 && [...idMap].every(([from, to]) => from === to) && idMap.size === previous.input.issues.length,
  };
}
