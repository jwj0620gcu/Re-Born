"use client";

import { useState } from "react";
import { evidenceIdentity } from "@/lib/research/evidenceIdentity";
import { pctTone } from "@/lib/research/score";
import type { EvidenceCard as Card } from "@/lib/research/types";

export type Judgment = "equivalent" | "partial" | "irrelevant";
export const JUDGMENT_LABEL: Record<Judgment, string> = { equivalent: "동등", partial: "부분", irrelevant: "무관" };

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

export default function EvidenceCard({ card, issueText, adopted, onToggle }: {
  card: Card;
  issueText?: string;
  adopted: boolean;
  onToggle: () => void;
}) {
  const tone = pctTone(card.pct);
  const [mode, setMode] = useState<(typeof READING_MODES)[number]["id"]>("paired");
  const [copyFeedback, setCopyFeedback] = useState<{ cardId: string; message: string } | null>(null);
  const m = card.meta;
  const primaryLink = card.links.pdfPage ?? card.links.source;
  const limits = card.assessment.stance === "limits";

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
    <article key={evidenceIdentity(card)} className={`research-msg @container min-w-0 overflow-hidden rounded-2xl border bg-white ${adopted ? "border-secondary-400" : "border-gray-200"}`} aria-label="근거 상세">
      <header className="border-b border-gray-200 px-4 pb-4 pt-5 sm:px-6">
        <p className="break-keep text-sm leading-relaxed text-gray-600">
          <strong className="mr-2 text-secondary-800">쟁점 {card.issueId}</strong>{issueText}
        </p>
        <h3 className="mt-2 break-keep text-xl font-bold leading-snug tracking-tight text-gray-900 [overflow-wrap:anywhere] sm:text-2xl">{m.title ?? "제목 미확인"}</h3>
        <p className="mt-2 break-keep text-sm leading-relaxed text-gray-700 [overflow-wrap:anywhere]">
          <strong>{m.publisher ?? "발행기관 미확인"}</strong>
          {m.published && <span> · {m.published}</span>}
        </p>
        {limits && <p className="mt-2 text-xs font-bold text-primary-deep">불리·제한 근거</p>}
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
          <div role="group" aria-label="원문과 번역 표시" className="flex flex-wrap gap-1 rounded-lg bg-gray-100 p-1">
            {READING_MODES.map(item => (
              <button type="button" key={item.id} aria-pressed={mode === item.id} onClick={() => setMode(item.id)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-bold focus-visible:outline-2 focus-visible:outline-secondary-700 ${mode === item.id ? "bg-white text-secondary-800 shadow-sm" : "text-gray-700 hover:bg-white/70"}`}>{item.label}</button>
            ))}
          </div>
        </div>
        <ol className="space-y-3">
          {card.original.map((original, index) => (
            <li key={original.paraId} className="overflow-hidden rounded-xl border border-gray-200">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-gray-200 bg-gray-50 px-3 py-2 text-xs font-semibold text-gray-700">
                <span className="font-mono">문단 #{original.paraId}{original.page ? ` · p.${original.page}${original.pageEnd && original.pageEnd !== original.page ? `–${original.pageEnd}` : ""}` : ""}</span>
                {original.fragment && <span className="text-primary-deep">문단 끝을 원문에서 확인해 주세요.</span>}
              </div>
              <div className={mode === "paired" ? "grid divide-y divide-gray-200 @min-[38rem]:grid-cols-2 @min-[38rem]:divide-x @min-[38rem]:divide-y-0" : ""}>
                {mode !== "translated" && <div className="min-w-0 p-4 sm:p-5">
                  <p className="text-xs font-bold text-gray-700">원문</p>
                  <p className="mt-2 text-base leading-[1.8] text-gray-900 [overflow-wrap:anywhere]">{original.text}</p>
                </div>}
                {mode !== "original" && <div className="min-w-0 bg-secondary-50/35 p-4 sm:p-5">
                  <p className="text-xs font-bold text-gray-700">국문 번역 · 초벌</p>
                  <p lang="ko" className="mt-2 break-keep text-base leading-[1.8] text-gray-900 [overflow-wrap:anywhere]">{card.translation[index]}</p>
                </div>}
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-4 divide-y divide-gray-200 rounded-xl border border-gray-200">
          <details className="px-3 py-2.5 text-sm">
            <summary className="cursor-pointer font-bold text-gray-700">쟁점 관련성·한계</summary>
            <dl className="mt-2 space-y-2 text-sm leading-relaxed text-gray-700">
              <div><dt className="font-bold text-secondary-800">{FIT_LABEL[card.assessment.issue_fit]}</dt><dd>{card.relevance}</dd></div>
              <div><dt className="font-bold text-primary-deep">제한·추가 확인</dt><dd>{card.limits}</dd></div>
            </dl>
          </details>
          <details className="group px-3 py-2.5 text-sm">
            <summary className="cursor-pointer font-bold text-gray-700">
              원문 확인 정보 <span className="ml-2 text-xs font-medium text-gray-600">{card.readLevel}</span>
            </summary>
            <div className="mt-2 space-y-2 text-xs leading-relaxed text-gray-700">
              <p>출처 발행일 {m.published ?? "미상"} · 다루는 시기 {m.coverage ?? "미상"}</p>
              <p>발췌 위치 {locationText(card)}</p>
              <p>확인일 {fmtDate(card.accessedAt)}{card.collectionMethod === "scrapling_http" ? " · 자동 수집" : ""}</p>
              <p><strong>SHA-256</strong> <code className="select-all break-all text-gray-900">{card.sha256}</code></p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => void copy(card.sha256, "해시를 복사했습니다.")} className="rounded border border-gray-300 px-2 py-1 font-bold text-secondary-700 hover:bg-secondary-50">해시 복사</button>
                <button type="button" onClick={copySource} className="rounded border border-gray-300 px-2 py-1 font-bold text-secondary-700 hover:bg-secondary-50">출처 정보 복사</button>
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

    </article>
  );
}
