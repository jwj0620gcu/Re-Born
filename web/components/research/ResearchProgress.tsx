import type { DocRow } from "@/lib/research/types";

function sourceUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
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
          return (
            <section key={issue.id} aria-labelledby={`document-issue-${issue.id}`} className="px-4 py-3 sm:px-6">
              <h3 id={`document-issue-${issue.id}`} className="flex items-start gap-2.5 text-base font-bold leading-snug text-black">
                <span className="shrink-0 whitespace-nowrap rounded-md bg-secondary-50 px-2 py-0.5 text-xs leading-5 text-secondary-800">쟁점 {issue.id}</span>
                <span className="min-w-0 break-keep [overflow-wrap:anywhere]">{issue.text}</span>
              </h3>
              {matches.length === 0 ? (
                <p className="mt-2 text-sm text-gray-600">{running ? "자료를 찾으면 여기에 표시됩니다." : "이 쟁점에서 찾은 문서가 없습니다."}</p>
              ) : (
                <ul className="mt-2 divide-y divide-gray-100">
                  {matches.map(row => {
                    const source = sourceUrl(row.url);
                    const meta = [row.publisher ?? source?.hostname, row.published].filter(Boolean).join(" · ");
                    const evidence = (row.docId ? evidenceByDocument.get(row.docId)?.get(issue.id) : undefined) ?? 0;
                    return (
                      <li key={row.key ?? row.url} className="research-msg space-y-1 py-3">
                        <div className="min-w-0">
                          {source ? (
                            <a href={source.href} target="_blank" rel="noreferrer" className="break-keep text-sm font-semibold text-gray-900 underline-offset-4 [overflow-wrap:anywhere] hover:text-secondary-700 hover:underline">
                              {row.title || source.hostname} <span aria-hidden="true" className="text-gray-500">↗</span>
                            </a>
                          ) : (
                            <p className="text-sm font-semibold text-gray-900 [overflow-wrap:anywhere]">{row.title || "제목 미상"}</p>
                          )}
                          {meta && <p className="mt-1 text-xs text-gray-600 [overflow-wrap:anywhere]">{meta}</p>}
                        </div>
                        {evidence > 0 && (
                          <button type="button" onClick={() => onReviewSource(row, issue.id)}
                            className="rounded-md py-1 text-sm font-bold text-secondary-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-secondary-700">
                            근거 {evidence}개 보기
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
