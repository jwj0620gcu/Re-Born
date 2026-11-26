"use client";

import { useRef } from "react";
import type { ResearchState } from "./useResearch";

type Phase = 0 | 1 | 2;

const STEPS = ["계획", "자료 찾기", "문서 읽기"] as const;
/** 막대에서 각 단계가 시작하는 자리. 문서 읽기가 조사 시간의 대부분이라 가장 길게 잡는다 */
const STEP_START = [0.03, 0.1, 0.25] as const;

function researchPhase(stages: ResearchState["stages"]): Phase {
  if (stages.collect.status !== "wait") return 2;
  if (stages.discover.status !== "wait") return 1;
  return 0;
}

/**
 * 조사 중 진행 막대. 실제 기록(단계 이벤트, 읽기를 마친 문서 수)으로만 채운다 — 남은 시간은 추정하지 않는다.
 * 문서·근거 수는 바로 아래 숫자 칸이 보여 주므로 여기서는 막대와 단계 이름만 그린다.
 */
export default function ResearchMeter({ stages, docs }: {
  stages: ResearchState["stages"];
  docs: ResearchState["docs"];
}) {
  const phase = researchPhase(stages);
  // 읽었거나 건너뛴 문서 — 더 기다릴 것이 없는 문서
  const settled = docs.filter(doc => doc.level.kind === "read" || doc.level.kind === "failed").length;
  const raw = phase === 2 && docs.length > 0 ? STEP_START[2] + (1 - STEP_START[2]) * (settled / docs.length) : STEP_START[phase];
  // 읽는 도중 문서가 더 발견되면 비율이 줄 수 있다 — 막대는 뒤로 가지 않게 한다
  const peak = useRef(0);
  peak.current = Math.max(peak.current, raw);
  const pct = Math.round(Math.min(peak.current, 0.97) * 100);

  return (
    <div className="w-full">
      <div role="progressbar" aria-label="조사 진행" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
        aria-valuetext={`${STEPS[phase]} 단계, 문서 ${docs.length}건 중 ${settled}건 확인`}
        className="h-2 w-full overflow-hidden rounded-full bg-secondary-50 shadow-[inset_0_1px_2px_rgb(15_27_61/0.12)]">
        <div className="research-bar-fill h-full rounded-full" style={{ width: `${pct}%` }} />
      </div>
      {/* 끝난 단계는 검은 글씨와 체크, 지금 단계는 파란 굵은 글씨, 남은 단계는 옅은 회색 */}
      <ol aria-hidden="true" className="mt-2 flex justify-between text-xs">
        {STEPS.map((label, index) => (
          <li key={label} className={index === phase ? "font-bold text-secondary-700" : index < phase ? "font-medium text-gray-900" : "text-gray-400"}>
            {index < phase && (
              <svg className="mr-1 inline size-3 -translate-y-px" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
            )}{label}
          </li>
        ))}
      </ol>
    </div>
  );
}
