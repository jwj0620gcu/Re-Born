"use client";

export interface AnswerChipsProps {
  label: string;
  options: string[];
  onPick: (value: string) => void;
}

/** 인터뷰 답변 바로가기 칩. 레퍼런스의 추천 칩을 변호사 답변용으로 뒤집은 것. */
export default function AnswerChips({ label, options, onPick }: AnswerChipsProps) {
  return (
    <div>
      <p className="mb-[0.7rem] text-[0.82rem] font-bold tracking-[-0.01em] text-gray-500">
        {label}
      </p>
      <div className="grid grid-cols-3 gap-[0.7rem] max-[560px]:grid-cols-1">
        {options.map((opt) => (
          <button
            key={opt}
            type="button"
            onClick={() => onPick(opt)}
            className="cursor-pointer rounded-[0.625rem] border border-gray-200 bg-white px-4 py-[0.85rem] text-left text-[0.95rem] leading-[1.4] text-gray-700 transition-colors [word-break:keep-all] hover:border-secondary-100 hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary-600"
          >
            {opt}
          </button>
        ))}
      </div>
    </div>
  );
}
