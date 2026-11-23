import type { ReactNode } from "react";
import type { DocRow } from "@/lib/research/types";

function sourceUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

/** 읽지 못한 까닭 — 변호사가 직접 열어 볼지 정할 수 있게 한 줄로 밝힌다 */
function unreadReason(row: DocRow, running: boolean): string {
  const { level } = row;
  if (level.kind === "failed") return level.stage === "access" ? `사이트가 열람을 막음 (${level.reason})` : `읽지 못함 (${level.reason})`;
  if (running) return "읽을 차례를 기다리는 중";
  // 실패가 아니라 한 번에 읽는 문서 수 상한 밖이라 고르지 않은 문서다
  return "이번 조사에서는 읽지 않음";
}

function DocumentRow({ row, note, evidence, onReview }: { row: DocRow; note?: string; evidence?: number; onReview?: () => void }) {
  const source = sourceUrl(row.url);
  const meta = [row.publisher ?? source?.hostname, row.published].filter(Boolean).join(" · ");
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
      {evidence !== undefined && evidence > 0 && (
        <button type="button" onClick={onReview}
          className="rounded-md py-1 text-sm font-bold text-secondary-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-secondary-700">
          근거 {evidence}개 보기
        </button>
      )}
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

export default function ResearchProgress({ documents, evidenceByDocument, issues, running, onReviewSource }: {
  documents: DocRow[];
  evidenceByDocument: ReadonlyMap<string, ReadonlyMap<string, number>>;
  issues: { id: string; text: string }[];
  running: boolean;
  onReviewSource: (row: DocRow, issueId: string) => void;
}) {
  return (
    <section aria-labelledby="source-ledger" className="border-t border-gray-200">
      <h2 id="source-ledger" className="px-4 py-3 text-base font-bold text-gray-900 sm:px-6">쟁점별 문서 목록</h2>
      <div className="divide-y divide-gray-200 border-t border-gray-200">
        {issues.map(issue => {
          const matches = documents.filter(row => row.issueIds.includes(issue.id));
          const count = (row: DocRow) => (row.docId ? evidenceByDocument.get(row.docId)?.get(issue.id) : undefined) ?? 0;
          // 근거가 나온 문서만 앞에 두고, 근거가 없거나 읽지 못한 문서는 까닭과 함께 접어 둔다
          const withEvidence = matches.filter(row => count(row) > 0);
          const readOnly = matches.filter(row => row.level.kind === "read" && count(row) === 0);
          const unread = matches.filter(row => row.level.kind !== "read" && count(row) === 0);
          return (
            <section key={issue.id} aria-labelledby={`document-issue-${issue.id}`} className="px-4 py-3 sm:px-6">
              <h3 id={`document-issue-${issue.id}`} className="flex items-start gap-2.5 text-base font-bold leading-snug text-black">
                <span className="shrink-0 whitespace-nowrap rounded-md bg-secondary-50 px-2 py-0.5 text-xs leading-5 text-secondary-800">쟁점 {issue.id}</span>
                <span className="min-w-0 break-keep [overflow-wrap:anywhere]">{issue.text}</span>
              </h3>
              {withEvidence.length === 0 ? (
                <p className="mt-2 text-sm text-gray-600">{running ? "근거를 찾으면 여기에 표시됩니다." : matches.length ? "이 쟁점에서 근거가 나온 문서가 없습니다." : "이 쟁점에서 찾은 문서가 없습니다."}</p>
              ) : (
                <ul className="mt-2 divide-y divide-gray-100">
                  {withEvidence.map(row => (
                    <DocumentRow key={row.key ?? row.url} row={row} evidence={count(row)} onReview={() => onReviewSource(row, issue.id)} />
                  ))}
                </ul>
              )}
              {readOnly.length > 0 && (
                <Folded label={`읽었지만 근거가 없던 문서 ${readOnly.length}건`}>
                  {readOnly.map(row => <DocumentRow key={row.key ?? row.url} row={row} note="읽었지만 이 쟁점에 맞는 문단이 없음" />)}
                </Folded>
              )}
              {unread.length > 0 && (
                <Folded label={`${running ? "아직 읽지 않은 문서" : "읽지 않았거나 열지 못한 문서"} ${unread.length}건`}>
                  {unread.map(row => <DocumentRow key={row.key ?? row.url} row={row} note={unreadReason(row, running)} />)}
                </Folded>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
