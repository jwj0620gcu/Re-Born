"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import {
  checkSubmissionMetadata,
  SUBMISSION_FIELD_LABELS,
  type SubmissionCorrection,
} from "@/lib/research/submissionMetadata";
import type { EvidenceCard } from "@/lib/research/types";
import { locationText } from "./EvidenceCard";

function CorrectionForm({ fields, onSave }: {
  fields: (keyof SubmissionCorrection)[];
  onSave: (correction: SubmissionCorrection) => boolean;
}) {
  const [error, setError] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (data.get("confirmed") !== "on") return;
    const correction = Object.fromEntries(fields.map(field => [field, String(data.get(field) ?? "")]));
    if (!onSave(correction)) setError("원문에서 확인한 값을 입력해 주세요. 발행일은 확인한 연도를 포함해 적어 주세요.");
  }

  return (
    <details className="mt-2">
      <summary className="cursor-pointer font-bold text-secondary-700">원문에서 확인한 정보 입력</summary>
      <form onSubmit={submit} className="mt-2 space-y-2 border-l-2 border-secondary-100 pl-3">
        {fields.map(field => (
          <label key={field} className="block text-xs font-bold text-gray-700">
            {SUBMISSION_FIELD_LABELS[field]}
            <input name={field} required maxLength={250} className="mt-1 block w-full max-w-sm rounded border border-gray-300 px-2 py-1.5 text-sm font-normal" />
          </label>
        ))}
        <label className="flex items-start gap-2 text-sm text-gray-700">
          <input type="checkbox" name="confirmed" required className="mt-1" />
          이 카드의 원문에서 입력값을 확인했습니다.
        </label>
        {error && <p role="alert" className="text-sm text-primary-deep">{error}</p>}
        <button type="submit" className="rounded border border-secondary-200 px-2.5 py-1.5 text-sm font-bold text-secondary-700">확인값 적용</button>
      </form>
    </details>
  );
}

export default function SubmissionMetadataPanel({ cards, hasCorrections, blocked, onCorrect, onReset, onDownload, children }: {
  cards: readonly EvidenceCard[];
  hasCorrections: boolean;
  blocked: boolean;
  children: ReactNode;
  onCorrect: (card: EvidenceCard, correction: SubmissionCorrection) => boolean;
  onReset: () => void;
  onDownload: () => void;
}) {
  const metadata = checkSubmissionMetadata(cards);
  if (metadata.status === "empty") return null;

  return (
    <section aria-labelledby="submission-metadata" className="mt-4 rounded-2xl border border-gray-200 bg-white px-4 py-4 sm:px-5">
      <h2 id="submission-metadata" className="font-bold text-gray-900">준비서면 필수 정보</h2>
      {metadata.status === "ready" ? (
        <p role="status" className="mt-2 text-sm text-emerald-800">채택 근거 {cards.length}개의 필수 정보가 모두 있습니다.</p>
      ) : (
        <>
          <p role="status" className="mt-2 break-keep text-sm text-primary-deep">채택 근거 {metadata.issues.length}개의 필수 정보를 확인할 때까지 준비서면 초안 작성을 보류합니다.</p>
          <ul className="mt-3 divide-y divide-gray-200 border-t border-gray-200">
            {metadata.issues.map(({ card, fields, sourceUrl }) => (
              <li key={card.id} className="py-2.5 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="min-w-0 break-keep [overflow-wrap:anywhere]">
                    <p className="font-bold text-gray-800">쟁점 {card.issueId} · {card.meta.title?.trim() || "제목 미확인"}</p>
                    <p className="mt-1 text-xs text-gray-600">{locationText(card)}</p>
                    <p className="mt-1 text-gray-600">보완할 항목 {fields.map(field => SUBMISSION_FIELD_LABELS[field]).join(" · ")}</p>
                  </div>
                  {sourceUrl && <a href={sourceUrl} target="_blank" rel="noreferrer" className="font-bold text-secondary-700 hover:underline">원문 확인 <span aria-hidden="true">↗</span></a>}
                </div>
                {sourceUrl ? (
                  <CorrectionForm fields={fields.filter(field => field !== "finalUrl")} onSave={correction => onCorrect(card, correction)} />
                ) : (
                  <p className="mt-2 text-xs text-gray-600">원문 주소를 확보하려면 이 문서를 다시 수집해 주세요.</p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {children}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={onDownload} disabled={blocked || metadata.status !== "ready"}
          className="rounded-lg bg-secondary-700 px-3 py-2 text-sm font-bold text-white hover:bg-secondary-800 disabled:bg-gray-200 disabled:text-gray-600">
          준비서면 Word 초안 내려받기
        </button>
        {hasCorrections && <button type="button" onClick={onReset} className="text-sm font-bold text-gray-700 underline">서면용 확인값 지우기</button>}
      </div>
      {hasCorrections && <p className="mt-2 text-xs text-gray-600">입력한 확인값은 준비서면 초안에 적용됩니다.</p>}
    </section>
  );
}
