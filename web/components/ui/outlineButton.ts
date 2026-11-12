/** 서비스 공통 주요 버튼: 파란 바탕 + 흰 굵은 글씨. 호버 시 살짝 커지며 파랑·노랑 빛(.btn-glow, globals.css) */
export const OUTLINE_BTN =
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border-[1.5px] border-brand-blue bg-brand-blue px-5 py-3 text-[0.95rem] font-bold text-white shadow-[0_10px_26px_-12px_rgb(37_99_235/0.7)] btn-glow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:opacity-40";

/** 단계 이동 버튼("← 이전 단계" / "다음 단계 →"): 회색 계열로 주요 파란 버튼과 구분. 호버 시 살짝 커지며 회색 빛(.btn-glow-gray) */
export const STEP_BTN =
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border-[1.5px] border-[#C2C7CF] bg-[#C2C7CF] px-5 py-3 text-[0.95rem] font-bold text-[#273142] btn-glow-gray hover:border-[#B4BAC3] hover:bg-[#B4BAC3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-500 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-[#C2C7CF] disabled:hover:bg-[#C2C7CF]";

/** 입력칸 옆 보조 버튼(예: "추가"): 연한 파랑 바탕 + 파란 글씨 */
export const SOFT_BTN =
  "flex-none cursor-pointer rounded-lg border border-secondary-200 bg-secondary-50 px-3 py-2 text-[0.85rem] font-bold text-brand-blue transition-colors hover:bg-secondary-100 active:bg-secondary-200 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-secondary-50";
