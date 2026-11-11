"use client";

/** 동그라미 화살표 버튼(← 이전 / → 다음). 서비스의 모든 단계 이동 버튼이 이 하나를 쓴다. */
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
  /** 스크린리더용 이름. 기본: "이전 단계로" / "다음 단계로" */
  label?: string;
  className?: string;
}) {
  const next = direction === "next";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label ?? (next ? "다음 단계로" : "이전 단계로")}
      title={label ?? (next ? "다음" : "이전")}
      className={`inline-flex size-12 flex-none cursor-pointer items-center justify-center rounded-full border-[1.5px] border-brand-blue bg-white text-brand-blue shadow-[0_8px_24px_-14px_rgb(37_99_235/0.5)] transition-colors hover:bg-secondary-50 active:bg-secondary-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white ${className}`.trim()}
    >
      <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d={next ? "M5 12h14M13 6l6 6-6 6" : "M19 12H5M11 18l-6-6 6-6"} />
      </svg>
    </button>
  );
}
