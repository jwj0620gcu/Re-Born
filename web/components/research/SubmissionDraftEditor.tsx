"use client";

import { PLEADING_FIELDS, type PleadingDraft, type SubmissionCitationReview } from "./submissionDraft";
import type { Exhibit, ExhibitNumbering } from "./evidencePackage";

const inputClass = "mt-1 block w-full rounded-lg border border-gray-400 bg-white px-2.5 py-2 text-sm font-normal text-gray-900 focus-visible:outline-2 focus-visible:outline-secondary-700";

export function ExhibitNumberingEditor({ exhibits, numbering, error, onChange }: {
  exhibits: readonly Exhibit[];
  numbering: ExhibitNumbering;
  error: string | null;
  onChange: (numbering: ExhibitNumbering) => void;
}) {
  if (!exhibits.length) return null;
  return (
    <details className="mt-4 rounded-2xl border border-gray-200 bg-white px-4 py-3 sm:px-5">
      <summary className="cursor-pointer font-bold text-gray-900">호증 번호 설정</summary>
      <p className="mt-2 text-sm text-gray-700">ZIP, 증거설명서, 준비서면에 함께 적용됩니다. 가지번호는 7-2처럼 입력합니다.</p>
      <label className="mt-3 block text-sm font-bold">자동 번호 시작
        <input value={numbering.start} onChange={event => onChange({ ...numbering, start: event.currentTarget.value })}
          inputMode="numeric" maxLength={9} className={`${inputClass} max-w-40`} />
      </label>
      <div className="mt-2 space-y-2">
        {exhibits.map(exhibit => (
          <label className="block break-words text-sm font-bold" key={exhibit.digest}>
            지정 번호 · {exhibit.title}
            <input value={numbering.overrides[exhibit.digest] ?? ""} onChange={event => onChange({
              ...numbering, overrides: { ...numbering.overrides, [exhibit.digest]: event.currentTarget.value },
            })} placeholder="자동 부여" maxLength={19} className={`${inputClass} max-w-40`} />
          </label>
        ))}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-primary-deep">{error}</p>}
    </details>
  );
}

export default function SubmissionDraftEditor({ draft, citations, onChange }: {
  draft: PleadingDraft;
  citations?: SubmissionCitationReview;
  onChange: (draft: PleadingDraft) => void;
}) {
  return (
    <details className="mt-3 space-y-3 rounded-xl border border-gray-200 px-3 py-2">
      <summary className="cursor-pointer text-sm font-bold text-gray-900">준비서면 작성</summary>
      <p className="text-xs text-gray-700">입력 내용은 현재 화면에만 보관됩니다. 빈 칸은 내려받은 Word에서 채울 수 있습니다.</p>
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
