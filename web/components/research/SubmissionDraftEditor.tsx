"use client";

import { PLEADING_FIELDS, type PleadingDraft, type SubmissionCitationReview } from "@/lib/submission/submissionDraft";
import type { Exhibit, ExhibitNumbering } from "@/lib/submission/evidencePackage";
import SubmissionStep from "./SubmissionStep";

const inputClass = "mt-1 block w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-sm font-normal text-gray-900 focus-visible:outline-2 focus-visible:outline-brand-blue";

export function ExhibitNumberingEditor({ exhibits, numbering, error, onChange }: {
  exhibits: readonly Exhibit[];
  numbering: ExhibitNumbering;
  error: string | null;
  onChange: (numbering: ExhibitNumbering) => void;
}) {
  if (!exhibits.length) return null;
  return (
    <SubmissionStep n={1} id="exhibit-numbering-title" title="호증 번호 정하기" tone={error ? "todo" : "ready"}
      status={error ? "확인 필요" : `${exhibits[0].label}부터`}
      description="정한 번호는 갑호증 ZIP, 증거설명서, 준비서면에 함께 들어갑니다.">
      <label className="block text-sm font-bold text-gray-800">자동 번호 시작
        <input value={numbering.start} onChange={event => onChange({ ...numbering, start: event.currentTarget.value })}
          inputMode="numeric" maxLength={9} className={`${inputClass} max-w-40`} />
      </label>
      {error && <p role="alert" className="mt-2 text-sm font-bold text-primary-deep">{error}</p>}
      <details className="mt-3 rounded-xl border border-gray-200 px-3 py-2.5" open={Boolean(error) || undefined}>
        <summary className="cursor-pointer text-sm font-bold text-gray-700">근거별로 번호 직접 지정 <span className="ml-1 text-xs font-medium text-gray-500">가지번호는 7-2처럼</span></summary>
        <div className="mt-2 space-y-2">
          {exhibits.map(exhibit => (
            <label className="block break-words text-sm font-bold text-gray-800" key={exhibit.digest}>
              <span className="mr-2 text-brand-blue">{exhibit.label}</span>{exhibit.title}
              <input value={numbering.overrides[exhibit.digest] ?? ""} onChange={event => onChange({
                ...numbering, overrides: { ...numbering.overrides, [exhibit.digest]: event.currentTarget.value },
              })} placeholder="자동 부여" maxLength={19} className={`${inputClass} max-w-40`} />
            </label>
          ))}
        </div>
      </details>
    </SubmissionStep>
  );
}

export default function SubmissionDraftEditor({ draft, citations, onChange }: {
  draft: PleadingDraft;
  citations?: SubmissionCitationReview;
  onChange: (draft: PleadingDraft) => void;
}) {
  return (
    <details className="mt-3 space-y-3 rounded-xl border border-gray-200 px-3 py-2.5">
      <summary className="cursor-pointer text-sm font-bold text-gray-700">사건 정보·주장 미리 입력 <span className="ml-1 text-xs font-medium text-gray-500">선택</span></summary>
      <p className="text-xs text-gray-500">입력 내용은 현재 화면에만 보관됩니다. 빈 칸은 내려받은 Word에서 채울 수 있습니다.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {(["caseNumber", "plaintiff", "plaintiffAddress", "defendant", "defendantAddress", "representative", "representativeAddress", "court", "date"] as const).map(key => (
          <label key={key} className="text-sm font-bold text-gray-800">
            {PLEADING_FIELDS[key]}
            <input value={draft.fields?.[key] ?? ""} onChange={event => onChange({
              ...draft, fields: { ...draft.fields, [key]: event.currentTarget.value },
            })} className={inputClass} />
          </label>
        ))}
      </div>
      {(["background", "response"] as const).map(key => (
        <label key={key} className="block text-sm font-bold text-gray-800">
          {PLEADING_FIELDS[key]}
          <textarea value={draft.fields?.[key] ?? ""} onChange={event => onChange({
            ...draft, fields: { ...draft.fields, [key]: event.currentTarget.value },
          })} rows={3} className={inputClass} />
        </label>
      ))}
      {(draft.issues ?? []).map(issue => {
        const evidence = citations?.get(issue.id);
        return (
          <div key={issue.id}>
            <label className="block text-sm font-bold text-gray-800">
              쟁점 {issue.id} 주장 · {issue.label}
              <textarea value={draft.claims?.[issue.id] ?? ""} onChange={event => onChange({
                ...draft, claims: { ...draft.claims, [issue.id]: event.currentTarget.value },
              })} rows={3} className={inputClass} />
            </label>
            {evidence?.length ? (
              <details className="mt-1.5 rounded-lg bg-gray-50 px-2.5 py-2 text-xs text-gray-700">
                <summary className="cursor-pointer font-bold">인용 근거 확인</summary>
                <ul className="mt-2 space-y-1">
                  {evidence.map(item => (
                    <li key={item.id}>
                      <p>{item.label} · {item.location}</p>
                      {item.corrected.length > 0 && <p>원문 대조 보완 · {item.corrected.join(" · ")}</p>}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        );
      })}
      <label className="block text-sm font-bold text-gray-800">
        {PLEADING_FIELDS.conclusion}
        <textarea value={draft.fields?.conclusion ?? ""} onChange={event => onChange({
          ...draft, fields: { ...draft.fields, conclusion: event.currentTarget.value },
        })} rows={3} className={inputClass} />
      </label>
    </details>
  );
}
