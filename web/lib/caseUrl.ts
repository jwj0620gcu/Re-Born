/**
 * 저장된 조사 결과의 주소: `/cases/<사건ID>?issue=<쟁점 번호>`.
 *
 * 사건 ID는 DB가 만든 UUID다 — 법원 사건번호처럼 사람을 특정하는 값은 주소에 넣지 않는다
 * (주소는 브라우저 기록·서버 로그·메신저 미리보기에 그대로 남는다).
 * 링크를 받은 사람이 열 수 있는지는 DB의 행 단위 규칙(같은 기관 구성원)이 정한다.
 *
 * 화면은 한 컴포넌트 안에서 바뀌므로 주소는 history API로만 고친다(Next 라우터가 같이 따라온다).
 */

const CASE_PATH = /^\/cases\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;
const ISSUE = /^[1-9]\d{0,2}$/;

export const HOME_PATH = "/";

/** 사건 주소. 쟁점을 고르지 않았으면(모든 쟁점) issue를 붙이지 않는다 */
export function casePath(caseId: string, issue?: string | null): string {
  const base = `/cases/${encodeURIComponent(caseId)}`;
  return issue && ISSUE.test(issue) ? `${base}?issue=${issue}` : base;
}

/** 주소에서 사건 ID를 읽는다. 사건 주소가 아니거나 ID 모양이 아니면 null */
export function caseIdFromPath(pathname: string): string | null {
  return CASE_PATH.exec(pathname)?.[1]?.toLowerCase() ?? null;
}

/** 주소의 쟁점 번호 (`?issue=2` → "2"). 없거나 숫자가 아니면 null */
export function issueFromSearch(search: string): string | null {
  const issue = new URLSearchParams(search).get("issue");
  return issue && ISSUE.test(issue) ? issue : null;
}

/** 지금 주소와 다를 때만 바꾼다. push는 뒤로 가기로 돌아올 수 있는 새 기록, 아니면 지금 기록을 바꾼다 */
export function setPath(path: string, mode: "push" | "replace" = "replace"): void {
  if (typeof window === "undefined") return;
  if (window.location.pathname + window.location.search === path) return;
  if (mode === "push") window.history.pushState(null, "", path);
  else window.history.replaceState(null, "", path);
}
