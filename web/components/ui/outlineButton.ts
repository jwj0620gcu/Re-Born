/** 서비스 공통 주요 버튼: 파란 바탕 + 흰 굵은 글씨. 호버 시 살짝 커지며 파랑·노랑 빛(.btn-glow, globals.css) */
export const OUTLINE_BTN =
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border-[1.5px] border-brand-blue bg-brand-blue px-5 py-3 text-[0.95rem] font-bold text-white shadow-[0_10px_26px_-12px_rgb(37_99_235/0.7)] btn-glow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:opacity-40";

/** 단계 이동 버튼("← 이전 단계"): 흰 바탕 + 진한 회색 테두리·글씨로 주요 파란 버튼과 구분하되, 회색 채움처럼 못 누르는 버튼으로 보이지 않게. 호버 시 살짝 커지며 회색 빛(.btn-glow-gray) */
export const STEP_BTN =
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border-[1.5px] border-[#8A93A1] bg-white px-5 py-3 text-[0.95rem] font-bold text-[#273142] btn-glow-gray hover:border-[#5F6875] hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-500 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-[#8A93A1] disabled:hover:bg-white";

/** 작업 화면용 작은 주요 버튼(내려받기·내보내기 등): OUTLINE_BTN과 같은 파란 바탕, 크기만 작다 */
export const PRIMARY_SM_BTN =
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border-[1.5px] border-brand-blue bg-brand-blue px-4 py-2.5 text-sm font-bold text-white shadow-[0_10px_26px_-12px_rgb(37_99_235/0.7)] btn-glow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:border-gray-200 disabled:bg-gray-200 disabled:text-gray-500 disabled:shadow-none";

/** 작업 화면용 작은 보조 버튼(이전/다음 근거, 복사 등): 흰 바탕 + 회색 테두리 */
export const QUIET_BTN =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-bold text-gray-700 transition-colors hover:border-gray-300 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:text-gray-400 disabled:hover:border-gray-200 disabled:hover:bg-white";

/** 입력칸 옆 보조 버튼(예: "추가"): 연한 파랑 바탕 + 파란 글씨 */
export const SOFT_BTN =
  "flex-none cursor-pointer rounded-lg border border-secondary-200 bg-secondary-50 px-3 py-2 text-[0.85rem] font-bold text-brand-blue transition-colors hover:bg-secondary-100 active:bg-secondary-200 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-secondary-50";
