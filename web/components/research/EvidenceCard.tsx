"use client";

import { useState } from "react";
import { pctTone } from "@/lib/research/score";
import { evidenceIdentity } from "@/lib/research/evidenceIdentity";
import type { EvidenceCard as Card, TextRange } from "@/lib/research/types";

export type Judgment = "equivalent" | "partial" | "irrelevant";
export const JUDGMENT_LABEL: Record<Judgment, string> = { equivalent: "동등", partial: "부분", irrelevant: "무관" };

export function locationText(c: Card): string {
  const pages = c.original.flatMap((o) => (o.page ? [o.page, o.pageEnd ?? o.page] : []));
  const lo = pages.length ? Math.min(...pages) : null;
  const hi = pages.length ? Math.max(...pages) : null;
  const where = lo === null ? "HTML 문서(쪽 없음)" : lo === hi ? `p.${lo}` : `pp.${lo}–${hi}`;
  return `${where} · 문단 ${c.paraIds.map((i) => `#${i}`).join(", ")}`;
}

function ExternalIcon() {
  return (
    <svg className="size-3.5 flex-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </svg>
  );
}

const READING_MODES = [
  { id: "paired", label: "나란히" },
  { id: "original", label: "원문만" },
  { id: "translated", label: "번역만" },
] as const;

