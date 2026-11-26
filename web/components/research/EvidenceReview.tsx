"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { evidenceIdentity } from "@/lib/research/evidenceIdentity";
import { orderForReview } from "@/lib/research/score";
import type { EvidenceCard as Card } from "@/lib/research/types";
import EvidenceCard, { locationText } from "./EvidenceCard";
import IssueTabs from "./IssueTabs";

/** 범위 버튼 아래 한 줄 설명 — 무엇을 모았고 어떤 순서로 보여 주는지 */
const SCOPE_HELP = {
  direct: "핵심 근거: AI가 쟁점에 바로 답한다고 판단한 문단만 모았어요. 쟁점마다 가장 잘 맞는 근거를 먼저, 나머지는 타당성 높은 순으로 보여 줘요.",
  all: "전체: 핵심 근거에 쟁점과 일부만 맞거나 배경이 되는 문단까지 더했어요. 핵심 근거 먼저, 그다음 타당성 높은 순이에요.",
  adopted: "채택: 제출 서류에 넣을 근거예요. 카드의 '채택됨'을 누르면 바로 빠져요.",
} as const;

export default function EvidenceReview({
  cards, issues, source, running, adopted, adoptedCount, onClearSource, onToggle, onAdoptMany, onExport,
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
}) {
  const adoptedCountId = useId();
  const [issue, setIssue] = useState(source?.issueId ?? "all");
  /**
   * 보여 줄 범위. 기본은 쟁점에 바로 답하는 근거(핵심)만 — 부분·배경 근거는 "전체"에서,
   * 채택한 근거는 "채택"에서 모아 보고 바로 해제한다.
   */
  const [scope, setScope] = useState<"direct" | "all" | "adopted">("direct");
  const adoptedOnly = scope === "adopted";
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<{ id: string; identity: string } | null>(null);

  /** 쟁점·채택을 뺀 나머지 조건(검색·문서)에 맞는 근거 */
  const searched = useMemo(() => {
    const term = query.trim().toLowerCase();
    return cards.filter(card => {
      if (source && card.docId !== source.docId) return false;
      if (!term) return true;
      const fields = [card.meta.title, card.meta.publisher, locationText(card), ...card.original.map(p => p.text), ...card.translation];
      return fields.some(field => field?.toLowerCase().includes(term));
    });
  }, [cards, source, query]);
  /** 쟁점을 뺀 나머지 조건(검색·채택·문서)에 맞는 근거 — 쟁점 탭마다 개수를 세는 데도 쓴다 */
  const filtered = useMemo(() => adoptedOnly ? searched.filter(card => adopted.has(card.id)) : searched, [searched, adoptedOnly, adopted]);
  /** 범위 버튼에 적을 수 — 지금 쟁점 탭 안에서 (채택 여부와 상관없이) 센다 */
  const searchedHere = issue === "all" ? searched : searched.filter(card => card.issueId === issue);
  const scopeCounts = {
    direct: searchedHere.filter(card => card.assessment.issue_fit === "direct").length,
    all: searchedHere.length,
  };
  const adoptedHere = searchedHere.filter(card => adopted.has(card.id)).length;
  /** 내보낼 근거의 쟁점별 수 — 같은 문단(게재본 중복)은 한 번만 센다 */
  const adoptedByIssue = useMemo(() => {
    const seen = new Set<string>();
    const counts = new Map<string, number>();
    for (const card of cards) {
      if (!adopted.has(card.id)) continue;
      const key = evidenceIdentity(card);
      if (seen.has(key)) continue;
      seen.add(key);
      counts.set(card.issueId, (counts.get(card.issueId) ?? 0) + 1);
    }
    return [...counts].sort(([a], [b]) => Number(a) - Number(b));
  }, [cards, adopted]);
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
    onClearSource();
  }

  const hasFilters = issue !== "all" || adoptedOnly || Boolean(query.trim()) || Boolean(source);

  /** 지금 탭에서 보고 있는 쟁점 (모든 쟁점이면 없음) */
  const tabIssue = issues.length === 1 ? issues[0] : issues.find(item => item.id === issue);
  const showToolbar = cards.length > 0 || hasFilters;

  return (
    <section aria-labelledby="evidence-review-title" className="min-w-0">
      {/* ① 제목 + 주요 행동(내보내기) */}
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-3">
        <h2 id="evidence-review-title" className="text-lg font-bold tracking-tight text-gray-900 sm:text-xl">COI 검토</h2>
        {cards.length > 0 && (
          // 무엇이 나가는지 누르기 전에 보이게: 버튼에 건수, 아래에 쟁점별 건수 (QA #13)
          <div className="flex flex-col items-end gap-1">
            <button type="button" disabled={adoptedCount === 0} onClick={onExport} aria-describedby={adoptedCountId}
              title={adoptedCount === 0 ? "근거 카드에서 '근거 채택'을 누르면 내보낼 수 있어요" : undefined}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-secondary-700 px-3 py-2 text-sm font-bold text-white hover:bg-secondary-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary-700 disabled:bg-gray-100 disabled:text-gray-500">
              {adoptedCount === 0 ? "채택한 근거 없음" : `채택 ${adoptedCount}건 내보내기`}
            </button>
            <p id={adoptedCountId} className="text-xs text-gray-500">
              {adoptedCount === 0 ? "근거를 채택하면 내보낼 수 있어요" : adoptedByIssue.map(([id, n]) => `쟁점 ${id} · ${n}건`).join("  ")}
            </p>
          </div>
        )}
      </header>

      {/* ② 쟁점 탭 — 쟁점이 2개 이상일 때만. 하나면 탭 대신 아래 쟁점 문장만 보여 준다 */}
      {issues.length > 1 && showToolbar && (
        <IssueTabs tabs={issueTabs} selected={issue} onSelect={setIssue} />
      )}
      {tabIssue && showToolbar && (
        <p className="mb-4 flex items-start gap-2 break-keep text-sm leading-relaxed text-gray-700">
          <span className="shrink-0 rounded-md bg-secondary-50 px-2 py-0.5 text-xs font-bold leading-5 text-secondary-800">쟁점 {tabIssue.id}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{tabIssue.text}</span>
        </p>
      )}

      {/* ③ 보기 도구: 왼쪽은 무엇을 볼지(범위·검색·채택만), 오른쪽은 카드 넘기기 */}
      {showToolbar && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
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
                className="h-10 w-48 min-w-0 rounded-lg border border-gray-200 bg-white pl-8 pr-2.5 text-sm focus-visible:outline-2 focus-visible:outline-secondary-700" />
            </label>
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
        </div>
      )}
      {/* 지금 범위가 무엇이고 어떤 순서인지 한 줄로 (QA: '직접/핵심 근거' 뜻, 정렬 기준이 안 보임) */}
      {showToolbar && (
        <p className="mb-3 flex items-start gap-1.5 break-keep text-xs leading-relaxed text-gray-500">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-0.5 size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" />
          </svg>
          <span>{SCOPE_HELP[shownScope]}</span>
        </p>
      )}

      {selected ? (
        <EvidenceCard card={selected} issueText={issueDetail?.text} showIssue={!tabIssue} adopted={adopted.has(selected.id)} running={running}
          onToggle={() => onToggle(selected.id)} />
      ) : (
        <div className="rounded-2xl border border-gray-200 bg-white p-6 break-keep">
          <p className="font-bold text-gray-900">{adoptedOnly && !query.trim() && !source ? "아직 채택한 근거가 없어요. '핵심 근거'나 '전체'에서 근거를 보고 '근거 채택'을 눌러 주세요."
            : cards.length ? "선택한 조건에 맞는 근거가 없어요." : running ? "근거를 찾으면 여기에 나타나요." : "검토할 근거가 없어요."}</p>
          {hasFilters && <button type="button" onClick={resetFilters} className="mt-3 font-bold text-secondary-700 underline">모든 근거 보기</button>}
        </div>
      )}
    </section>
  );
}
