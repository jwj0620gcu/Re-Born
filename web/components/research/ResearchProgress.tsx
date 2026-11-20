"use client";

import { useState } from "react";
import type { DocLevel, DocRow } from "@/lib/research/types";
import type { ResearchState } from "./useResearch";

const PHASES = [
  { id: "plan", title: "질의 작성", detail: "쟁점에 맞는 기관과 연도판을 고릅니다." },
  { id: "discover", title: "문서 찾기", detail: "관련 보고서와 질의응답을 찾습니다." },
  { id: "collect", title: "원문 읽기", detail: "원문을 확보하고 근거 문단을 고릅니다." },
] as const;

const SITE_STAGE: Record<string, string> = {
  access: "접근", collect: "수집", extract: "추출", rank: "의미검색", select: "문단 선별", discover: "발견", plan: "계획",
};

const FILTERS: { id: "all" | DocLevel["kind"]; label: string; detail: string }[] = [
  { id: "all", label: "전체 후보", detail: "이 조사에 기록된 문서가 없습니다." },
  { id: "read", label: "원문 열람", detail: "현재 조건에서 읽은 문서가 없습니다." },
  { id: "collected", label: "수집됨", detail: "현재 조건에서 수집 후 열람을 기다리는 문서가 없습니다." },
  { id: "failed", label: "처리 미완료", detail: "현재 조건에서 처리가 중단된 문서가 없습니다." },
  { id: "found", label: "검색만", detail: "현재 조건에서 검색에만 나온 문서가 없습니다." },
];

const labelFor = (level: DocLevel) => {
  switch (level.kind) {
    case "found": return { label: "검색 결과만", tone: "bg-gray-100 text-gray-700" };
    case "failed": return { label: `${SITE_STAGE[level.stage]} 미완료`, tone: "bg-primary-lightest text-primary-deep" };
    case "collected": return { label: "수집됨 · 미열람", tone: "bg-secondary-50 text-secondary-700" };
    case "read": return { label: level.pct >= 100 ? "원문 전체 열람" : `원문 ${level.pct}% 열람`, tone: "bg-emerald-50 text-emerald-800" };
  }
};