function markSentence(text: string, range: TextRange | undefined) {
  if (!range) return text;
  const { start, end } = range;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length) return text;
  return (
    <>
      {text.slice(0, start)}
      <mark className="box-decoration-clone rounded-[2px] bg-yellow-200 font-semibold text-inherit">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

/** 카드 오른쪽 위 타당성 표시 — 고리 길이가 %를 나타낸다 */
function ScoreRing({ pct, label }: { pct: number; label: string }) {
  const r = 26;
  const len = 2 * Math.PI * r;
  const value = Math.max(0, Math.min(100, pct));
  return (
    <div role="img" aria-label={`쟁점 타당성 ${pct}퍼센트, ${label}`} className="flex shrink-0 flex-col items-center gap-1.5">
      <div className="relative grid size-16 place-items-center sm:size-[4.5rem]">
        <svg viewBox="0 0 64 64" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
          <circle cx="32" cy="32" r={r} fill="none" strokeWidth="5" className="stroke-secondary-100" />
          <circle cx="32" cy="32" r={r} fill="none" strokeWidth="5" strokeLinecap="round" className="stroke-secondary-700"
            strokeDasharray={`${(len * value) / 100} ${len}`} />
        </svg>
        <span className="text-lg font-bold leading-none tracking-tight tabular-nums text-gray-900 sm:text-xl">
          {pct}<span className="ml-px text-[0.65rem] font-bold text-gray-500">%</span>
        </span>
      </div>
      <p className="text-center text-[0.7rem] font-bold leading-tight text-gray-500">
        쟁점 타당성<span className="mt-0.5 block text-secondary-800">{label}</span>
      </p>
    </div>
  );
}

export default function EvidenceCard({ card, issueText, showIssue = true, adopted, running, onToggle }: {
  card: Card;
  issueText?: string;
  /** 카드 위 "쟁점 N 문장" 줄. 화면 위에 같은 쟁점 문장이 이미 있으면 끈다 */
  showIssue?: boolean;
  adopted: boolean;
  running?: boolean;
  onToggle: () => void;
}) {
  const [readingMode, setReadingMode] = useState<(typeof READING_MODES)[number]["id"]>("paired");
  const hasTranslation = card.translation.length === card.original.length;
  const mode = hasTranslation ? readingMode : "original";
  const m = card.meta;
  const primaryLink = card.links.pdfPage ?? card.links.source;
  const limits = card.assessment.stance === "limits";
  const tone = pctTone(card.pct);

  return (
    <article key={evidenceIdentity(card)} className={`research-msg @container min-w-0 overflow-hidden rounded-2xl border bg-white ${adopted ? "border-secondary-400" : "border-gray-200"}`} aria-label="근거 상세">
      <header className="border-b border-gray-200 px-4 pb-4 pt-5 sm:px-6">
        <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
        {showIssue && (
        <p className="mb-2 flex items-baseline gap-2.5 text-base font-bold leading-relaxed text-black">
          <span className="shrink-0 text-sm text-secondary-800">쟁점 {card.issueId}</span>
          <span className="min-w-0 break-keep [overflow-wrap:anywhere]">{issueText}</span>
        </p>
        )}
        <h3 className="break-keep text-xl font-bold leading-snug tracking-tight text-gray-900 [overflow-wrap:anywhere] sm:text-2xl">{m.title ?? "제목 미확인"}</h3>
        <p className="mt-2 break-keep text-sm leading-relaxed text-gray-700 [overflow-wrap:anywhere]">
          <strong>{m.publisher ?? "발행기관 미확인"}</strong>
          {m.published && <span> · {m.published}</span>}
        </p>
        {limits && <p className="mt-2 text-xs font-bold text-primary-deep">불리·제한 근거</p>}
        </div>
        <ScoreRing pct={card.pct} label={tone.label} />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <a href={primaryLink} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 text-sm font-bold text-secondary-800 hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-secondary-700">
            {card.links.pdfPage && card.original[0]?.page ? `PDF ${card.original[0].page}쪽 열기` : "원문 열기"}
            <ExternalIcon />
          </a>
          <label className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-bold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-secondary-700 ${adopted ? "border-secondary-200 bg-secondary-50 text-secondary-800" : "border-secondary-700 bg-secondary-700 text-white hover:bg-secondary-800"}`}>
            <input type="checkbox" aria-label="근거 채택" checked={adopted} onChange={onToggle} className="size-4 accent-secondary-700" />
            {adopted ? "채택됨" : "근거 채택"}
          </label>
        </div>
      </header>

      <section className="px-4 py-4 sm:px-6" aria-label="원문과 국문 번역">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-gray-900">발췌문 <span className="ml-1 text-xs font-medium text-gray-600">{card.original.length}문단</span></h4>
          {hasTranslation ? <div role="group" aria-label="원문과 번역 표시" className="flex flex-wrap gap-1 rounded-lg bg-gray-100 p-1">
            {READING_MODES.map(item => (
              <button type="button" key={item.id} aria-pressed={mode === item.id} onClick={() => setReadingMode(item.id)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-bold focus-visible:outline-2 focus-visible:outline-secondary-700 ${mode === item.id ? "bg-white text-secondary-800 shadow-sm" : "text-gray-700 hover:bg-white/70"}`}>{item.label}</button>
            ))}
          </div> : <span className="text-xs font-medium text-gray-600">{running && card.annotationReview?.translation ? "국문 번역 중" : "국문 번역 확인 필요"}</span>}
        </div>
        <ol className="overflow-hidden rounded-xl border border-gray-200">
          {card.original.map((original, index) => {
            const showLabel = index === 0 || mode === "paired";
            const labelClass = `mb-2 text-xs font-bold text-gray-700${index > 0 ? " @min-[38rem]:hidden" : ""}`;
            const highlight = card.highlight?.paraId === original.paraId ? card.highlight : undefined;
            return (
              <li key={original.paraId}>
                {original.fragment && (
                  <p className="px-4 pt-3 text-xs font-medium text-primary-deep sm:px-5">문단 끝을 원문에서 확인해 주세요.</p>
                )}
                <div className={mode === "paired" ? "grid @min-[38rem]:grid-cols-2 @min-[38rem]:divide-x @min-[38rem]:divide-gray-200" : ""}>
                  {mode !== "translated" && <div className="min-w-0 px-4 py-3 sm:px-5">
                    {showLabel && <p className={labelClass}>원문</p>}
                    <p className="text-base leading-[1.8] text-gray-900 [overflow-wrap:anywhere]">{markSentence(original.text, highlight?.original)}</p>
                  </div>}
                  {mode !== "original" && <div className="min-w-0 bg-secondary-50/35 px-4 py-3 sm:px-5">
                    {showLabel && <p className={labelClass}>국문 번역 · 초벌</p>}
                    <p lang="ko" className="break-keep text-base leading-[1.8] text-gray-900 [overflow-wrap:anywhere]">{markSentence(card.translation[index], highlight?.translation)}</p>
                  </div>}
                </div>
              </li>
            );
          })}
        </ol>

        <details className="group/notes mt-5 border-t border-gray-200">
          <summary className="group/toggle flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-md py-2 text-sm font-bold text-gray-900 outline-none hover:text-secondary-800 focus-visible:underline focus-visible:underline-offset-4 [&::-webkit-details-marker]:hidden">
            <span>근거 정리 {card.annotationReview?.notes && <span className="ml-2 text-xs font-medium text-gray-600">확인 필요</span>}</span>
            <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-gray-100 text-gray-600 group-focus-visible/toggle:ring-2 group-focus-visible/toggle:ring-secondary-700">
              <span className="size-2 -translate-y-0.5 rotate-45 border-b-[1.5px] border-r-[1.5px] border-current group-open/notes:translate-y-0.5 group-open/notes:-rotate-135" />
            </span>
          </summary>
          <dl className="mt-1 grid gap-3 break-keep text-sm leading-relaxed text-gray-800 [overflow-wrap:anywhere] @min-[46rem]:grid-cols-2">
            <div className="rounded-xl bg-secondary-50/65 p-4">
              <dt className="flex items-start gap-2 font-bold text-secondary-800">
                <span aria-hidden="true">🔎</span>자료가 보여주는 점
              </dt>
              <dd className="mt-1.5">{card.relevance || "쟁점 설명 확인이 필요해요."}</dd>
            </div>
            <div className="rounded-xl bg-amber-50/70 p-4">
              <dt className="flex items-start gap-2 font-bold text-amber-900">
                <span aria-hidden="true">⚠️</span>인용할 때 유의할 점
              </dt>
              <dd className="mt-1.5">{card.limits || "인용할 때의 유의점을 원문에서 확인해 주세요."}</dd>
            </div>
          </dl>
        </details>
      </section>

    </article>
  );
}
