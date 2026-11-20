"use client";

import { useState } from "react";
import { pctTone } from "@/lib/research/score";
import type { EvidenceCard as Card } from "@/lib/research/types";
import { QUIET_BTN } from "@/components/ui/outlineButton";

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

/** 근거 문단 카드(예전 디자인): 출처·위치 / 영어 원문 / 번역(펼치기) / 일치도 + 채택 / 변호사 판정 */
export default function EvidenceCard({ card, index, adopted, judgment, onToggle, onJudge }: {
  card: Card;
  /** 목록에서의 순서 번호(1부터) */
  index: number;
  adopted: boolean;
  judgment: Judgment | null;
  onToggle: () => void;
  onJudge: (value: Judgment | null) => void;
}) {
  const tone = pctTone(card.pct);
  const [copyFeedback, setCopyFeedback] = useState<{ cardId: string; message: string } | null>(null);
  const m = card.meta;
  const primaryLink = card.links.pdfPage ?? card.links.source;
  const limits = card.assessment.stance === "limits";
  const irrelevant = judgment === "irrelevant";
  const checkId = `adopt-${card.id}`;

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
    <article aria-label={`근거 ${index}`}
      className={[
        "evidence-in min-w-0 rounded-2xl border bg-white p-4 transition-colors sm:p-5",
        adopted
          ? "border-brand-blue bg-secondary-50/50 shadow-[0_10px_30px_-18px_rgb(37_99_235/0.6)]"
          : "border-gray-200 shadow-[0_8px_24px_-20px_rgb(15_27_61/0.35)]",
      ].join(" ")}>
      <div className="flex gap-4">
        {/* 본문 */}
        <div className="min-w-0 flex-1">
          <div className="flex gap-2">
            <span className="flex size-6 flex-none items-center justify-center rounded-full bg-secondary-50 text-[0.72rem] font-bold text-brand-blue">{index}</span>
            <div className="min-w-0 pt-0.5">
              <p className="text-[0.82rem] font-bold leading-snug text-[#0f1b3d] break-keep [overflow-wrap:anywhere]">
                {m.title ?? "제목 미확인"} <span className="font-medium text-gray-400">· {locationText(card)}</span>
              </p>
              <p className="mt-1 text-[0.75rem] text-gray-500">
                {m.publisher ?? "발행기관 미확인"} · 발행 {m.published ?? "미상"}{m.coverage ? ` · 다루는 시기 ${m.coverage}` : ""}
              </p>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[0.7rem] font-bold">
            <span className="rounded-md bg-secondary-50 px-2 py-0.5 text-brand-blue">쟁점 {card.issueId} · {FIT_LABEL[card.assessment.issue_fit]}</span>
            {limits && <span className="rounded-md bg-primary-lightest px-2 py-0.5 text-primary-deep">불리·제한 근거</span>}
          </div>
          <p className="mt-2 break-keep text-[0.85rem] leading-relaxed text-gray-600">{card.relevance}</p>

          {card.original.map((original, k) => (
            <div key={original.paraId} className="mt-3">
              <span className="inline-block rounded-md bg-gray-100 px-2 py-0.5 text-[0.7rem] font-bold text-gray-500">
                원문{card.original.length > 1 ? ` ${k + 1}` : ""} <span className="font-medium">· 문단 #{original.paraId}{original.page ? ` · p.${original.page}${original.pageEnd && original.pageEnd !== original.page ? `–${original.pageEnd}` : ""}` : ""}</span>
              </span>
              <p lang="en" className="mt-1.5 text-[0.9rem] leading-relaxed text-gray-700 [overflow-wrap:anywhere]">{original.text}</p>
              {original.fragment && <p className="mt-1 text-[0.75rem] font-bold text-primary-deep">문단 끝을 원문에서 확인해 주세요.</p>}
              <details className="group mt-2">
                <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md bg-secondary-50 px-2 py-1 text-[0.75rem] font-bold text-brand-blue select-none hover:bg-secondary-100 [&::-webkit-details-marker]:hidden">
                  번역
                  <svg className="size-3.5 transition-transform group-open:rotate-180" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </summary>
                <p lang="ko" className="mt-2 rounded-lg bg-gray-50 px-3 py-2.5 text-[0.88rem] leading-relaxed text-gray-700 [word-break:keep-all] [overflow-wrap:anywhere]">
                  <span className="mb-1 block text-[0.7rem] font-bold text-gray-400">국문 번역 · 초벌</span>
                  {card.translation[k]}
                </p>
              </details>
            </div>
          ))}

          <details className="mt-3 rounded-lg border border-gray-100 px-3 py-2 text-[0.8rem]">
            <summary className="cursor-pointer font-bold text-gray-600">제한·출처 확인</summary>
            <div className="mt-2 space-y-2 text-[0.78rem] leading-relaxed text-gray-600">
              <p className="break-keep"><strong className="text-primary-deep">제한·추가 확인</strong> {card.limits}</p>
              <p>{card.readLevel} · 확인일 {fmtDate(card.accessedAt)}{card.collectionMethod === "scrapling_http" ? " · 자동 수집" : ""}</p>
              <p><strong>SHA-256</strong> <code className="select-all break-all text-gray-800">{card.sha256}</code></p>
              <table className="w-full text-left">
                <caption className="mb-1 text-left font-bold text-gray-700">일치도 계산 · 문단의 시간·지역·집단 조건 기준</caption>
                <tbody>
                  {card.parts.map(part => (
                    <tr key={part.key} className="border-t border-gray-100">
                      <th scope="row" className="py-1 pr-2 font-medium">{part.label}</th>
                      <td className="py-1 pr-2">{part.value}</td>
                      <td className="py-1 text-right tabular-nums">{part.points}/{part.max}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => void copy(card.sha256, "해시를 복사했습니다.")} className={`${QUIET_BTN} !text-xs`}>해시 복사</button>
                <button type="button" onClick={copySource} className={`${QUIET_BTN} !text-xs`}>출처 정보 복사</button>
                {card.links.pdfPage && <a href={card.links.source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-bold text-secondary-600 hover:underline">PDF 전체 열기 <ExternalIcon /></a>}
                <span role="status">{copyFeedback?.cardId === card.id ? copyFeedback.message : ""}</span>
              </div>
            </div>
          </details>

          {/* 변호사 판정 + 원문 열기 */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
            <fieldset className="flex items-center gap-1.5">
              <legend className="sr-only">변호사 판정</legend>
              <span aria-hidden="true" className="mr-0.5 text-[0.72rem] font-bold text-gray-400">판정</span>
              {(Object.keys(JUDGMENT_LABEL) as Judgment[]).map(value => (
                <button key={value} type="button" aria-pressed={judgment === value} onClick={() => onJudge(judgment === value ? null : value)}
                  className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[0.78rem] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue ${judgment === value ? JUDGMENT_TONE[value].on : `border-gray-200 bg-white text-gray-600 ${JUDGMENT_TONE[value].off}`}`}>{JUDGMENT_LABEL[value]}</button>
              ))}
            </fieldset>
            <a href={primaryLink} target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[0.8rem] font-bold text-brand-blue hover:underline focus-visible:outline-2 focus-visible:outline-brand-blue">
              {card.links.pdfPage && card.original[0]?.page ? `PDF ${card.original[0].page}쪽 열기` : "원문 열기"}
              <ExternalIcon />
            </a>
          </div>
        </div>

        {/* 일치도 + 채택 */}
        <div className="flex w-[92px] flex-none flex-col items-end gap-3">
          <div className="w-full text-right">
            <span className={`inline-flex items-baseline gap-0.5 rounded-full px-2.5 py-1 text-[0.95rem] font-extrabold tabular-nums ring-1 ${tone.badge}`}
              title={`문단 조건으로 계산한 일치도: ${tone.label}`}>
              {card.pct}
              <span className="text-[0.7rem] font-bold">%</span>
            </span>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
              <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${card.pct}%` }} />
            </div>
            <p className="mt-1 text-[0.68rem] font-medium text-gray-400">일치도</p>
          </div>

          <label htmlFor={checkId} title={irrelevant ? "무관 판정을 바꾸면 다시 채택할 수 있습니다." : undefined}
            className={[
              "flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[0.82rem] font-bold transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-blue",
              irrelevant ? "cursor-not-allowed border-gray-200 bg-gray-50 text-gray-300"
                : adopted ? "cursor-pointer border-brand-blue bg-brand-blue text-white"
                : "cursor-pointer border-secondary-200 bg-white text-brand-blue hover:bg-secondary-50",
            ].join(" ")}>
            <input id={checkId} type="checkbox" checked={adopted} disabled={irrelevant} onChange={onToggle} className="peer sr-only" />
            <span aria-hidden="true"
              className={[
                "flex size-4 items-center justify-center rounded border-[1.5px]",
                adopted ? "border-white bg-white text-brand-blue" : irrelevant ? "border-gray-300 bg-white" : "border-brand-blue bg-white",
              ].join(" ")}>
              {adopted && (
                <svg className="size-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m5 12 5 5 9-10" />
                </svg>
              )}
            </span>
            채택
          </label>
        </div>
      </div>
    </article>
  );
}
