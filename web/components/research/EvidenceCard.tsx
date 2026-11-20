"use client";

import { useId, useRef, useState } from "react";
import { pctTone } from "@/lib/research/score";
import type { EvidenceCard as Card } from "@/lib/research/types";
import { QUIET_BTN, SOFT_BTN } from "@/components/ui/outlineButton";

export type Judgment = "equivalent" | "partial" | "irrelevant";
export const JUDGMENT_LABEL: Record<Judgment, string> = { equivalent: "동등", partial: "부분", irrelevant: "무관" };
/** 판정 색(DESIGN.md): 동등 초록 · 부분 노랑 · 무관 빨강. 색은 표시용이고 판정은 변호사만 한다 */
const JUDGMENT_TONE: Record<Judgment, { on: string; off: string }> = {
  equivalent: { on: "border-emerald-600 bg-emerald-600 text-white", off: "hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800" },
  partial: { on: "border-amber-400 bg-amber-300 text-amber-950", off: "hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800" },
  irrelevant: { on: "border-red-600 bg-red-600 text-white", off: "hover:border-red-300 hover:bg-red-50 hover:text-red-700" },
};

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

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

export const FIT_LABEL: Record<Card["assessment"]["issue_fit"], string> = {
  direct: "직접 근거", partial: "부분 근거", background: "배경 자료", none: "관련성 미확인",
};

const READING_MODES = [
  { id: "paired", label: "나란히" },
  { id: "original", label: "원문만" },
  { id: "translated", label: "번역만" },
] as const;

