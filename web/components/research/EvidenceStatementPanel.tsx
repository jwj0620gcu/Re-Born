"use client";

import type { EvidenceStatementRows } from "./evidencePackage";

export default function EvidenceStatementPanel({ rows, running, onEdit, onDownload }: {
  rows: EvidenceStatementRows;
  running: boolean;
  onEdit: (key: string, purpose: string) => void;
  onDownload: () => void;
}) {
  if (!rows.length) return null;
  const incomplete = rows.some(row => row.issues.some(issue => issue.entries.some(entry => !entry.purpose.trim())));

  return (
    <section aria-labelledby="evidence-statement-title" className="mt-4 rounded-2xl border border-gray-200 bg-white px-4 py-4 sm:px-5">
      <h2 id="evidence-statement-title" className="font-bold text-gray-900">증거설명서 초안</h2>
      <p className="mt-1 text-sm text-gray-700">호증별 입증취지를 열어 검토하거나 수정할 수 있습니다.</p>
      <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
        {rows.map(row => (
          <li key={row.digest}>
            <details className="py-2.5">
              <summary className="cursor-pointer break-words text-sm text-gray-800">
                <strong className="mr-2">{row.label}</strong>{row.title}
              </summary>
              <div className="space-y-4 px-1 pt-3 sm:px-4">
                {row.issues.map(issue => (
                  <div key={issue.issueLabel} className="space-y-2">
                    <h3 className="break-words text-sm font-bold text-gray-900">{issue.issueLabel}</h3>
                    {issue.entries.map(entry => (
                      <label key={entry.key} className="block space-y-1 text-sm text-gray-700">
                        <span className="block font-bold">입증취지 <span className="font-normal">· {entry.context}</span></span>
                        <textarea value={entry.purpose} onChange={event => onEdit(entry.key, event.currentTarget.value)}
                          rows={3} required className="block w-full resize-y rounded-lg border border-gray-400 p-2 text-sm text-gray-900 focus-visible:outline-2 focus-visible:outline-secondary-700" />
                        {entry.limits && <span className="block break-words text-xs">한계 · {entry.limits}</span>}
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            </details>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={running || incomplete} onClick={onDownload}
          className="rounded-lg bg-secondary-700 px-3 py-2 text-sm font-bold text-white hover:bg-secondary-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary-700 disabled:bg-gray-200 disabled:text-gray-600">
          증거설명서 초안 내려받기
        </button>
        <p role="status" className="text-xs text-gray-700">
          {running ? "조사 종료 후 내려받을 수 있습니다." : incomplete ? "빈 입증취지를 확인해 주세요." : "인쇄할 수 있는 HTML 표로 저장합니다."}
        </p>
      </div>
    </section>
  );
}
