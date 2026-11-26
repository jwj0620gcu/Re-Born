"use client";

import { courtDate } from "@/lib/research/courtDate";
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

export default function EvidenceCard({ card, issueText, showIssue = true, adopted, running, onToggle, fill, onFill }: {
  card: Card;
  issueText?: string;
  /** 카드 위 "쟁점 N 문장" 줄. 화면 위에 같은 쟁점 문장이 이미 있으면 끈다 */
  showIssue?: boolean;
  adopted: boolean;
  running?: boolean;
  onToggle: () => void;
  /** 조사 뒤에도 번역·설명이 빈 카드를 다시 채우는 중인지, 방금 실패했는지 */
  fill?: "filling" | "failed";
  onFill?: () => void;
}) {
  const [readingMode, setReadingMode] = useState<(typeof READING_MODES)[number]["id"]>("paired");
  const hasTranslation = card.translation.length === card.original.length;
  const mode = hasTranslation ? readingMode : "original";
  const m = card.meta;
  const primaryLink = card.links.pdfPage ?? card.links.source;
  const limits = card.assessment.stance === "limits";
  const tone = pctTone(card.pct);

  return (
    <article key={evidenceIdentity(card)} className={`research-msg @container min-w-0 overflow-hidden rounded-2xl border bg-white ${adopted ? "border-[#1e3a8a] ring-2 ring-[#1e3a8a]" : "border-gray-200"}`} aria-label="근거 상세">
      {/* 채택한 카드는 채택 버튼과 같은 진한 남색으로 두껍게 두른다 — 1px 테두리 + 2px 링(자리를 밀지 않는다) */}
      <header className="border-b border-gray-200 px-4 pb-4 pt-5 sm:px-6">
        <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
        {showIssue && (
        <p className="mb-2 break-keep text-base font-bold leading-relaxed text-black [overflow-wrap:anywhere]">
          {/* 쟁점 줄에 형광펜 — 글자 아래쪽 절반에 노란 띠, 줄이 바뀌어도 줄마다 이어진다 */}
          <span className="box-decoration-clone rounded-sm bg-[linear-gradient(transparent_45%,rgb(255_216_96/0.75)_45%,rgb(255_216_96/0.75)_92%,transparent_92%)] px-1">
            <span className="mr-2.5 text-sm text-secondary-800">쟁점 {card.issueId}</span>
            {issueText}
          </span>
        </p>
        )}
        <h3 className="break-keep text-lg font-bold leading-snug tracking-tight text-gray-900 [overflow-wrap:anywhere] sm:text-2xl">{m.title ?? "제목 미확인"}</h3>
        <p className="mt-2 break-keep text-sm leading-relaxed text-gray-700 [overflow-wrap:anywhere]">
          <strong>{m.publisher ?? "발행기관 미확인"}</strong>
          <span> · 발행일 {m.published?.trim() ? courtDate(m.published) : "미상"}</span>
          {m.coverage && <span> · 다루는 시기 {m.coverage}</span>}
        </p>
        {limits && <p className="mt-2 text-xs font-bold text-primary-deep">불리·제한 근거</p>}
        </div>
        <ScoreRing pct={card.pct} label={tone.label} />
        </div>
        {/* 판단 이유 — 채택을 정할 때 보는 내용이라 접지 않고 타당성 바로 아래에 둔다 (QA #8) */}
        <dl className="mt-4 grid gap-2.5 break-keep text-sm leading-relaxed text-gray-800 [overflow-wrap:anywhere] @min-[46rem]:grid-cols-2">
          <div className="rounded-xl bg-secondary-50/65 px-4 py-3">
            <dt className="flex items-center gap-2 text-xs font-bold text-secondary-800">
              <span aria-hidden="true">🔎</span>자료가 보여주는 점
              {card.annotationReview?.notes && <span className="font-medium text-gray-600">확인 필요</span>}
            </dt>
            <dd className="mt-1">{card.relevance || "쟁점 설명 확인이 필요해요."}</dd>
          </div>
          <div className="rounded-xl bg-amber-50/70 px-4 py-3">
            <dt className="flex items-center gap-2 text-xs font-bold text-amber-900">
              <span aria-hidden="true">⚠️</span>인용할 때 유의할 점
            </dt>
            <dd className="mt-1">{card.limits || "인용할 때의 유의점을 원문에서 확인해 주세요."}</dd>
          </div>
        </dl>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <a href={primaryLink} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 text-sm font-bold text-secondary-800 hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-secondary-700">
            {card.links.pdfPage && card.original[0]?.page ? `PDF ${card.original[0].page}쪽 열기` : "원문 열기"}
            <ExternalIcon />
          </a>
          {/* 글자는 늘 "☆ 채택" —
              채택 전: 파란 바탕·흰 글씨에 흰 테두리 빈 별(누르라는 주요 버튼)
              채택 후: 진한 남색 바탕(#1e3a8a)에 노란(APIL 노랑) 꽉 찬 별과 노란 글씨
              별과 글씨는 붙여서(gap-1) 버튼 가운데에 둔다.
              진짜 체크박스는 숨기고(화면 낭독·키보드용) 별을 그려 보여 준다 */}
          <label className={`inline-flex min-h-10 min-w-[5.5rem] cursor-pointer items-center justify-center gap-1 rounded-lg border px-3 text-sm font-bold leading-none transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-secondary-700 ${adopted ? "border-[#1e3a8a] bg-[#1e3a8a] text-brand-yellow hover:bg-[#172554]" : "border-secondary-700 bg-secondary-700 text-white hover:bg-secondary-800"}`}>
            <input type="checkbox" aria-label="근거 채택" checked={adopted} onChange={onToggle} className="sr-only" />
            <svg aria-hidden="true" viewBox="0 0 24 24" className="block size-4 shrink-0"
              fill={adopted ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round">
              <path d="M12 3.2l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17.1 6.6 20l1-6.1-4.4-4.3 6.1-.9z" />
            </svg>
            <span>채택</span>
          </label>
          {/* 조사 뒤에도 빈 번역·설명 — 카드 색을 늘리지 않게 회색 글씨와 "원문 열기"와 같은 흰 버튼으로 둔다 */}
          {!running && card.annotationReview && onFill && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:ml-auto">
              <p className={`break-keep text-xs font-medium ${fill === "failed" ? "text-primary-deep" : "text-gray-500"}`} aria-live="polite">
                {fill === "filling" ? "번역과 설명을 작성하고 있어요…"
                  : fill === "failed" ? "이번에도 작성하지 못했어요. 잠시 뒤 다시 눌러 주세요."
                  : `${[card.annotationReview.translation && "국문 번역", card.annotationReview.notes && "설명"].filter(Boolean).join("과 ")}이 아직 비어 있어요.`}
              </p>
              <button type="button" onClick={onFill} disabled={fill === "filling"}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 text-sm font-bold text-secondary-800 hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-secondary-700 disabled:cursor-wait disabled:opacity-60">
                <svg aria-hidden="true" viewBox="0 0 24 24" className={`size-3.5 flex-none ${fill === "filling" ? "animate-spin" : ""}`} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" />
                </svg>
                {fill === "filling" ? "작성 중" : "다시 시도"}
              </button>
            </div>
          )}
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
      </section>

    </article>
  );
}