function safeLink(value: string): URL | null {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function failureSummary(reason: string): string {
  if (reason.includes("robots_http_301") || reason.includes("robots_http_302")) {
    return "출처가 자동 수집 규칙 확인을 다른 주소로 보냈습니다.";
  }
  if (reason.includes("robots_http_403")) return "출처에서 자동 수집 규칙을 확인할 수 없었습니다.";
  if (reason.includes("http_403")) return "출처에서 자동 요청을 거절했습니다.";
  if (reason.includes("http_404") || reason.includes("http_410")) return "출처에서 이 주소의 문서를 찾을 수 없습니다.";
  if (reason.includes("llm_timeout")) return "제한 시간 안에 문단 분석을 마치지 못했습니다.";
  return reason;
}

function DocumentRow({ row, cards, onReview }: { row: DocRow; cards: number; onReview: () => void }) {
  const status = labelFor(row.level);
  const link = safeLink(row.url);
  const reason = row.level.kind === "failed" ? row.level.reason : null;
  const message = reason === null ? null : failureSummary(reason);
  return (
    <li className="grid min-w-0 gap-3 px-4 py-4 sm:grid-cols-[1fr_auto] sm:px-5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${status.tone}`}>{status.label}</span>
          <span className="text-xs text-gray-600">{row.publisher ?? link?.hostname ?? "출처 미상"}{row.published ? ` · ${row.published}` : ""}</span>
        </div>
        <p className="mt-1.5 break-keep [overflow-wrap:anywhere] text-sm font-bold leading-relaxed text-gray-900">{row.title || row.url}</p>
        {reason && (
          <div className="mt-1 break-keep text-sm leading-relaxed text-primary-deep">
            <p>{message}</p>
            {message !== reason && (
              <details className="mt-1 text-xs text-gray-600">
                <summary className="cursor-pointer font-bold">응답 코드</summary>
                <p className="mt-1 break-all font-mono">{reason}</p>
              </details>
            )}
          </div>
        )}
        <p className="mt-1 text-xs text-gray-600">{row.issueIds.map(id => `쟁점 ${id}`).join(" · ")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 self-center text-sm">
        {cards > 0 && (
          <button type="button" onClick={onReview} className="font-bold text-secondary-700 hover:underline">근거 {cards}개 보기</button>
        )}
        {link && <a href={link.href} target="_blank" rel="noreferrer" className="font-bold text-gray-700 underline-offset-2 hover:text-secondary-700 hover:underline">출처 열기 <span aria-hidden="true">↗</span></a>}
      </div>
    </li>
  );
}

export default function ResearchProgress({ state, issues, onReviewSource }: {
  state: ResearchState;
  issues: { id: string; text: string }[];
  onReviewSource: (row: DocRow) => void;
}) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const [issue, setIssue] = useState("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(12);
  const term = query.trim().toLowerCase();
  const scope = state.docs.filter(row =>
    (issue === "all" || row.issueIds.includes(issue)) &&
    (!term || [row.title, row.publisher, row.url].some(field => field?.toLowerCase().includes(term))),
  );
  const counts = scope.reduce((counts, row) => {
    counts[row.level.kind] += 1;
    return counts;
  }, { found: 0, failed: 0, collected: 0, read: 0 });
  const documents = filter === "all" ? scope : scope.filter(row => row.level.kind === filter);
  const cardCounts = new Map<string, number>();
  state.cards.forEach(card => cardCounts.set(card.docId, (cardCounts.get(card.docId) ?? 0) + 1));
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,285px)_minmax(0,1fr)]">
      <aside className="min-w-0 space-y-4" aria-label="검색 진행 기록">
        <section className="rounded-2xl border border-gray-200 bg-white p-5">
          <h2 className="mb-4 text-base font-bold text-gray-900">조사 진행</h2>
          <ol className="space-y-4">
            {PHASES.map((phase, index) => {
              const stage = state.stages[phase.id];
              const current = stage.status === "run" && state.status === "running";
              const label = stage.status === "done" ? "완료" : current ? "진행 중" : stage.status === "run" ? "미완료" : "대기";
              return (
                <li key={phase.id} aria-current={current ? "step" : undefined} className="grid grid-cols-[28px_1fr] gap-3">
                  <span className={`flex size-7 items-center justify-center rounded-full text-xs font-bold tabular-nums ${current ? "bg-brand-blue text-white shadow-[0_0_0_4px_rgb(37_99_235/0.14)]" : stage.status === "done" ? "bg-secondary-50 text-secondary-700" : "bg-gray-100 text-gray-600"}`}>{stage.status === "done" ? "✓" : index + 1}</span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-gray-900">{phase.title} <span className="ml-1 text-xs font-medium text-gray-600">{label}</span></p>
                    <p className="mt-1 break-keep text-xs leading-relaxed text-gray-600">{stage.detail ?? phase.detail}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
        {issues.map(item => {
          const plan = state.plans[item.id];
          if (!plan) return null;
          return (
            <details key={item.id} className="rounded-xl border border-gray-200 bg-white p-3.5 text-sm">
              <summary className="cursor-pointer font-bold text-gray-800">쟁점 {item.id} 검색 계획</summary>
              <p className="mt-2 break-keep leading-relaxed text-gray-700">{item.text}</p>
              {[{ label: "대상 기관·연도판", list: plan.editions }, { label: "검색어", list: plan.queries }].map(group => (
                group.list.length > 0 && <div key={group.label} className="mt-3">
                  <p className="text-xs font-bold text-gray-800">{group.label}</p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs leading-relaxed text-gray-600">
                    {[...new Set(group.list)].map(value => <li key={value} className="[overflow-wrap:anywhere]">{value}</li>)}
                  </ul>
                </div>
              ))}
            </details>
          );
        })}
        {state.logs.length > 0 && (
          <details className="rounded-xl border border-gray-200 bg-white p-3.5 text-sm">
            <summary className="cursor-pointer font-bold text-gray-800">실행 기록</summary>
            <ul className="mt-2 max-h-60 space-y-2 overflow-y-auto text-xs leading-relaxed text-gray-600">
              {state.logs.map((log, i) => <li key={i} className="border-b border-gray-100 pb-2 [overflow-wrap:anywhere]">{log}</li>)}
            </ul>
          </details>
        )}
      </aside>

      <section aria-labelledby="source-ledger" className="min-w-0 overflow-hidden rounded-2xl border border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 p-4 sm:p-5">
          <h2 id="source-ledger" className="text-lg font-bold tracking-tight text-gray-900">문서 목록</h2>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <input type="search" aria-label="문서 검색" placeholder="제목·발행기관 검색" value={query}
              onChange={event => { setQuery(event.target.value); setLimit(12); }}
              className="min-w-0 rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-sm placeholder:text-gray-600" />
            <label className="flex items-center gap-2 text-sm text-gray-700">
              조사 쟁점
              <select value={issue} onChange={event => { setIssue(event.target.value); setLimit(12); }} className="rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-sm">
                <option value="all">모든 쟁점</option>
                {issues.map(item => <option key={item.id} value={item.id}>쟁점 {item.id}</option>)}
              </select>
            </label>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-px border-b border-gray-200 bg-gray-200 min-[540px]:grid-cols-5" role="group" aria-label="문서 확인 수준">
          {FILTERS.map(item => (
            <button key={item.id} type="button" aria-pressed={filter === item.id}
              onClick={() => { setFilter(item.id); setLimit(12); }}
              className={`min-h-16 px-3 py-2.5 text-left focus-visible:z-[1] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-secondary-700 ${filter === item.id ? "bg-secondary-50 text-secondary-800" : "bg-white text-gray-700 hover:bg-gray-50"}`}>
              <span className="block text-xs font-bold">{item.label}</span>
              <span className="mt-0.5 block text-xl font-bold tracking-tight tabular-nums">{item.id === "all" ? scope.length : counts[item.id]}</span>
            </button>
          ))}
        </div>
        {documents.length ? (
          <>
            <ul className="divide-y divide-gray-200">
              {documents.slice(0, limit).map(row => <DocumentRow key={row.key ?? row.url} row={row} cards={row.docId ? cardCounts.get(row.docId) ?? 0 : 0} onReview={() => onReviewSource(row)} />)}
            </ul>
            {limit < documents.length && <button type="button" onClick={() => setLimit(value => value + 12)} className="w-full border-t border-gray-200 py-3 text-sm font-bold text-secondary-700 hover:bg-secondary-50">문서 더 보기 · {documents.length - limit}건</button>}
          </>
        ) : (
          <p className="p-7 break-keep text-sm leading-relaxed text-gray-600">
            {state.status === "running" && state.docs.length === 0 ? "문서를 찾으면 이 목록에 표시됩니다." : term ? "검색어와 현재 조건에 맞는 문서가 없습니다." : FILTERS.find(item => item.id === filter)?.detail}
          </p>
        )}
      </section>
    </div>
  );
}
