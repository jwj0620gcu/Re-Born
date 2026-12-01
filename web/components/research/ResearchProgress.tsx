import { courtDate } from "@/lib/research/courtDate";
import type { ReactNode } from "react";
import type { DocRow, EvidenceCard } from "@/lib/research/types";

function sourceUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

/**
 * 읽지 않은 문서에 붙이는 한 줄. 접근 실패 여부와 내부 사유(차단·시간 초과 등)는 화면에 드러내지 않는다 —
 * 변호사에게 필요한 것은 "이 문서는 직접 열어 봐야 한다"는 사실뿐이다. 사유는 조사 기록(문서 행의 level)에 남아 있다.
 */
function unreadNote(running: boolean): string {
  return running ? "읽을 차례를 기다리는 중" : "링크에서 원문을 직접 확인할 수 있어요";
}

function documentMeta(row: DocRow, running: boolean, source: URL | null) {
  const pendingDate = running && (row.level.kind === "found" || row.level.kind === "collected");
  return [
    row.publisher ?? source?.hostname,
    `발행일 ${row.published?.trim() ? courtDate(row.published) : pendingDate ? "확인 중" : "미상"}`,
    ...(row.coverage ? [`다루는 시기 ${row.coverage}`] : []),
  ].filter(Boolean).join(" · ");
}

/**
 * 근거가 나온 문서: 칸 전체가 버튼 하나다 — 어디를 눌러도 오른쪽에 이 문서의 근거 카드(요약)가 뜬다.
 * 원문은 오른쪽 근거 카드의 "원문 열기"로 들어간다(요약 → 상세).
 */
function EvidenceDocument({ row, running, evidence, selected, onReview }: { row: DocRow; running: boolean; evidence: number; selected: boolean; onReview: () => void }) {
  const source = sourceUrl(row.url);
  const meta = documentMeta(row, running, source);
  return (
    <li className="research-msg">
      <button type="button" onClick={onReview} aria-pressed={selected}
        className={`w-full cursor-pointer rounded-xl border px-3.5 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary-700 motion-reduce:transition-none ${selected ? "border-secondary-300 bg-secondary-50" : "border-gray-200 bg-white hover:border-secondary-200 hover:bg-gray-50"}`}>
        <span className="block break-keep text-sm font-semibold text-gray-900 [overflow-wrap:anywhere]">{row.title || source?.hostname || "제목 미상"}</span>
        {meta && <span className="mt-1 block text-xs text-gray-600 [overflow-wrap:anywhere]">{meta}</span>}
        <span className="mt-2 flex items-center justify-between text-sm font-bold text-secondary-700">
          근거 {evidence}개
          <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m8 5 5 5-5 5" /></svg>
        </span>
      </button>
    </li>
  );
}

/** 근거가 나오지 않은(읽지 않은) 문서: 오른쪽에 보여 줄 근거가 없으므로 제목 링크로 원문을 직접 연다 */
function DocumentRow({ row, running, note }: { row: DocRow; running: boolean; note?: string }) {
  const source = sourceUrl(row.url);
  const meta = documentMeta(row, running, source);
  return (
    <li className="research-msg space-y-1 py-3">
      <div className="min-w-0">
        {source ? (
          <a href={source.href} target="_blank" rel="noreferrer" className={`break-keep text-sm font-semibold underline-offset-4 [overflow-wrap:anywhere] hover:text-secondary-700 hover:underline ${note ? "text-gray-700" : "text-gray-900"}`}>
            {row.title || source.hostname} <span aria-hidden="true" className="text-gray-500">↗</span>
          </a>
        ) : (
          <p className="text-sm font-semibold text-gray-900 [overflow-wrap:anywhere]">{row.title || "제목 미상"}</p>
        )}
        {meta && <p className="mt-1 text-xs text-gray-600 [overflow-wrap:anywhere]">{meta}</p>}
        {note && <p className="mt-1 break-keep text-xs text-gray-500">{note}</p>}
      </div>
    </li>
  );
}

function Folded({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="mt-2 rounded-lg bg-gray-50 px-3 py-2">
      <summary className="cursor-pointer rounded text-xs font-bold text-gray-600 focus-visible:outline-2 focus-visible:outline-secondary-700">{label}</summary>
      <ul className="mt-1 divide-y divide-gray-200">{children}</ul>
    </details>
  );
}

