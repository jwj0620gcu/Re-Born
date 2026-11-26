"use client";

import { useEffect, useMemo, useState, type RefObject } from "react";
import { evidenceIdentity } from "@/lib/research/evidenceIdentity";
import { orderForReview } from "@/lib/research/score";
import type { EvidenceCard as Card } from "@/lib/research/types";
import EvidenceCard, { locationText } from "./EvidenceCard";
import IssueTabs from "./IssueTabs";

/** 발행연도·출처를 알 수 없는 근거를 고르는 값 */
const UNKNOWN = "__unknown__";
const optionLabel = (value: string, unknown: string) => (value === UNKNOWN ? unknown : value);

/** 발행일 표기에서 연도(4자리)만 꺼낸다. 없으면 null — 추정해 채우지 않는다 */
function publishedYear(card: Card): string | null {
  return card.meta.published?.match(/(?:19|20)\d{2}/)?.[0] ?? null;
}

export default function EvidenceReview({
  cards, issues, source, running, adopted, adoptedCount, onClearSource, onToggle, onAdoptMany, onExport, layout, bodyRef,
}: {
  cards: Card[];
  issues: { id: string; text: string }[];
  source: { docId: string; title: string; issueId: string } | null;
  running: boolean;
  adopted: ReadonlySet<string>;
  adoptedCount: number;
  onClearSource: () => void;
  onToggle: (id: string) => void;
  /** 여러 근거를 한 번에 채택(on) 또는 해제 — 쟁점 단위 전체 선택 */
  onAdoptMany?: (ids: string[], on: boolean) => void;
  onExport: () => void;
  /** 바깥 격자에 윗부분(head: 제목·탭·보기 도구)과 아랫부분(body: 근거 카드)을 따로 놓을 때 쓰는 class */
  layout?: { section?: string; head?: string; body?: string };
  /** 아랫부분(근거 카드) — 문서 목록에서 "근거 보기"를 누르면 여기로 초점을 옮긴다 */
  bodyRef?: RefObject<HTMLDivElement | null>;
}) {
  const [issue, setIssue] = useState(source?.issueId ?? "all");
  /**
   * 보여 줄 범위. 기본은 쟁점에 바로 답하는 근거(핵심)만 — 부분·배경 근거는 "전체"에서,
   * 채택한 근거는 "채택"에서 모아 보고 바로 해제한다.
   */
  const [scope, setScope] = useState<"direct" | "all" | "adopted">("direct");
  const adoptedOnly = scope === "adopted";
  const [query, setQuery] = useState("");
  /** 고르는 필터 (QA #30, 시험용): 발행연도·출처. null이면 전체, UNKNOWN이면 "미상"만 */
  const [yearFilter, setYearFilter] = useState<string | null>(null);
  const [publisherFilter, setPublisherFilter] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ id: string; identity: string } | null>(null);

  /** 고를 수 있는 발행연도·출처 — 지금 근거에 있는 값만, 미상은 맨 뒤 */
  const filterOptions = useMemo(() => {
    const years = new Set<string>();
    const publishers = new Set<string>();
    let unknownYear = false;
    let unknownPublisher = false;
    for (const card of cards) {
      const year = publishedYear(card);
      if (year) years.add(year); else unknownYear = true;
      const publisher = card.meta.publisher?.trim();
      if (publisher) publishers.add(publisher); else unknownPublisher = true;
    }
    return {
      years: [...[...years].sort().reverse(), ...(unknownYear ? [UNKNOWN] : [])],
      publishers: [...[...publishers].sort((a, b) => a.localeCompare(b)), ...(unknownPublisher ? [UNKNOWN] : [])],
    };
  }, [cards]);

  /** 쟁점·채택을 뺀 나머지 조건(검색·발행연도·출처·문서)에 맞는 근거 */
  const searched = useMemo(() => {
    const term = query.trim().toLowerCase();
    return cards.filter(card => {
      if (source && card.docId !== source.docId) return false;
      if (yearFilter !== null && (publishedYear(card) ?? UNKNOWN) !== yearFilter) return false;
      if (publisherFilter !== null && (card.meta.publisher?.trim() || UNKNOWN) !== publisherFilter) return false;
      if (!term) return true;
      const fields = [card.meta.title, card.meta.publisher, locationText(card), ...card.original.map(p => p.text), ...card.translation];
      return fields.some(field => field?.toLowerCase().includes(term));
    });
  }, [cards, source, query, yearFilter, publisherFilter]);
  /** 쟁점을 뺀 나머지 조건(검색·채택·문서)에 맞는 근거 — 쟁점 탭마다 개수를 세는 데도 쓴다 */
  const filtered = useMemo(() => adoptedOnly ? searched.filter(card => adopted.has(card.id)) : searched, [searched, adoptedOnly, adopted]);
  /** 범위 버튼에 적을 수 — 지금 쟁점 탭 안에서 (채택 여부와 상관없이) 센다 */
  const searchedHere = issue === "all" ? searched : searched.filter(card => card.issueId === issue);
  const scopeCounts = {
    direct: searchedHere.filter(card => card.assessment.issue_fit === "direct").length,
    all: searchedHere.length,
  };
  const adoptedHere = searchedHere.filter(card => adopted.has(card.id)).length;
  const matched = useMemo(() => issue === "all" ? filtered : filtered.filter(card => card.issueId === issue), [filtered, issue]);
  const direct = useMemo(() => matched.filter(card => card.assessment.issue_fit === "direct"), [matched]);
  // 핵심(직접) 근거가 하나도 없으면 빈 화면 대신 전체를 보여 준다. 채택한 근거만 볼 때는 범위를 좁히지 않는다.
  const directOnly = scope === "direct" && direct.length > 0 && !adoptedOnly;
  /** 탭에 적을 개수 — 그 탭을 눌렀을 때 실제로 보게 될 근거 수와 같게 센다 */
  function shownCount(list: Card[]) {
    const directCount = list.filter(card => card.assessment.issue_fit === "direct").length;
    return scope === "direct" && directCount > 0 && !adoptedOnly ? directCount : list.length;
  }
  // 쟁점이 하나뿐이면 "모든 쟁점"은 그 쟁점과 같으므로 빼고, 쟁점 탭 하나만 둔다
  const issueTabs = [
    ...(issues.length > 1 ? [{ id: "all", label: "모든 쟁점", text: `쟁점 ${issues.length}개 한 번에 보기`, count: shownCount(filtered) }] : []),
    ...issues.map(item => ({ id: item.id, label: `쟁점 ${item.id}`, text: item.text, count: shownCount(filtered.filter(card => card.issueId === item.id)) })),
  ];
  const visible = useMemo(() => orderForReview(directOnly ? direct : matched), [directOnly, direct, matched]);
  const allVisibleAdopted = visible.length > 0 && visible.every(card => adopted.has(card.id));
  /** 실제로 켜진 범위 버튼 — 핵심 근거가 없으면 "전체"로 보여 준다 */
  const shownScope = scope === "direct" && !directOnly ? "all" : scope;

  const exactIndex = visible.findIndex(card => card.id === selection?.id);
  const equivalentIndex = exactIndex < 0 && selection ? visible.findIndex(card => evidenceIdentity(card) === selection.identity) : -1;
  const index = Math.max(0, exactIndex, equivalentIndex);
  const selected = visible[index];
  // 새 카드가 들어오거나 최종 목록에서 게재본이 정리돼도 읽던 문단을 유지한다.
  useEffect(() => {
    if (selected && selected.id !== selection?.id) {
      setSelection({ id: selected.id, identity: evidenceIdentity(selected) });
    }
  }, [selected, selection?.id]);
  const issueDetail = issues.find(item => item.id === (selected?.issueId ?? issue));

  function changeCard(next: number) {
    const card = visible[next];
    if (!card) return;
    setSelection({ id: card.id, identity: evidenceIdentity(card) });
  }
  function resetFilters() {
    setIssue("all");
    setScope("direct");
    setQuery("");
    setYearFilter(null);
    setPublisherFilter(null);
    onClearSource();
  }

  /** 적용 중인 고르는 필터 — 칩으로 보여 주고 ✕로 하나씩 푼다 */
  const chips = [
    ...(yearFilter !== null ? [{ key: "year", label: `발행연도 ${optionLabel(yearFilter, "미상")}`, clear: () => setYearFilter(null) }] : []),
    ...(publisherFilter !== null ? [{ key: "publisher", label: `출처 ${optionLabel(publisherFilter, "미상")}`, clear: () => setPublisherFilter(null) }] : []),
  ];
  const hasFilters = issue !== "all" || adoptedOnly || Boolean(query.trim()) || Boolean(source) || chips.length > 0;

  /** 지금 탭에서 보고 있는 쟁점 (모든 쟁점이면 없음) */
  const tabIssue = issues.length === 1 ? issues[0] : issues.find(item => item.id === issue);
  const showToolbar = cards.length > 0 || hasFilters;

  return (
    <section aria-labelledby="evidence-review-title" className={`min-w-0 ${layout?.section ?? ""}`}>
      {/* 윗부분(제목·쟁점 탭·보기 도구)과 아랫부분(근거 카드)을 나눠 둔다 — 조사 화면이 둘을 다른 줄에 놓을 수 있게(layout) */}
      <div className={`min-w-0 ${layout?.head ?? ""}`}>
      {/* ① 제목 + 주요 행동(내보내기) */}
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-3">
        <h2 id="evidence-review-title" className="text-lg font-bold tracking-tight text-gray-900 sm:text-xl">COI 검토</h2>
        {cards.length > 0 && (
          // 무엇이 나가는지 누르기 전에 보이게: 버튼에 건수 (QA #13)
          <button type="button" disabled={adoptedCount === 0} onClick={onExport}
            title={adoptedCount === 0 ? "근거 카드에서 '근거 채택'을 누르면 내보낼 수 있어요" : undefined}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-secondary-700 px-3 py-2 text-sm font-bold text-white hover:bg-secondary-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary-700 disabled:bg-gray-100 disabled:text-gray-500">
            {adoptedCount === 0 ? "채택한 근거 없음" : `채택 ${adoptedCount}건 내보내기`}
          </button>
        )}
      </header>

      {/* ② 쟁점 탭 — 쟁점이 하나여도 보여 준다(그때는 "모든 쟁점" 없이 그 쟁점 탭 하나). 쟁점 문장은 카드 맨 위에 */}
      {issues.length > 0 && showToolbar && (
        <IssueTabs tabs={issueTabs} selected={issues.length === 1 && issue === "all" ? issues[0].id : issue} onSelect={setIssue} />
      )}

      {/* ③ 보기 도구: 범위·검색·발행연도·출처, 그 옆에 카드 넘기기 */}
      {showToolbar && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div role="group" aria-label="보여 줄 근거 범위" className="inline-flex rounded-lg border border-gray-200 bg-white p-1 text-sm">
              {([
                ["direct", "핵심 근거", scopeCounts.direct, "쟁점에 바로 답하는 문단만"],
                ["all", "전체", scopeCounts.all, "부분·배경 근거까지"],
                ["adopted", "채택", adoptedHere, "채택한 근거만 모아 보고 바로 해제"],
              ] as const).map(([value, label, count, hint]) => {
                const on = value === shownScope;
                return (
                  <button key={value} type="button" aria-pressed={on} disabled={value === "direct" && scopeCounts.direct === 0} onClick={() => setScope(value)}
                    title={hint}
                    className={`rounded-md px-3 py-1 font-bold focus-visible:outline-2 focus-visible:outline-secondary-700 disabled:text-gray-400 ${on ? "bg-secondary-700 text-white" : "text-gray-700 hover:bg-secondary-50"}`}>
                    {label} <span className="font-semibold tabular-nums opacity-80">{count}</span>
                  </button>
                );
              })}
            </div>
            <label className="relative min-w-0">
              <span className="sr-only">근거 검색</span>
              <svg aria-hidden="true" viewBox="0 0 24 24" className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-gray-400" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
              </svg>
              <input type="search" placeholder="원문·번역·출처 검색" value={query} onChange={event => setQuery(event.target.value)}
                className="h-10 w-40 min-w-0 rounded-lg border border-gray-200 bg-white pl-8 pr-2.5 text-sm focus-visible:outline-2 focus-visible:outline-secondary-700" />
            </label>
            {/* 고르는 필터 (QA #30, 시험용) — 글자를 치지 않고 발행연도·출처로 좁힌다 */}
            {([
              { label: "발행연도", value: yearFilter, set: setYearFilter, options: filterOptions.years, unknown: "발행연도 미상" },
              { label: "출처", value: publisherFilter, set: setPublisherFilter, options: filterOptions.publishers, unknown: "출처 미상" },
            ]).map(f => f.options.length > 1 && (
              <label key={f.label} className="relative">
                <span className="sr-only">{f.label}로 좁히기</span>
                <select value={f.value ?? ""} onChange={event => f.set(event.target.value || null)}
                  className={`h-10 max-w-40 cursor-pointer appearance-none truncate rounded-lg border bg-white pl-3 pr-8 text-sm font-bold focus-visible:outline-2 focus-visible:outline-secondary-700 ${f.value !== null ? "border-secondary-700 text-secondary-800" : "border-gray-200 text-gray-700"}`}>
                  <option value="">{f.label} 전체</option>
                  {f.options.map(option => <option key={option} value={option}>{optionLabel(option, f.unknown)}</option>)}
                </select>
                <svg aria-hidden="true" viewBox="0 0 24 24" className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-gray-500" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </label>
            ))}
            {/* 카드 넘기기 — 필터 바로 옆 */}
            {selected && (
              <div role="group" aria-label="근거 카드 이동" className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white p-1 text-sm text-gray-700">
                <button type="button" disabled={index === 0} onClick={() => changeCard(index - 1)}
                  className="grid size-8 place-items-center rounded-md text-base font-bold hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-secondary-700 disabled:text-gray-400 disabled:hover:bg-transparent"
                  aria-label="이전 근거" title="이전 근거">←</button>
                <span role="status" className="min-w-12 text-center font-semibold tabular-nums" aria-label={`근거 ${visible.length}개 중 ${index + 1}번째`}>
                  {index + 1} / {visible.length}
                </span>
                <button type="button" disabled={index + 1 >= visible.length} onClick={() => changeCard(index + 1)}
                  className="grid size-8 place-items-center rounded-md text-base font-bold hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-secondary-700 disabled:text-gray-400 disabled:hover:bg-transparent"
                  aria-label="다음 근거" title="다음 근거">→</button>
              </div>
            )}
            {/* 쟁점 단위 전체 선택 (QA #2) — 한 쟁점을 보고 있을 때만, 지금 범위에 보이는 근거 전체 */}
            {onAdoptMany && tabIssue && !adoptedOnly && visible.length > 0 && (
              <button type="button" onClick={() => onAdoptMany(visible.map(card => card.id), !allVisibleAdopted)}
                title={allVisibleAdopted ? `쟁점 ${tabIssue.id}에서 보이는 근거 ${visible.length}건의 채택을 모두 해제해요` : `쟁점 ${tabIssue.id}에서 보이는 근거 ${visible.length}건을 모두 채택해요`}
                className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm font-bold text-gray-700 hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-secondary-700">
                {allVisibleAdopted ? `${visible.length}건 모두 해제` : `${visible.length}건 모두 채택`}
              </button>
            )}
            {source && (
              <button onClick={onClearSource} type="button" title={source.title}
                className="h-10 rounded-lg border border-secondary-100 bg-secondary-50 px-3 text-sm font-bold text-secondary-800 hover:bg-secondary-100 focus-visible:outline-2 focus-visible:outline-secondary-700">
                문서 필터 해제 <span aria-hidden="true" className="ml-1">×</span>
              </button>
            )}
          </div>
        </div>
      )}
      {/* 적용 중인 필터 칩 — ✕로 하나씩, "모두 해제"로 한 번에 */}
      {chips.length > 0 && (
        <div className="-mt-1 mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-xs font-bold text-gray-500">적용 중</span>
          {chips.map(chip => (
            <button key={chip.key} type="button" onClick={chip.clear} aria-label={`${chip.label} 필터 해제`}
              className="inline-flex items-center gap-1.5 rounded-full border border-secondary-200 bg-secondary-50 py-1 pl-3 pr-2 font-bold text-secondary-800 hover:bg-secondary-100 focus-visible:outline-2 focus-visible:outline-secondary-700">
              {chip.label}<span aria-hidden="true" className="text-secondary-700">✕</span>
            </button>
          ))}
          <button type="button" onClick={() => { setYearFilter(null); setPublisherFilter(null); }}
            className="rounded-md px-1.5 py-1 text-xs font-bold text-gray-600 underline-offset-4 hover:text-gray-900 hover:underline focus-visible:outline-2 focus-visible:outline-secondary-700">
            모두 해제
          </button>
        </div>
      )}
      </div>

      <div ref={bodyRef} tabIndex={bodyRef ? -1 : undefined} className={`min-w-0 scroll-mt-5 rounded-2xl ${layout?.body ?? ""}`}>
      {selected ? (
        <EvidenceCard card={selected} issueText={issueDetail?.text} adopted={adopted.has(selected.id)} running={running}
          onToggle={() => onToggle(selected.id)} />
      ) : (
        <div className="rounded-2xl border border-gray-200 bg-white p-6 break-keep">
          <p className="font-bold text-gray-900">{adoptedOnly && !query.trim() && !source ? "아직 채택한 근거가 없어요. '핵심 근거'나 '전체'에서 근거를 보고 '근거 채택'을 눌러 주세요."
            : cards.length ? "선택한 조건에 맞는 근거가 없어요." : running ? "근거를 찾으면 여기에 나타나요." : "검토할 근거가 없어요."}</p>
          {hasFilters && <button type="button" onClick={resetFilters} className="mt-3 font-bold text-secondary-700 underline">모든 근거 보기</button>}
        </div>
      )}
      </div>
    </section>
  );
}
