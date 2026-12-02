"use client";

import { PRIMARY_SM_BTN } from "@/components/ui/outlineButton";
import type { EvidenceStatementRows } from "@/lib/submission/evidencePackage";
import SubmissionStep from "./SubmissionStep";

export default function EvidenceStatementPanel({ rows, running, onEdit, onDownload }: {
  rows: EvidenceStatementRows;
  running: boolean;
  onEdit: (key: string, purpose: string) => void;
  onDownload: () => void;
}) {
  if (!rows.length) return null;
  const incomplete = rows.some(row => row.issues.some(issue => issue.entries.some(entry => !entry.purpose.trim())));

  return (
    <SubmissionStep n={3} id="evidence-statement-title" title="증거설명서 초안"
      tone={running ? "wait" : incomplete ? "todo" : "ready"} status={running ? "조사 끝나면 가능" : incomplete ? "입증취지 확인 필요" : "내려받기 가능"}
      description="호증별 입증취지를 열어 검토하거나 고칠 수 있습니다.">
      <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
        {rows.map(row => (
          <li key={row.digest}>
            <details className="px-3 py-2.5">
              <summary className="cursor-pointer break-words text-sm text-gray-800">
                <strong className="mr-2 text-brand-blue">{row.label}</strong>{row.title}
              </summary>
              <div className="space-y-4 px-1 pt-3 sm:px-4">
                {row.issues.map(issue => (
                  <div key={issue.issueLabel} className="space-y-2">
                    <h3 className="break-words text-sm font-bold text-gray-900">{issue.issueLabel}</h3>
                    {issue.entries.map(entry => (
                      <label key={entry.key} className="block space-y-1 text-sm text-gray-700">
                        <span className="block font-bold">입증취지 <span className="font-normal">· {entry.context}</span></span>
                        <textarea value={entry.purpose} onChange={event => onEdit(entry.key, event.currentTarget.value)}
                          rows={3} required className="block w-full resize-y rounded-lg border border-gray-300 p-2 text-sm text-gray-900 focus-visible:outline-2 focus-visible:outline-brand-blue" />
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
          className={PRIMARY_SM_BTN}>
          증거설명서 초안 내려받기
        </button>
        <p className="text-xs text-gray-500">
          {running ? "조사가 끝나면 내려받을 수 있습니다." : incomplete ? "빈 입증취지를 채워 주세요." : "인쇄할 수 있는 HTML 표로 저장합니다."}
        </p>
      </div>
    </SubmissionStep>
  );
}
