"use client";

import { matchTone, type Evidence } from "./mockEvidence";

/** 근거 문단 카드: 출처·페이지 / 영어 원문 / 한국어 번역(펼치기) / 일치도 + 채택 */
export default function EvidenceCard({
  ev,
  index,
  adopted,
  onToggle,
}: {
  ev: Evidence;
  index: number;
  adopted: boolean;
  onToggle: () => void;
}) {
  const tone = matchTone(ev.match);
  const checkId = `adopt-${ev.id}`;

  return (
    <article
      className={[
        "evidence-in rounded-2xl border bg-white p-4 transition-colors sm:p-5",
        adopted
          ? "border-brand-blue bg-secondary-50/50 shadow-[0_10px_30px_-18px_rgb(37_99_235/0.6)]"
          : "border-gray-200 shadow-[0_8px_24px_-20px_rgb(15_27_61/0.35)]",
      ].join(" ")}
    >
      <div className="flex gap-4">
        {/* 본문 */}
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.82rem] font-bold text-[#0f1b3d]">
            <span className="flex size-6 flex-none items-center justify-center rounded-full bg-secondary-50 text-[0.72rem] text-brand-blue">
              {index + 1}
            </span>
            {ev.doc}
            <span className="font-medium text-gray-400">· p.{ev.page}</span>
          </p>

          <div className="mt-3">
            <span className="inline-block rounded-md bg-gray-100 px-2 py-0.5 text-[0.7rem] font-bold text-gray-500">
              원문
            </span>
            <p lang="en" className="mt-1.5 text-[0.9rem] leading-relaxed text-gray-700">
              {ev.en}
            </p>
          </div>

          <details className="group mt-3">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md bg-secondary-50 px-2 py-1 text-[0.75rem] font-bold text-brand-blue select-none hover:bg-secondary-100 [&::-webkit-details-marker]:hidden">
              번역
              <svg className="size-3.5 transition-transform group-open:rotate-180" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </summary>
            <p className="mt-2 rounded-lg bg-gray-50 px-3 py-2.5 text-[0.88rem] leading-relaxed text-gray-700 [word-break:keep-all]">
              {ev.ko}
            </p>
          </details>
        </div>

        {/* 일치도 + 채택 */}
        <div className="flex w-[92px] flex-none flex-col items-end gap-3">
          <div className="w-full text-right">
            <span
              className={`inline-flex items-baseline gap-0.5 rounded-full px-2.5 py-1 text-[0.95rem] font-extrabold tabular-nums ring-1 ${tone.badge}`}
              title={`에이전트가 판단한 일치도: ${tone.label}`}
            >
              {ev.match}
              <span className="text-[0.7rem] font-bold">%</span>
            </span>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
              <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${ev.match}%` }} />
            </div>
            <p className="mt-1 text-[0.68rem] font-medium text-gray-400">일치도</p>
          </div>

          <label
            htmlFor={checkId}
            className={[
              "flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[0.82rem] font-bold transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-blue",
              adopted
                ? "border-brand-blue bg-brand-blue text-white"
                : "border-secondary-200 bg-white text-brand-blue hover:bg-secondary-50",
            ].join(" ")}
          >
            <input id={checkId} type="checkbox" checked={adopted} onChange={onToggle} className="peer sr-only" />
            <span
              className={[
                "flex size-4 items-center justify-center rounded border-[1.5px]",
                adopted ? "border-white bg-white text-brand-blue" : "border-brand-blue bg-white",
              ].join(" ")}
              aria-hidden="true"
            >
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
