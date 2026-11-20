"use client";

import { useMemo, useState } from "react";
import { orderForReview } from "@/lib/research/score";
import type { EvidenceCard as Card, IssueSupport } from "@/lib/research/types";
import EvidenceCard, { locationText, type Judgment } from "./EvidenceCard";

const FILTERS = [
  { id: "all", label: "모든 근거" },
  { id: "direct", label: "직접 근거" },
  { id: "limits", label: "불리·제한" },
  { id: "unreviewed", label: "미판정" },
  { id: "adopted", label: "채택한 근거" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];
type Sort = "review" | "pct" | "found";

const SELECT = "rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-700 focus-visible:outline-2 focus-visible:outline-brand-blue";
/** 한 번에 그리는 카드 수 — 원문·번역이 길어서 나눠 보여 준다 */
const STEP = 10;

/** 근거 문단 목록(예전 디자인): 필터 줄 아래로 카드를 차례로 쌓는다. 조사 중에는 맨 위에 "찾는 중" 자리를 둔다. */
export default function EvidenceReview({
  cards, issues, support, source, running, adopted, judgments, onClearSource, onToggle, onJudge,
}: {
  cards: Card[];
  issues: { id: string; text: string }[];
  support: IssueSupport[];
  source: { docId: string; title: string } | null;
  running: boolean;
  adopted: ReadonlySet<string>;
  judgments: Readonly<Partial<Record<string, Judgment>>>;
  onClearSource: () => void;
  onToggle: (id: string) => void;
  onJudge: (id: string, judgment: Judgment | null) => void;
}) {
  const [issue, setIssue] = useState("all");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("review");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STEP);

  /** 찾은 순서 번호(1부터) — 정렬을 바꿔도 같은 카드는 같은 번호 */
  const order = useMemo(() => new Map(cards.map((card, i) => [card.id, i + 1])), [cards]);

  const scoped = useMemo(() => {
    const term = query.trim().toLowerCase();
    return cards.filter(card => {
      if (source && card.docId !== source.docId) return false;
      if (issue !== "all" && card.issueId !== issue) return false;
      if (!term) return true;
      const fields = [card.meta.title, card.meta.publisher, locationText(card), ...card.original.map(p => p.text), ...card.translation];
      return fields.some(field => field?.toLowerCase().includes(term));
    });
  }, [cards, source, issue, query]);
  const counts = useMemo(() => scoped.reduce((result, card) => {
    result.all += 1;
    if (card.assessment.issue_fit === "direct") result.direct += 1;
    if (card.assessment.stance === "limits") result.limits += 1;
    if (!judgments[card.id]) result.unreviewed += 1;
    if (adopted.has(card.id)) result.adopted += 1;
    return result;
  }, { all: 0, direct: 0, limits: 0, unreviewed: 0, adopted: 0 }), [scoped, adopted, judgments]);

  const visible = useMemo(() => {
    const list = scoped.filter(card => {
      switch (filter) {
        case "direct": return card.assessment.issue_fit === "direct";
        case "limits": return card.assessment.stance === "limits";
        case "unreviewed": return !judgments[card.id];
        case "adopted": return adopted.has(card.id);
        default: return true;
      }
    });
    if (sort === "review") return orderForReview(list);
    return sort === "pct" ? list.sort((a, b) => b.pct - a.pct) : list.reverse();
  }, [filter, scoped, adopted, judgments, sort]);
  const summary = support.find(item => item.issueId === issue);

  function change(update: () => void) {
    update();
    setLimit(STEP);
  }
  function resetFilters() {
    change(() => {
      setIssue("all");
      setFilter("all");
      setQuery("");
      onClearSource();
    });
  }

  return (
    <section aria-labelledby="evidence-review-title" className="flex min-w-0 flex-col gap-3">
      <div className="rounded-2xl border border-gray-200 bg-white">
        <h2 id="evidence-review-title" className="sr-only">근거 카드</h2>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
          <div role="group" aria-label="근거 종류" className="flex flex-wrap gap-1.5">
            {FILTERS.map(item => (
              <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => change(() => setFilter(item.id))}
                className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue ${filter === item.id ? "border-brand-blue bg-brand-blue text-white" : "border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-900"}`}>
                {item.label} <span className="ml-1 tabular-nums opacity-80">{counts[item.id]}</span>
              </button>
            ))}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:ml-auto">
            <select aria-label="쟁점" value={issue} onChange={event => change(() => setIssue(event.target.value))} className={SELECT}>
              <option value="all">모든 쟁점</option>
              {issues.map(item => <option key={item.id} value={item.id}>쟁점 {item.id}</option>)}
            </select>
            <select aria-label="정렬" value={sort} onChange={event => change(() => setSort(event.target.value as Sort))} className={SELECT}>
              <option value="review">직접·제한 근거 먼저</option>
              <option value="pct">일치도 높은 순</option>
              <option value="found">최근에 찾은 순</option>
            </select>
            <input type="search" aria-label="근거 검색" placeholder="원문·번역·출처 검색" value={query}
              onChange={event => change(() => setQuery(event.target.value))}
              className="min-w-0 basis-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-900 placeholder:text-gray-500 focus-visible:outline-2 focus-visible:outline-brand-blue sm:w-48 sm:basis-auto" />
          </div>
        </div>
        {(source || summary) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 px-4 py-3 text-xs text-gray-700 sm:px-5">
            {source && <p className="break-keep"><strong>출처</strong> {source.title} <button onClick={onClearSource} type="button" className="ml-2 cursor-pointer font-bold text-secondary-600 underline">출처 필터 해제</button></p>}
            {summary && <p>쟁점 뒷받침 <strong>{summary.supportPct}%</strong> · 지지 발행처 {summary.publishers}곳(부분·배경 포함) · 불리·제한 {summary.counterCards}개</p>}
          </div>
        )}
      </div>

      {/* 다음 카드를 찾는 중 */}
      {running && (
        <div className="research-skeleton flex h-[132px] items-center justify-center rounded-2xl text-[0.85rem] font-medium text-gray-400">
          {cards.length ? "다음 근거 문단을 찾는 중…" : "첫 근거 문단을 찾는 중…"}
        </div>
      )}

      {visible.slice(0, limit).map(card => (
        <EvidenceCard key={card.id} card={card} index={order.get(card.id) ?? 0} adopted={adopted.has(card.id)} judgment={judgments[card.id] ?? null}
          onToggle={() => onToggle(card.id)} onJudge={value => onJudge(card.id, value)} />
      ))}

      {visible.length > limit && (
        <button type="button" onClick={() => setLimit(value => value + STEP)}
          className="cursor-pointer rounded-2xl border border-gray-200 bg-white py-3 text-sm font-bold text-brand-blue transition-colors hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-brand-blue">
          근거 더 보기 · {visible.length - limit}개 남음
        </button>
      )}

      {!running && visible.length === 0 && (
        <div className="rounded-2xl border border-gray-200 bg-white p-7 break-keep">
          <p className="font-bold text-gray-900">{cards.length ? "선택한 조건에 맞는 근거가 없어요." : "검토할 근거가 없어요."}</p>
          <p className="mt-2 text-sm leading-relaxed text-gray-600">{cards.length ? "필터를 바꾸면 다른 근거를 볼 수 있어요." : "아래 \"문서별 처리 현황 자세히 보기\"에서 문서별 확인 수준과 처리하지 못한 이유를 볼 수 있어요."}</p>
          {cards.length > 0 && <button type="button" onClick={resetFilters} className="mt-3 cursor-pointer font-bold text-secondary-600 underline">모든 근거 보기</button>}
        </div>
      )}
    </section>
  );
}
