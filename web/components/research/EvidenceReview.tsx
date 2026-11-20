"use client";

import { useEffect, useMemo, useState } from "react";
import { evidenceIdentity } from "@/lib/research/evidenceIdentity";
import { orderForReview } from "@/lib/research/score";
import { QUIET_BTN } from "@/components/ui/outlineButton";
import type { EvidenceCard as Card, IssueSupport } from "@/lib/research/types";
import EvidenceCard, { FIT_LABEL, JUDGMENT_LABEL, locationText, type Judgment } from "./EvidenceCard";

const FILTERS = [
  { id: "all", label: "모든 근거" },
  { id: "direct", label: "직접 근거" },
  { id: "limits", label: "불리·제한" },
  { id: "unreviewed", label: "미판정" },
  { id: "adopted", label: "채택한 근거" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];
type Sort = "review" | "pct" | "found";

export default function EvidenceReview({
  cards, issues, support, source, active, running, adopted, judgments, onClearSource, onToggle, onJudge,
}: {
  cards: Card[];
  issues: { id: string; text: string }[];
  support: IssueSupport[];
  source: { docId: string; title: string } | null;
  active: boolean;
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
  const [selection, setSelection] = useState<{ id: string; identity: string } | null>(null);
  const [page, setPage] = useState(0);
  const pageSize = 12;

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

  const exactIndex = visible.findIndex(card => card.id === selection?.id);
  const equivalentIndex = exactIndex < 0 && selection ? visible.findIndex(card => evidenceIdentity(card) === selection.identity) : -1;
  const index = Math.max(0, exactIndex, equivalentIndex);
  const selected = visible[index];
  // 새 카드가 들어오거나 최종 목록에서 게재본이 정리돼도 읽던 문단을 유지한다.
  useEffect(() => {
    if (active && selected && selected.id !== selection?.id) {
      setSelection({ id: selected.id, identity: evidenceIdentity(selected) });
    }
  }, [active, selected, selection?.id]);
  const issueDetail = issues.find(item => item.id === (selected?.issueId ?? issue));
  const summary = support.find(item => item.issueId === issue);
  const pageCount = Math.ceil(visible.length / pageSize);
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const pageCards = visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  function changeCard(next: number) {
    const card = visible[next];
    if (!card) return;
    setSelection({ id: card.id, identity: evidenceIdentity(card) });
    setPage(Math.floor(next / pageSize));
  }
  function resetFilters() {
    setIssue("all");
    setFilter("all");
    setQuery("");
    setPage(0);
    onClearSource();
  }

  return (
    <section aria-labelledby="evidence-review-title" className="min-w-0">
      <div className="rounded-2xl border border-gray-200 bg-white">
        <h2 id="evidence-review-title" className="sr-only">근거 카드</h2>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
          <div role="group" aria-label="근거 종류" className="flex flex-wrap gap-1.5">
            {FILTERS.map(item => (
              <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => { setFilter(item.id); setPage(0); }}
                className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue ${filter === item.id ? "border-brand-blue bg-brand-blue text-white" : "border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-900"}`}>
                {item.label} <span className="ml-1 tabular-nums opacity-80">{counts[item.id]}</span>
              </button>
            ))}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:ml-auto">
            <select aria-label="쟁점" value={issue} onChange={event => { setIssue(event.target.value); setPage(0); }} className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-700 focus-visible:outline-2 focus-visible:outline-brand-blue">
              <option value="all">모든 쟁점</option>
              {issues.map(item => <option key={item.id} value={item.id}>쟁점 {item.id}</option>)}
            </select>
            <select aria-label="정렬" value={sort} onChange={event => { setSort(event.target.value as Sort); setPage(0); }} className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-700 focus-visible:outline-2 focus-visible:outline-brand-blue">
              <option value="review">직접·제한 근거 먼저</option>
              <option value="pct">타당성 높은 순</option>
              <option value="found">최근에 찾은 순</option>
            </select>
            <input type="search" aria-label="근거 검색" placeholder="원문·번역·출처 검색" value={query}
              onChange={event => { setQuery(event.target.value); setPage(0); }}
              className="min-w-0 basis-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-900 placeholder:text-gray-500 focus-visible:outline-2 focus-visible:outline-brand-blue sm:w-48 sm:basis-auto" />
          </div>
        </div>
        {(source || summary) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 px-4 py-3 text-xs text-gray-700 sm:px-5">
            {source && <p className="break-keep"><strong>출처</strong> {source.title} <button onClick={onClearSource} type="button" className="ml-2 font-bold text-secondary-700 underline">출처 필터 해제</button></p>}
            {summary && <p>쟁점 뒷받침 <strong>{summary.supportPct}%</strong> · 지지 발행처 {summary.publishers}곳(부분·배경 포함) · 불리·제한 {summary.counterCards}개</p>}
          </div>
        )}
      </div>

      {selected ? (
        <div className="mt-4 grid min-w-0 gap-4 xl:grid-cols-[minmax(0,260px)_minmax(0,1fr)]">
          <aside className="hidden min-w-0 rounded-2xl border border-gray-200 bg-white xl:sticky xl:top-3 xl:block xl:self-start" aria-label="근거 카드 선택">
            <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
              <p className="text-sm font-bold text-gray-900">근거 목록</p>
              <span className="text-xs font-bold tabular-nums text-gray-500">{index + 1} / {visible.length}</span>
            </div>
            <div>
              <ul className="max-h-[min(60vh,660px)] overflow-y-auto divide-y divide-gray-100">
                {pageCards.map(card => {
                  const current = card.id === selected.id;
                  const label = judgments[card.id];
                  return (
                    <li key={card.id}>
                      <button type="button" aria-current={current ? "true" : undefined} onClick={() => setSelection({ id: card.id, identity: evidenceIdentity(card) })}
                        className={`w-full cursor-pointer border-l-4 px-3 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-brand-blue ${current ? "border-brand-blue bg-secondary-50" : "border-transparent hover:bg-gray-50"}`}>
                        <span className="flex items-center justify-between gap-1 text-xs font-bold text-secondary-600">
                          <span>쟁점 {card.issueId} · {card.assessment.stance === "limits" ? "불리·제한" : FIT_LABEL[card.assessment.issue_fit]}</span>
                          {adopted.has(card.id) && <span className="text-emerald-800">채택</span>}
                        </span>
                        <span className="mt-1 line-clamp-2 break-keep [overflow-wrap:anywhere] text-sm font-bold leading-snug text-gray-900">{source ? card.relevance : card.meta.title ?? card.meta.publisher ?? "문서 제목 미상"}</span>
                        <span className="mt-1 block truncate text-xs text-gray-600">{locationText(card)}{label ? ` · ${JUDGMENT_LABEL[label]}` : ""}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {pageCount > 1 && (
                <div className="flex items-center justify-between border-t border-gray-200 px-3 py-2 text-xs text-gray-600">
                  <button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} className="px-1 py-1 font-bold text-secondary-700 disabled:text-gray-500">이전 목록</button>
                  <span>{currentPage + 1} / {pageCount}</span>
                  <button type="button" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)} className="px-1 py-1 font-bold text-secondary-700 disabled:text-gray-500">다음 목록</button>
                </div>
              )}
            </div>
          </aside>
          <div className="min-w-0 space-y-3">
            <div className="rounded-xl border border-gray-200 bg-white px-4 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <p className="min-w-0 flex-1 break-keep text-sm leading-relaxed text-gray-700"><strong className="mr-2 text-brand-blue">쟁점 {selected.issueId}</strong>{issueDetail?.text}</p>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="mr-1 text-xs font-bold tabular-nums text-gray-500 xl:hidden">{index + 1} / {visible.length}</span>
                  <button type="button" aria-label="이전 근거" disabled={index === 0} onClick={() => changeCard(index - 1)} className={QUIET_BTN}><span aria-hidden="true">←</span> 이전</button>
                  <button type="button" aria-label="다음 근거" disabled={index + 1 >= visible.length} onClick={() => changeCard(index + 1)} className={QUIET_BTN}>다음 <span aria-hidden="true">→</span></button>
                </div>
              </div>
              <select aria-label="근거 카드 선택" value={selected.id} onChange={event => changeCard(visible.findIndex(card => card.id === event.target.value))}
                className="mt-2 w-full max-w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-700 focus-visible:outline-2 focus-visible:outline-brand-blue xl:hidden">
                {visible.map(card => <option key={card.id} value={card.id}>쟁점 {card.issueId} · {card.meta.title ?? card.meta.publisher ?? "출처 미상"} · {locationText(card)}</option>)}
              </select>
            </div>
            <EvidenceCard card={selected} adopted={adopted.has(selected.id)} judgment={judgments[selected.id] ?? null}
              onToggle={() => onToggle(selected.id)} onJudge={value => onJudge(selected.id, value)} />
          </div>
        </div>
      ) : (
        <div className="mt-4 rounded-2xl border border-gray-200 bg-white p-7 break-keep">
          <p className="font-bold text-gray-900">{cards.length ? "선택한 조건에 맞는 근거가 없습니다." : running ? "첫 근거를 찾고 있습니다." : "검토할 근거가 없습니다."}</p>
          <p className="mt-2 text-sm leading-relaxed text-gray-600">{cards.length ? "필터를 바꾸면 다른 근거를 볼 수 있습니다." : running ? "원문에서 문단을 고르면 이곳에서 바로 확인할 수 있습니다." : "조사 현황에서 문서별 확인 수준과 처리 실패 이유를 확인할 수 있습니다."}</p>
          {cards.length > 0 && <button type="button" onClick={resetFilters} className="mt-3 font-bold text-secondary-700 underline">모든 근거 보기</button>}
        </div>
      )}
    </section>
  );
}
