"use client";

import { useState } from "react";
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

/**
 * 근거 카드: 출처·발행 정보 / 원문(수집본에서 잘라낸 텍스트)·번역 나란히 / 원문·PDF 바로가기 / 쟁점-문단 타당성 % / 변호사 판정·채택
 */
export default function EvidenceCard({
  card,
  index,
  adopted,
  judgment,
  onToggle,
  onJudge,
}: {
  card: Card;
  index: number;
  adopted: boolean;
  judgment: Judgment | null;
  onToggle: () => void;
  onJudge: (j: Judgment | null) => void;
}) {
  const tone = pctTone(card.pct);
  const [showKo, setShowKo] = useState(true);
  const checkId = `adopt-${card.id}`;
  const m = card.meta;
  const limitsCard = card.assessment.stance === "limits";

  return (
    <article
      className={[
        "evidence-in rounded-2xl border bg-white p-4 transition-colors sm:p-5",
        adopted ? "border-brand-blue bg-secondary-50/50 shadow-[0_10px_30px_-18px_rgb(37_99_235/0.6)]" : "border-gray-200 shadow-[0_8px_24px_-20px_rgb(15_27_61/0.35)]",
      ].join(" ")}
    >
      {/* 머리: 출처·발행 정보 + % */}
      <div className="flex gap-4">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.82rem] font-bold text-[#0f1b3d]">
            <span className="flex size-6 flex-none items-center justify-center rounded-full bg-secondary-50 text-[0.72rem] text-brand-blue">{index + 1}</span>
            <span>{m.publisher ?? "발행기관 미확인"}</span>
            {limitsCard && <span className="rounded-md bg-orange-50 px-1.5 py-0.5 text-[0.68rem] font-bold text-orange-700 ring-1 ring-orange-200">불리·한정 근거</span>}
          </p>
          <p className="mt-1 text-[0.92rem] font-semibold leading-snug text-gray-800 [word-break:keep-all]">{m.title ?? "제목 미확인"}</p>
          <dl className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[0.75rem] text-gray-500">
            <div className="flex gap-1">
              <dt>발행</dt>
              <dd className="font-medium text-gray-700">{m.published ?? "미상"}</dd>
            </div>
            <div className="flex gap-1">
              <dt>다루는 시기</dt>
              <dd className="font-medium text-gray-700">{m.coverage ?? "미상"}</dd>
            </div>
            <div className="flex gap-1">
              <dt>위치</dt>
              <dd className="font-medium text-gray-700">{locationText(card)}</dd>
            </div>
          </dl>
        </div>

        <div className="w-[96px] flex-none text-right">
          <span
            className={`inline-flex items-baseline gap-0.5 rounded-full px-2.5 py-1 text-[1rem] font-extrabold tabular-nums ring-1 ${tone.badge}`}
            title="쟁점-문단 타당성: 에이전트가 고른 조건 범주를 고정 가중치로 합산한 추정치. 난민 인정 가능성이 아닙니다."
          >
            {card.pct}
            <span className="text-[0.7rem] font-bold">%</span>
          </span>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
            <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${card.pct}%` }} />
          </div>
          <p className="mt-1 text-[0.68rem] font-medium text-gray-400">쟁점 타당성 · {tone.label}</p>
        </div>
      </div>

      {/* 원문 · 번역 (문단 1:1) */}
      <div className="mt-3 flex items-center gap-2">
        <span className="inline-block rounded-md bg-gray-100 px-2 py-0.5 text-[0.7rem] font-bold text-gray-500">원문 발췌 · 원본에서 추출</span>
        <button
          type="button"
          onClick={() => setShowKo((v) => !v)}
          aria-pressed={showKo}
          className="cursor-pointer rounded-md bg-secondary-50 px-2 py-0.5 text-[0.7rem] font-bold text-brand-blue hover:bg-secondary-100 focus-visible:outline-2 focus-visible:outline-brand-blue"
        >
          {showKo ? "번역 숨기기" : "번역 보기"}
        </button>
      </div>
      <ol className="mt-2 flex flex-col gap-2.5">
        {card.original.map((o, k) => (
          <li key={o.paraId} className={showKo ? "grid gap-2 md:grid-cols-2" : ""}>
            <div className="rounded-lg border border-gray-100 bg-white px-3 py-2">
              <p className="mb-1 text-[0.68rem] font-bold text-gray-400">
                #{o.paraId}
                {o.page ? ` · p.${o.page}${o.pageEnd && o.pageEnd !== o.page ? `–${o.pageEnd}` : ""}` : ""}
                {o.fragment && <span className="ml-1 text-orange-600">· 잘렸을 수 있음, 원문 확인</span>}
              </p>
              <p lang="en" className="text-[0.88rem] leading-relaxed text-gray-800">
                {o.text}
              </p>
            </div>
            {showKo && (
              <div className="rounded-lg bg-gray-50 px-3 py-2">
                <p className="mb-1 text-[0.68rem] font-bold text-gray-400">번역(기계 초벌)</p>
                <p className="text-[0.86rem] leading-relaxed text-gray-700 [word-break:keep-all]">{card.translation[k]}</p>
              </div>
            )}
          </li>
        ))}
      </ol>

      {/* 관련성·한계 */}
      <div className="mt-3 grid gap-2 text-[0.82rem] leading-relaxed md:grid-cols-2">
        <p className="rounded-lg bg-secondary-50/60 px-3 py-2 text-gray-700 [word-break:keep-all]">
          <strong className="mr-1 text-brand-blue">쟁점 관련성</strong>
          {card.relevance}
        </p>
        <p className="rounded-lg bg-orange-50/60 px-3 py-2 text-gray-700 [word-break:keep-all]">
          <strong className="mr-1 text-orange-700">불일치·추가 확인</strong>
          {card.limits}
        </p>
      </div>

      {/* % 산정 근거 */}
      <details className="group mt-2">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[0.75rem] font-bold text-gray-500 select-none hover:text-gray-700 [&::-webkit-details-marker]:hidden">
          타당성 {card.pct}% 산정 내역
          <svg className="size-3.5 transition-transform group-open:rotate-180" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </summary>
        <table className="mt-2 w-full text-left text-[0.75rem] text-gray-600">
          <tbody>
            {card.parts.map((p) => (
              <tr key={p.key} className="border-t border-gray-100">
                <th scope="row" className="py-1 pr-2 font-semibold text-gray-500">{p.label}</th>
                <td className="py-1 pr-2">{p.value}</td>
                <td className="py-1 text-right tabular-nums">
                  {p.points}/{p.max}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1 text-[0.7rem] text-gray-400">에이전트는 범주만 고르고 점수는 프로그램이 고정 가중치로 계산합니다. 변호사 판정으로 보정 전 추정치입니다.</p>
      </details>

      {/* 바로가기·봉인 정보 */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <a
          href={card.links.source}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg border border-secondary-200 bg-white px-2.5 py-1.5 text-[0.8rem] font-bold text-brand-blue hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-brand-blue"
        >
          <ExternalIcon />
          {card.kind === "pdf" ? "원문 열기" : "원문에서 이 문단 보기"}
        </a>
        {card.links.pdfPage && (
          <a
            href={card.links.pdfPage}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-secondary-200 bg-white px-2.5 py-1.5 text-[0.8rem] font-bold text-brand-blue hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-brand-blue"
          >
            <ExternalIcon />
            PDF {card.original[0]?.page ? `p.${card.original[0].page}` : ""} 열기
          </a>
        )}
        <span className="text-[0.7rem] text-gray-400" title={`SHA-256 ${card.sha256}`}>
          접속 {fmtDate(card.accessedAt)} · {card.readLevel} · SHA-256 {card.sha256.slice(0, 12)}…
        </span>
      </div>

      {/* 변호사 판정 · 채택 */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-3">
        <fieldset className="flex items-center gap-1.5">
          <legend className="sr-only">변호사 판정</legend>
          <span className="mr-1 text-[0.75rem] font-bold text-gray-500">판정</span>
          {(Object.keys(JUDGMENT_LABEL) as Judgment[]).map((j) => (
            <button
              key={j}
              type="button"
              aria-pressed={judgment === j}
              onClick={() => onJudge(judgment === j ? null : j)}
              className={[
                "cursor-pointer rounded-lg border px-2.5 py-1 text-[0.78rem] font-bold focus-visible:outline-2 focus-visible:outline-brand-blue",
                judgment === j ? "border-[#0f1b3d] bg-[#0f1b3d] text-white" : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50",
              ].join(" ")}
            >
              {JUDGMENT_LABEL[j]}
            </button>
          ))}
        </fieldset>
        <label
          htmlFor={checkId}
          className={[
            "flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[0.82rem] font-bold transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-blue",
            adopted ? "border-brand-blue bg-brand-blue text-white" : "border-secondary-200 bg-white text-brand-blue hover:bg-secondary-50",
          ].join(" ")}
        >
          <input id={checkId} type="checkbox" checked={adopted} onChange={onToggle} className="peer sr-only" />
          <span className={["flex size-4 items-center justify-center rounded border-[1.5px]", adopted ? "border-white bg-white text-brand-blue" : "border-brand-blue bg-white"].join(" ")} aria-hidden="true">
            {adopted && (
              <svg className="size-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="m5 12 5 5 9-10" />
              </svg>
            )}
          </span>
          채택
        </label>
      </div>
    </article>
  );
}
