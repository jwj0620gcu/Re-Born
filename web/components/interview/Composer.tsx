"use client";

import { useLayoutEffect, useRef } from "react";
import { UPLOAD_ACCEPT } from "@/components/intake/uploadItems";

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  onSend: (value: string) => void;
  /** 한 번에 보낼 수 있는 글자 수. 넘으면 보내지 않고 나눠 보내라고 안내한다(AI는 넘는 부분을 읽지 못한다) */
  maxLength?: number;
  /** 파일을 고르면 부른다. 없으면 파일 올리기 버튼을 두지 않는다 (파일은 비식별을 거친 뒤에야 AI에 간다) */
  onAttach?: (files: File[]) => void;
  /** 파일을 읽는 중이면 파일 올리기 버튼을 잠근다 */
  attachBusy?: boolean;
}

/** 글자 수가 상한의 이 비율을 넘으면 남은 글자 수를 보여 준다 */
const COUNT_FROM = 0.8;

/** 입력칸이 늘어날 수 있는 최대 높이(px) — 6줄쯤(줄 높이 24px × 6 + 위아래 여백 16px). 넘으면 칸 안에서 스크롤 */
const MAX_INPUT_PX = 160;

/**
 * 답변 입력. 왼쪽 클립 버튼으로 빠뜨린 자료를 더 올릴 수 있다(onAttach) — 올린 파일은 비식별 확인을 거쳐 AI에 간다.
 * 입력칸은 여러 줄: Enter = 보내기, Shift+Enter = 줄바꿈. 글이 길어지면 아래로 늘어나고(최대 MAX_INPUT_PX) 그 뒤로는 칸 안에서 스크롤.
 */
export default function Composer({
  value,
  onChange,
  placeholder,
  onSend,
  maxLength,
  onAttach,
  attachBusy = false,
}: ComposerProps) {
  const len = value.trim().length;
  const over = maxLength !== undefined && len > maxLength;
  const showCount = maxLength !== undefined && len > maxLength * COUNT_FROM;
  // 상한을 넘으면 보내지 않는다 — 넘는 부분이 조용히 잘려 AI에 안 가는 일이 없게
  const trySend = () => {
    if (!over) onSend(value);
  };
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // 내용에 맞춰 입력칸 높이를 맞춘다 (붙여 넣기·보낸 뒤 비우기 포함). 그리기 전에 재야 깜빡이지 않는다
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT_PX)}px`;
    el.style.overflowY = el.scrollHeight > MAX_INPUT_PX ? "auto" : "hidden";
  }, [value]);


  const composerClass = [
    // 한 줄일 때 높이 50px = 위아래 여백 4px×2 + 내용 40px + 테두리 1px×2 (단계 이동 버튼과 같은 높이).
    // 여러 줄이면 늘어나고, 보내기 버튼은 아래 줄에 붙어 있다(items-end)
    `relative flex min-h-[50px] items-end gap-2 rounded-[14px] border border-gray-200 bg-gray-100/80 py-1 ${onAttach ? "pl-1" : "pl-[1.1rem]"} pr-1 transition-[border-color,box-shadow,background] duration-150`,
    "focus-within:border-brand-blue focus-within:shadow-[0_0_0_3px_rgb(37_99_235/0.12)]",
  ].join(" ");

  return (
    <div>
      <div className={composerClass}>
        {onAttach && (
          <>
            <button
              type="button"
              aria-label="파일 올리기"
              title={attachBusy ? "파일 읽는 중" : "빠뜨린 자료 더 올리기"}
              onClick={() => fileRef.current?.click()}
              disabled={attachBusy}
              className="inline-flex size-10 flex-none cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-gray-500 transition-colors hover:bg-gray-200/70 hover:text-gray-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:text-gray-300 disabled:hover:bg-transparent"
            >
              <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m21.4 11.6-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8" />
              </svg>
            </button>
            <input
              ref={fileRef}
              type="file"
              hidden
              multiple
              accept={UPLOAD_ACCEPT}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (files.length) onAttach(files);
              }}
            />
          </>
        )}
        <textarea
          ref={inputRef}
          rows={1}
          className="block min-w-0 flex-1 resize-none self-center border-0 bg-transparent py-2 text-[1rem] leading-6 text-gray-700 placeholder:text-gray-500 focus:outline-none [scrollbar-width:thin]"
          value={value}
          placeholder={placeholder}
          aria-label="답변 입력"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            // Enter = 보내기, Shift+Enter = 줄바꿈(기본 동작). 한글 등 IME 조합 중의 Enter는 보내지 않는다 (조각 전송 방지)
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            trySend();
          }}
        />
        <button
          type="button"
          aria-label="보내기"
          onClick={trySend}
          disabled={over}
          className="inline-flex size-10 flex-none cursor-pointer items-center justify-center rounded-[10px] border-0 bg-brand-blue text-white transition-colors hover:bg-secondary-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:bg-gray-300"
        >
          <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 2 11 13" />
            <path d="M22 2 15 22l-4-9-9-4z" />
          </svg>
        </button>
      </div>

      {/* 상한 가까이 오면 글자 수, 넘으면 나눠 보내라는 안내 */}
      {showCount && maxLength !== undefined && (
        <p
          role={over ? "alert" : undefined}
          className={["mt-1.5 px-1 text-right text-[0.78rem] [word-break:keep-all]", over ? "text-red-500" : "text-gray-400"].join(" ")}
        >
          {over && `${maxLength.toLocaleString()}자가 넘으면 AI가 뒷부분을 읽지 못해요. 나눠서 보내 주세요. `}
          {len.toLocaleString()} / {maxLength.toLocaleString()}자
        </p>
      )}
    </div>
  );
}
