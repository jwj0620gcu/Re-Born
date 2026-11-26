"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { evidenceIdentity } from "@/lib/research/evidenceIdentity";
import { orderForReview } from "@/lib/research/score";
import type { EvidenceCard as Card } from "@/lib/research/types";
import EvidenceCard, { locationText } from "./EvidenceCard";

export default function EvidenceReview({
  cards, issues, source, running, adopted, adoptedCount, onClearSource, onToggle, onExport,
}: {
  cards: Card[];
  issues: { id: string; text: string }[];
  source: { docId: string; title: string; issueId: string } | null;
  running: boolean;
  adopted: ReadonlySet<string>;
  adoptedCount: number;
  onClearSource: () => void;
  onToggle: (id: string) => void;
  onExport: () => void;
}) {
  const adoptedCountId = useId();
  const [issue, setIssue] = useState(source?.issueId ?? "all");
  const [adoptedOnly, setAdoptedOnly] = useState(false);
  /** 기본은 쟁점에 바로 답하는 근거만 — 부분·배경 근거는 "전체"에서 본다 */
  const [scope, setScope] = useState<"direct" | "all">("direct");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<{ id: string; identity: string } | null>(null);

  /** 쟁점을 뺀 나머지 조건(검색·채택·문서)에 맞는 근거 — 쟁점 탭마다 개수를 세는 데도 쓴다 */
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return cards.filter(card => {
      if (adoptedOnly && !adopted.has(card.id)) return false;
      if (source && card.docId !== source.docId) return false;
      if (!term) return true;
      const fields = [card.meta.title, card.meta.publisher, locationText(card), ...card.original.map(p => p.text), ...card.translation];
      return fields.some(field => field?.toLowerCase().includes(term));
    });
  }, [cards, source, query, adoptedOnly, adopted]);
  const matched = useMemo(() => issue === "all" ? filtered : filtered.filter(card => card.issueId === issue), [filtered, issue]);
  const direct = useMemo(() => matched.filter(card => card.assessment.issue_fit === "direct"), [matched]);
  // 직접 근거가 하나도 없으면 빈 화면 대신 전체를 보여 준다. 채택한 근거만 볼 때는 범위를 좁히지 않는다.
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
    setAdoptedOnly(false);
    setQuery("");
    onClearSource();
  }

  /** 검색·필터 상자 안의 조건 (쟁점은 탭으로 고르므로 빼고 센다) */
  const panelFiltered = adoptedOnly || Boolean(query.trim());
  const hasFilters = issue !== "all" || panelFiltered || Boolean(source);

  return (
    <section aria-labelledby="evidence-review-title" className="min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-3">
        <h2 id="evidence-review-title" className="text-lg font-bold tracking-tight text-gray-900 sm:text-xl">COI 검토</h2>
        <div className="flex flex-wrap items-center gap-2">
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
          {cards.length > 0 && (
            <button type="button" disabled={adoptedCount === 0} onClick={onExport} aria-label="채택 근거 내보내기" aria-describedby={adoptedCountId}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-secondary-700 px-3 py-2 text-sm font-bold text-white hover:bg-secondary-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary-700 disabled:bg-gray-100 disabled:text-gray-600">
              채택 근거 내보내기
              <span id={adoptedCountId} className="rounded bg-white/20 px-1.5 text-xs tabular-nums"><span className="sr-only">채택 </span>{adoptedCount}<span className="sr-only">개</span></span>
            </button>
          )}
        </div>
      </header>

      {issues.length > 0 && (cards.length > 0 || hasFilters) && (
        <div role="group" aria-label="쟁점별 보기" className="mb-3 grid auto-cols-[minmax(7.5rem,1fr)] grid-flow-col gap-2 overflow-x-auto">
          {issueTabs.map(tab => {
            const on = issue === tab.id || (issues.length === 1 && issue === "all");
            return (
              <button key={tab.id} type="button" aria-pressed={on} onClick={() => setIssue(tab.id)} title={tab.text}
                className={`flex min-w-0 flex-col items-start rounded-xl border px-3.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary-700 ${on ? "border-secondary-700 bg-secondary-700 text-white" : "border-gray-200 bg-white text-gray-800 hover:border-secondary-200 hover:bg-secondary-50"}`}>
                <span className="flex items-baseline gap-2 text-sm font-bold">
                  {tab.label}
                  <span className={`rounded px-1.5 text-xs tabular-nums ${on ? "bg-white/20" : "bg-gray-100 text-gray-700"}`}>{tab.count}<span className="sr-only">개</span></span>
                </span>
                <span className={`mt-0.5 w-full truncate text-xs ${on ? "text-white/85" : "text-gray-600"}`}>{tab.text}</span>
              </button>
            );
          })}
        </div>
      )}

      {(cards.length > 0 || hasFilters) && (
        <div className="mb-3 flex flex-wrap items-start gap-2">
          <div role="group" aria-label="보여 줄 근거 범위" className="inline-flex rounded-lg border border-gray-200 bg-white p-1 text-sm">
            {([["direct", "직접 근거", direct.length], ["all", "전체", matched.length]] as const).map(([value, label, count]) => {
              const on = (value === "direct") === directOnly;
              return (
                <button key={value} type="button" aria-pressed={on} disabled={value === "direct" && direct.length === 0} onClick={() => setScope(value)}
                  title={value === "direct" ? "쟁점에 바로 답하는 문단만" : "부분·배경 근거까지"}
                  className={`rounded-md px-3 py-1 font-bold focus-visible:outline-2 focus-visible:outline-secondary-700 disabled:text-gray-400 ${on ? "bg-secondary-700 text-white" : "text-gray-700 hover:bg-secondary-50"}`}>
                  {label} <span className="font-semibold tabular-nums opacity-80">{count}</span>
                </button>
              );
            })}
          </div>
          <details className="min-w-0 max-w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-700">
            <summary className="cursor-pointer rounded font-semibold focus-visible:outline-2 focus-visible:outline-secondary-700">
              검색·필터{panelFiltered &&<span className="ml-2 text-xs font-semibold text-secondary-700">적용 중</span>}
            </summary>
            <div className="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3 pb-1.5">
              <label className="flex min-w-0 flex-col gap-1.5">
                근거 검색
                <input type="search" placeholder="원문·번역·출처" value={query} onChange={event => setQuery(event.target.value)}
                  className="min-w-0 rounded-lg border border-gray-300 px-2.5 py-2 focus-visible:outline-2 focus-visible:outline-secondary-700" />
              </label>
              <label className="flex cursor-pointer items-center gap-2 py-2">
                <input type="checkbox" checked={adoptedOnly} onChange={event => setAdoptedOnly(event.target.checked)}
                  className="size-4 accent-secondary-700" />
                채택한 근거만
              </label>
            </div>
          </details>
          {source && (
            <button onClick={onClearSource} type="button" title={source.title}
              className="rounded-lg border border-secondary-100 bg-secondary-50 px-3 py-1.5 text-sm font-bold text-secondary-800 hover:bg-secondary-100 focus-visible:outline-2 focus-visible:outline-secondary-700">
              문서 필터 해제 <span aria-hidden="true" className="ml-1">×</span>
            </button>
          )}
        </div>
      )}

      {selected ? (
        <EvidenceCard card={selected} issueText={issueDetail?.text} adopted={adopted.has(selected.id)} running={running}
          onToggle={() => onToggle(selected.id)} />
      ) : (
        <div className="rounded-2xl border border-gray-200 bg-white p-6 break-keep">
          <p className="font-bold text-gray-900">{cards.length ? "선택한 조건에 맞는 근거가 없어요." : running ? "근거를 찾으면 여기에 나타나요." : "검토할 근거가 없어요."}</p>
          {hasFilters && <button type="button" onClick={resetFilters} className="mt-3 font-bold text-secondary-700 underline">모든 근거 보기</button>}
        </div>
      )}
    </section>
  );
}
