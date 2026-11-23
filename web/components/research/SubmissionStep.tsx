"use client";

import type { ReactNode } from "react";

export type StepTone = "ready" | "todo" | "wait" | "locked";

const TONE: Record<StepTone, { chip: string; circle: string }> = {
  ready: { chip: "bg-emerald-50 text-emerald-800", circle: "border-brand-blue bg-brand-blue text-white" },
  todo: { chip: "bg-primary-lightest text-primary-deep", circle: "border-brand-blue bg-white text-brand-blue" },
  wait: { chip: "bg-gray-100 text-gray-600", circle: "border-gray-300 bg-white text-gray-500" },
  locked: { chip: "bg-gray-100 text-gray-500", circle: "border-gray-200 bg-gray-50 text-gray-400" },
};

/** 제출 서류 만들기의 한 단계: 왼쪽 번호 동그라미와 세로 연결선, 오른쪽 제목·상태·내용 */
export default function SubmissionStep({ n, id, title, description, status, statusClass, tone, last = false, children }: {
  /** 상태 표시 색을 단계 성격에 맞게 바꿀 때 */
  statusClass?: string;
  n: number;
  id: string;
  title: string;
  description?: ReactNode;
  /** 없으면 상태 표시를 그리지 않는다 */
  status?: string;
  tone: StepTone;
  last?: boolean;
  children?: ReactNode;
}) {
  const style = TONE[tone];
  return (
    <li aria-labelledby={id} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-4">
      <div className="flex flex-col items-center">
        <span className={`flex size-8 flex-none items-center justify-center rounded-full border-2 text-sm font-bold tabular-nums ${style.circle}`}>{n}</span>
        {!last && <span aria-hidden="true" className="mt-1 w-0.5 flex-1 rounded-full bg-gray-200" />}
      </div>
      <div className={`min-w-0 ${last ? "" : "pb-7"}`}>
        <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
          <h3 id={id} className={`break-keep text-base font-bold ${tone === "locked" ? "text-gray-500" : "text-gray-900"}`}>{title}</h3>
          {status && <span role="status" className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${statusClass ?? style.chip}`}>{status}</span>}
        </div>
        {description && <p className="mt-1 break-keep text-sm leading-relaxed text-gray-500">{description}</p>}
        {children && <div className="mt-3">{children}</div>}
      </div>
    </li>
  );
}