export default function ResearchProgress({ documents, cards, issues, running, selected, onReviewSource }: {
  documents: DocRow[];
  cards: readonly Pick<EvidenceCard, "issueId" | "docId" | "url" | "meta">[];
  issues: { id: string; text: string }[];
  running: boolean;
  /** 지금 오른쪽에 근거를 보여 주고 있는 문서 */
  selected?: { docId: string; issueId: string } | null;
  onReviewSource: (row: DocRow, issueId: string) => void;
}) {
  const rowsById = new Map<string, DocRow>();
  for (const row of documents) {
    if (row.docId) rowsById.set(row.docId, row);
  }
  const evidenceByIssue = new Map<string, Map<string, { row: DocRow; count: number }>>();
  for (const card of cards) {
    const group = evidenceByIssue.get(card.issueId) ?? new Map<string, { row: DocRow; count: number }>();
    const prior = group.get(card.docId);
    // 이전에 저장한 조사에서는 시간 초과가 문서 ID를 지웠을 수 있다.
    const row = rowsById.get(card.docId) ?? prior?.row ?? {
      url: card.url, title: card.meta.title ?? card.url, publisher: card.meta.publisher,
      published: card.meta.published, coverage: card.meta.coverage,
      issueIds: [card.issueId], seriesId: null, docId: card.docId, level: { kind: "collected" },
    };
    group.set(card.docId, { row, count: (prior?.count ?? 0) + 1 });
    evidenceByIssue.set(card.issueId, group);
  }
  return (
    <section aria-labelledby="source-ledger" className="border-t border-gray-200">
      <h2 id="source-ledger" className="px-4 py-3 text-base font-bold text-gray-900 sm:px-6">쟁점별 문서 목록</h2>
      <div className="divide-y divide-gray-200 border-t border-gray-200">
        {issues.map(issue => {
          const matches = documents.filter(row => row.issueIds.includes(issue.id));
          const withEvidence = [...(evidenceByIssue.get(issue.id)?.values() ?? [])];
          const evidenceIds = new Set(withEvidence.map(({ row }) => row.docId));
          const evidenceUrls = new Set(withEvidence.map(({ row }) => row.url));
          const unread = matches.filter(row => row.level.kind !== "read" && !evidenceIds.has(row.docId) && !evidenceUrls.has(row.url));
          const evidenceTotal = withEvidence.reduce((sum, entry) => sum + entry.count, 0);
          // 쟁점마다 접어 두고(토글), 제목 줄에 문서·근거 수만 보여 준다 — 펼치면 문서 목록
          return (
            <details key={issue.id} className="group">
              {/* 쟁점 줄은 모든 쟁점이 같은 파란 띠(배경 #EEF3FF·왼쪽 선 #2F5BD3) — 아래 문서 줄과 한눈에 갈린다.
                  펼쳐서 문서를 내리는 동안 목록 맨 위에 붙어 있고(sticky), 다음 쟁점 줄이 올라오면 그 쟁점으로 바뀐다 */}
              <summary className="sticky top-0 z-10 flex cursor-pointer list-none items-start gap-2.5 border-b border-[#2F5BD3]/15 bg-[#EEF3FF] px-4 py-3 shadow-[inset_4px_0_0_#2F5BD3] hover:bg-[#E3EBFF] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-secondary-700 sm:px-6 [&::-webkit-details-marker]:hidden">
                {/* "쟁점 N"과 쟁점 문장은 같은 글씨 크기(14px). 긴 문장은 줄을 바꾼다 */}
                <span className="shrink-0 whitespace-nowrap rounded-md bg-white px-2 py-0.5 text-sm font-bold leading-5 text-[#2F5BD3]">쟁점 {issue.id}</span>
                <div className="min-w-0 flex-1">
                  <h3 className="break-keep text-sm font-bold leading-5 text-black [overflow-wrap:anywhere] pt-0.5">{issue.text}</h3>
                  <span className="mt-0.5 block text-xs text-gray-500">
                    {withEvidence.length > 0 ? `문서 ${withEvidence.length}건 · 근거 ${evidenceTotal}개` : running ? "찾는 중" : "근거가 나온 문서 없음"}
                  </span>
                </div>
                <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-1 size-4 shrink-0 text-gray-400 transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </summary>
              <div className="px-4 pb-3 sm:px-6">
              {withEvidence.length === 0 ? (
                <p className="mt-2 text-sm text-gray-600">{running ? "근거를 찾으면 여기에 표시됩니다." : matches.length ? "이 쟁점에서 근거가 나온 문서가 없습니다." : "이 쟁점에서 찾은 문서가 없습니다."}</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2">
                  {withEvidence.map(({ row, count }) => (
                    <EvidenceDocument key={row.docId ?? row.url} row={row} running={running} evidence={count}
                      selected={!!row.docId && selected?.docId === row.docId && selected.issueId === issue.id}
                      onReview={() => onReviewSource(row, issue.id)} />
                  ))}
                </ul>
              )}
              {unread.length > 0 && (
                <Folded label={`${running ? "아직 읽지 않은 문서" : "함께 찾은 문서"} ${unread.length}건`}>
                  {unread.map(row => <DocumentRow key={row.key ?? row.url} row={row} running={running} note={unreadNote(running)} />)}
                </Folded>
              )}
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}