export default function EvidenceCard({ card, adopted, judgment, onToggle, onJudge }: {
  card: Card;
  adopted: boolean;
  judgment: Judgment | null;
  onToggle: () => void;
  onJudge: (value: Judgment | null) => void;
}) {
  const tone = pctTone(card.pct);
  const [mode, setMode] = useState<(typeof READING_MODES)[number]["id"]>("paired");
  const [copyFeedback, setCopyFeedback] = useState<{ cardId: string; message: string } | null>(null);
  const judgmentRef = useRef<HTMLFieldSetElement>(null);
  const judgmentId = useId();
  const m = card.meta;
  const primaryLink = card.links.pdfPage ?? card.links.source;
  const limits = card.assessment.stance === "limits";
  const longExcerpt = card.original.reduce((sum, paragraph) => sum + paragraph.text.length, 0) > 900;

  async function copy(value: string, message: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopyFeedback({ cardId: card.id, message });
    } catch {
      setCopyFeedback({ cardId: card.id, message: "복사할 내용을 선택해 직접 복사해 주세요." });
    }
  }

  function copySource() {
    const source = [m.publisher, m.title, m.published, locationText(card)].filter(Boolean).join(" · ");
    void copy(`${source}\n${primaryLink}`, "출처 정보를 복사했습니다.");
  }

  return (
    <article className={`min-w-0 overflow-hidden rounded-2xl border bg-white ${adopted ? "border-secondary-400" : "border-gray-200"}`} aria-label="근거 상세">
      <header className="border-b border-gray-200 p-4 sm:p-5">
        <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
              <span className="rounded px-2 py-1 bg-secondary-50 text-secondary-800">{FIT_LABEL[card.assessment.issue_fit]}</span>
              {limits && <span className="rounded bg-primary-lightest px-2 py-1 text-primary-deep">불리·제한 근거</span>}
              {adopted && <span className="rounded bg-emerald-50 px-2 py-1 text-emerald-800">채택</span>}
            </div>
            <h3 className="mt-2.5 break-keep [overflow-wrap:anywhere] text-xl font-bold leading-snug tracking-tight text-gray-900">{m.title ?? "제목 미확인"}</h3>
            <p className="mt-1 break-keep text-sm font-bold text-gray-700">{m.publisher ?? "발행기관 미확인"}</p>
          </div>
          <a href={primaryLink} target="_blank" rel="noopener noreferrer"
            className={`${SOFT_BTN} inline-flex shrink-0 items-center gap-1.5`}>
            {card.links.pdfPage && card.original[0]?.page ? `PDF ${card.original[0].page}쪽 열기` : "원문 열기"}
            <ExternalIcon />
          </a>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-xs text-gray-600 sm:grid-cols-3">
          <div><dt>발행일</dt><dd className="mt-1 font-bold text-gray-800">{m.published ?? "미상"}</dd></div>
          <div><dt>다루는 시기</dt><dd className="mt-1 font-bold text-gray-800">{m.coverage ?? "미상"}</dd></div>
          <div className="col-span-2 sm:col-span-1"><dt>발췌 위치</dt><dd className="mt-1 break-words font-mono font-semibold text-gray-800">{locationText(card)}</dd></div>
        </dl>
      </header>

      <div className="grid divide-y divide-gray-100 border-b border-gray-200 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3.5 sm:px-5">
          <h4 className="text-xs font-bold text-secondary-800">쟁점 관련성</h4>
          <p className="mt-1 break-keep text-sm leading-relaxed text-gray-800">{card.relevance}</p>
        </div>
        <div className="bg-primary-lightest/60 px-4 py-3.5 sm:px-5">
          <h4 className="text-xs font-bold text-primary-deep">제한·추가 확인</h4>
          <p className="mt-1 break-keep text-sm leading-relaxed text-gray-800">{card.limits}</p>
        </div>
      </div>

      <section className="p-4 sm:p-5" aria-label="원문과 국문 번역">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-gray-900">발췌문 <span className="ml-1 text-xs font-medium text-gray-600">{card.original.length}문단</span></h4>
          <div role="group" aria-label="원문과 번역 표시" className="flex flex-wrap gap-1 rounded-lg border border-gray-200 bg-gray-50 p-1">
            {READING_MODES.map(item => (
              <button type="button" key={item.id} aria-pressed={mode === item.id} onClick={() => setMode(item.id)}
                className={`cursor-pointer rounded-md px-2.5 py-1.5 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-brand-blue ${mode === item.id ? "bg-white text-brand-blue shadow-sm" : "text-gray-500 hover:text-gray-800"}`}>{item.label}</button>
            ))}
          </div>
        </div>
        {longExcerpt && (
          <button type="button" aria-controls={judgmentId} onClick={() => judgmentRef.current?.focus()}
            className="mb-3 text-xs font-bold text-secondary-700 underline-offset-2 hover:underline">
            판정으로 이동 <span aria-hidden="true">↓</span>
          </button>
        )}
        <ol className="space-y-3">
          {card.original.map((original, index) => (
            <li key={original.paraId} className="overflow-hidden rounded-xl border border-gray-200">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-gray-200 bg-gray-50 px-3 py-2 text-xs font-semibold text-gray-700">
                <span className="font-mono">문단 #{original.paraId}{original.page ? ` · p.${original.page}${original.pageEnd && original.pageEnd !== original.page ? `–${original.pageEnd}` : ""}` : ""}</span>
                {original.fragment && <span className="text-primary-deep">문단 끝을 원문에서 확인해 주세요.</span>}
              </div>
              <div className={mode === "paired" ? "grid divide-y divide-gray-200 md:grid-cols-2 md:divide-x md:divide-y-0" : ""}>
                {mode !== "translated" && <div className="min-w-0 p-3.5">
                  <p className="text-xs font-bold text-gray-700">원문</p>
                  <p className="mt-1.5 text-sm leading-[1.75] text-gray-900 [overflow-wrap:anywhere]">{original.text}</p>
                </div>}
                {mode !== "original" && <div className="min-w-0 bg-gray-50/60 p-3.5">
                  <p className="text-xs font-bold text-gray-700">국문 번역 · 초벌</p>
                  <p lang="ko" className="mt-1.5 break-keep text-sm leading-[1.75] text-gray-900 [overflow-wrap:anywhere]">{card.translation[index]}</p>
                </div>}
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-4 divide-y divide-gray-200 rounded-xl border border-gray-200">
          <details className="group px-3 py-2.5 text-sm">
            <summary className="cursor-pointer font-bold text-gray-700">
              원문 확인 정보 <span className="ml-2 text-xs font-medium text-gray-600">{card.readLevel}</span>
            </summary>
            <div className="mt-2 space-y-2 text-xs leading-relaxed text-gray-700">
              <p>확인일 {fmtDate(card.accessedAt)}{card.collectionMethod === "scrapling_http" ? " · 자동 수집" : ""}</p>
              <p><strong>SHA-256</strong> <code className="select-all break-all text-gray-900">{card.sha256}</code></p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => void copy(card.sha256, "해시를 복사했습니다.")} className={`${QUIET_BTN} !text-xs`}>해시 복사</button>
                <button type="button" onClick={copySource} className={`${QUIET_BTN} !text-xs`}>출처 정보 복사</button>
                <span role="status">{copyFeedback?.cardId === card.id ? copyFeedback.message : ""}</span>
              </div>
              {card.links.pdfPage && <a href={card.links.source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-bold text-secondary-700 hover:underline">PDF 전체 열기 <ExternalIcon /></a>}
            </div>
          </details>
          <details className="px-3 py-2.5 text-sm">
            <summary className="cursor-pointer font-bold text-gray-700">
              쟁점 타당성 <span className={`ml-2 rounded px-1.5 py-0.5 font-mono text-xs tabular-nums ${tone.badge}`}>{card.pct}%</span>
            </summary>
            <p className="mt-2 break-keep text-xs leading-relaxed text-gray-600">문단의 시간·지역·집단 등 조건을 기준으로 계산한 적합도입니다.</p>
            <table className="mt-2 w-full text-left text-xs text-gray-700">
              <tbody>
                {card.parts.map(part => (
                  <tr key={part.key} className="border-t border-gray-100">
                    <th scope="row" className="py-1.5 pr-2">{part.label}</th>
                    <td className="py-1.5 pr-2">{part.value}</td>
                    <td className="py-1.5 text-right font-mono tabular-nums">{part.points}/{part.max}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </div>
      </section>

      <footer className="flex flex-wrap items-end justify-between gap-3 border-t border-gray-200 bg-gray-50 px-4 py-4 sm:px-5">
        <fieldset id={judgmentId} ref={judgmentRef} tabIndex={-1} className="scroll-mb-28 focus-visible:outline-2 focus-visible:outline-secondary-700">
          <legend className="mb-1.5 text-xs font-bold text-gray-700">변호사 판정</legend>
          <div className="flex gap-1.5">
            {(Object.keys(JUDGMENT_LABEL) as Judgment[]).map(value => (
              <button key={value} type="button" aria-pressed={judgment === value} onClick={() => onJudge(judgment === value ? null : value)}
                className={`cursor-pointer rounded-lg border px-4 py-2 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue ${judgment === value ? JUDGMENT_TONE[value].on : `border-gray-200 bg-white text-gray-700 ${JUDGMENT_TONE[value].off}`}`}>{JUDGMENT_LABEL[value]}</button>
            ))}
          </div>
        </fieldset>
        <label className={`flex items-center gap-2 rounded-xl border-[1.5px] px-4 py-2.5 text-sm font-bold transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-blue ${judgment === "irrelevant" ? "cursor-not-allowed border-gray-200 bg-gray-100 text-gray-400" : adopted ? "cursor-pointer border-brand-blue bg-brand-blue text-white shadow-[0_10px_26px_-12px_rgb(37_99_235/0.7)]" : "cursor-pointer border-brand-blue bg-white text-brand-blue hover:bg-secondary-50"}`}>
          <input type="checkbox" checked={adopted} disabled={judgment === "irrelevant"} onChange={onToggle} className="size-4 accent-white" />
          근거 채택
        </label>
        {judgment === "irrelevant" && <p className="mt-1 text-xs text-gray-600">무관 판정을 바꾸면 다시 채택할 수 있습니다.</p>}
      </footer>
    </article>
  );
}
