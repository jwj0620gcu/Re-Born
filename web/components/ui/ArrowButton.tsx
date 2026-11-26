"use client";

import { OUTLINE_BTN, STEP_BTN } from "./outlineButton";

/**
 * 단계 이동 버튼("← 이전 단계" / "다음 단계 →"). 서비스의 모든 단계 이동이 이 하나를 쓴다.
 * "다음 단계"는 파란 주요 버튼(OUTLINE_BTN), "이전 단계"는 흰 바탕(STEP_BTN). "이전 단계"는 목록 카드와 같은 그림자(.step-raised),
 * "다음 단계"는 같은 겹 구조의 파란 그림자(.step-raised-blue)를 준다.
 * 폭은 152px로 고정한다 —
 * 하단 줄에서 "다음 단계"를 상단 진행 표시 "3 분석" 원과 세로 정렬하고 좌우 여백을 대칭으로 맞추기 위해서다
 * (StepShell의 "+82px" 값이 이 폭을 전제로 한다).
 */
export default function ArrowButton({
  direction,
  onClick,
  disabled,
  label,
  className = "",
}: {
  direction: "back" | "next";
  onClick?: () => void;
  disabled?: boolean;
  /** 마우스를 올렸을 때 보이는 설명 (예: "분석하기") */
  label?: string;
  className?: string;
}) {
  const next = direction === "next";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      className={`group ${next ? `${OUTLINE_BTN} step-raised-blue` : `${STEP_BTN} step-raised`} w-[152px] flex-none ${className}`.trim()}
    >
      {!next && (
        <span aria-hidden="true" className="transition-transform group-hover:-translate-x-0.5">
          ←
        </span>
      )}
      {next ? "다음 단계" : "이전 단계"}
      {next && (
        <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">
          →
        </span>
      )}
    </button>
  );
}
