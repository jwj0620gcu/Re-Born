"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import {
  checkSubmissionMetadata,
  SUBMISSION_FIELD_LABELS,
  type SubmissionCorrection,
} from "@/lib/research/submissionMetadata";
import { PRIMARY_SM_BTN, SOFT_BTN } from "@/components/ui/outlineButton";
import type { EvidenceCard } from "@/lib/research/types";
import { locationText } from "./EvidenceCard";
import SubmissionStep from "./SubmissionStep";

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
            <input name={field} required maxLength={250} className="mt-1 block w-full max-w-sm rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm font-normal focus-visible:outline-2 focus-visible:outline-brand-blue" />
          </label>
        ))}
        <label className="flex items-start gap-2 text-sm text-gray-700">
          <input type="checkbox" name="confirmed" required className="mt-1" />
          이 카드의 원문에서 입력값을 확인했습니다.
        </label>
        {error && <p role="alert" className="text-sm text-primary-deep">{error}</p>}
        <button type="submit" className={SOFT_BTN}>확인값 적용</button>
      </form>
    </details>
  );
}

export default function SubmissionMetadataPanel({ cards, hasCorrections, blocked, onCorrect, onReset, onDownload, children }: {
  cards: readonly EvidenceCard[];
  hasCorrections: boolean;
  blocked: boolean;
  children?: ReactNode;
  onCorrect: (card: EvidenceCard, correction: SubmissionCorrection) => boolean;
  onReset: () => void;
  /** 없으면 준비서면 내려받기 없이 '필수 정보 확인' 단계로만 쓴다 */
  onDownload?: () => void;
}) {
  const checked = checkSubmissionMetadata(cards);
  if (checked.status === "empty") return null;
  // 같은 문서에서 근거를 여러 개 채택해도 보완은 문서당 한 번이면 된다
  const metadata = checked.status !== "blocked" ? checked
    : { ...checked, issues: checked.issues.filter((issue, index, all) => all.findIndex(other => other.card.sha256 === issue.card.sha256) === index) };

  const checkOnly = !onDownload;
  return (
    <SubmissionStep n={checkOnly ? 1 : 4} id="submission-metadata" title={checkOnly ? "필수 정보 확인" : "준비서면 Word 초안"} last
      tone={metadata.status !== "ready" ? "todo" : blocked ? "wait" : "ready"}
      status={metadata.status !== "ready" ? `확인 필요 ${metadata.issues.length}건` : checkOnly ? "모두 확인됨" : blocked ? "조사 끝나면 가능" : "내려받기 가능"}
      description={metadata.status === "ready"
        ? `채택 근거 ${cards.length}개의 제목·발행기관·발행일·원문 주소가 모두 있습니다.`
        : checkOnly ? "아래 문서의 빠진 정보를 원문에서 확인해 채우면 내려받을 수 있어요."
        : "아래 근거의 빠진 정보를 원문에서 확인해 채우면 초안을 내려받을 수 있습니다."}>
      {metadata.status !== "ready" && (
        <>
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
            {metadata.issues.map(({ card, fields, sourceUrl }) => (
              <li key={card.id} className="px-3 py-2.5 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="min-w-0 break-keep [overflow-wrap:anywhere]">
                    <p className="font-bold text-gray-800">{card.meta.title?.trim() || "제목 미확인"}</p>
                    <p className="mt-1 text-xs text-gray-600">{card.meta.publisher?.trim() || "발행기관 미확인"}{checkOnly ? "" : ` · ${locationText(card)}`}</p>
                    <p className="mt-1 text-gray-600"><span className="font-bold text-primary-deep">보완할 항목</span> {fields.map(field => SUBMISSION_FIELD_LABELS[field]).join(" · ")}</p>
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
        {onDownload && <button type="button" onClick={onDownload} disabled={blocked || metadata.status !== "ready"}
          className={PRIMARY_SM_BTN}>
          준비서면 Word 초안 내려받기
        </button>}
        {hasCorrections && <button type="button" onClick={onReset} className="cursor-pointer text-sm font-bold text-gray-500 underline-offset-2 hover:text-gray-800 hover:underline">서면용 확인값 지우기</button>}
      </div>
      {hasCorrections && <p className="mt-2 text-xs text-gray-500">{checkOnly ? "입력한 확인값은 갑호증 목록과 증거설명서에 적용됩니다." : "입력한 확인값은 준비서면 초안에 적용됩니다."}</p>}
    </SubmissionStep>
  );
}
