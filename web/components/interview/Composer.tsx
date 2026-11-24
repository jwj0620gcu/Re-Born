"use client";

import { useLayoutEffect, useRef, useState } from "react";
import FilePill from "./FilePill";

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  onSend: (value: string) => void;
  accept?: string;
  /** 한 번에 보낼 수 있는 글자 수. 넘으면 보내지 않고 나눠 보내라고 안내한다(AI는 넘는 부분을 읽지 못한다) */
  maxLength?: number;
}

/** 글자 수가 상한의 이 비율을 넘으면 남은 글자 수를 보여 준다 */
const COUNT_FROM = 0.8;

/** 입력칸이 늘어날 수 있는 최대 높이(px) — 6줄쯤(줄 높이 24px × 6 + 위아래 여백 16px). 넘으면 칸 안에서 스크롤 */
const MAX_INPUT_PX = 160;

interface Attached {
  id: number;
  name: string;
}

/**
 * 답변 입력 + 파일 첨부(클릭·드래그&드롭). 들어온 파일은 '비식별 대기'로만 표시하고 업로드하지 않는다.
 * 입력칸은 여러 줄: Enter = 보내기, Shift+Enter = 줄바꿈. 글이 길어지면 아래로 늘어나고(최대 MAX_INPUT_PX) 그 뒤로는 칸 안에서 스크롤.
 */
export default function Composer({
  value,
  onChange,
  placeholder,
  onSend,
  accept = ".pdf,.txt,.md,.hwp,.docx",
  maxLength,
}: ComposerProps) {
  const len = value.trim().length;
  const over = maxLength !== undefined && len > maxLength;
  const showCount = maxLength !== undefined && len > maxLength * COUNT_FROM;
  // 상한을 넘으면 보내지 않는다 — 넘는 부분이 조용히 잘려 AI에 안 가는 일이 없게
  const trySend = () => {
    if (!over) onSend(value);
  };
  const [files, setFiles] = useState<Attached[]>([]);
  const [drag, setDrag] = useState(false);
  const pickRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const nextId = useRef(0);

  // 내용에 맞춰 입력칸 높이를 맞춘다 (붙여 넣기·보낸 뒤 비우기 포함). 그리기 전에 재야 깜빡이지 않는다
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT_PX)}px`;
    el.style.overflowY = el.scrollHeight > MAX_INPUT_PX ? "auto" : "hidden";
  }, [value]);

  function addFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    const added = Array.from(list).map((f) => ({ id: nextId.current++, name: f.name }));
    setFiles((prev) => [...prev, ...added]);
  }

  const composerClass = [
    // 한 줄일 때 높이 50px = 위아래 여백 4px×2 + 내용 40px + 테두리 1px×2 (단계 이동 버튼과 같은 높이).
    // 여러 줄이면 늘어나고, 첨부·보내기 버튼은 아래 줄에 붙어 있다(items-end)
    "relative flex min-h-[50px] items-end gap-2 rounded-[14px] border py-1 pl-[1.1rem] pr-1 transition-[border-color,box-shadow,background] duration-150",
    "focus-within:border-brand-blue focus-within:shadow-[0_0_0_3px_rgb(37_99_235/0.12)]",
    drag
      ? "border-dashed border-brand-blue bg-secondary-50"
      : "border-gray-200 bg-gray-100/80",
  ].join(" ");

  return (
    <div>
      <div
        className={composerClass}
        onDragEnter={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setDrag(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          addFiles(e.dataTransfer.files);
        }}
      >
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
          aria-label="파일 첨부"
          onClick={() => pickRef.current?.click()}
          className="inline-flex size-9 flex-none cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-gray-500 hover:bg-gray-500/10 hover:text-gray-700"
        >
          <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21.4 11.05 12.25 20.2a5 5 0 0 1-7.07-7.07l9.19-9.19a3.33 3.33 0 0 1 4.71 4.71l-9.2 9.19a1.67 1.67 0 0 1-2.36-2.36l8.49-8.48" />
          </svg>
        </button>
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

      <input
        ref={pickRef}
        type="file"
        multiple
        hidden
        accept={accept}
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {files.length > 0 && (
        <ul className="mt-[0.7rem] flex list-none flex-wrap gap-2" aria-live="polite">
          {files.map((f) => (
            <FilePill
              key={f.id}
              name={f.name}
              onRemove={() => setFiles((prev) => prev.filter((x) => x.id !== f.id))}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
