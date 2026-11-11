"use client";

import { useRef, useState } from "react";
import FilePill from "./FilePill";

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  onSend: (value: string) => void;
  accept?: string;
}

interface Attached {
  id: number;
  name: string;
}

/** 답변 입력 + 파일 첨부(클릭·드래그&드롭). 들어온 파일은 '비식별 대기'로만 표시하고 업로드하지 않는다. */
export default function Composer({
  value,
  onChange,
  placeholder,
  onSend,
  accept = ".pdf,.txt,.md,.hwp,.docx",
}: ComposerProps) {
  const [files, setFiles] = useState<Attached[]>([]);
  const [drag, setDrag] = useState(false);
  const pickRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(0);

  function addFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    const added = Array.from(list).map((f) => ({ id: nextId.current++, name: f.name }));
    setFiles((prev) => [...prev, ...added]);
  }

  const composerClass = [
    "relative flex items-center gap-2 rounded-[14px] border py-2 pl-[1.1rem] pr-2 transition-[border-color,box-shadow,background] duration-150",
    "focus-within:border-secondary-500 focus-within:shadow-[0_0_0_3px_rgb(59_130_246/0.12)]",
    drag
      ? "border-dashed border-secondary-600 bg-secondary-50"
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
        <input
          className="min-w-0 flex-1 border-0 bg-transparent py-[0.65rem] text-[1.02rem] text-gray-700 placeholder:text-gray-500 focus:outline-none"
          type="text"
          value={value}
          placeholder={placeholder}
          aria-label="답변 입력"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            // 한글 등 IME 조합 중의 Enter는 전송하지 않는다 (조각 전송 방지)
            if (e.key === "Enter" && !e.nativeEvent.isComposing) onSend(value);
          }}
        />
        <button
          type="button"
          aria-label="파일 첨부"
          onClick={() => pickRef.current?.click()}
          className="inline-flex size-10 flex-none cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-gray-500 hover:bg-gray-500/10 hover:text-gray-700"
        >
          <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21.4 11.05 12.25 20.2a5 5 0 0 1-7.07-7.07l9.19-9.19a3.33 3.33 0 0 1 4.71 4.71l-9.2 9.19a1.67 1.67 0 0 1-2.36-2.36l8.49-8.48" />
          </svg>
        </button>
        <button
          type="button"
          aria-label="보내기"
          onClick={() => onSend(value)}
          className="inline-flex size-11 flex-none cursor-pointer items-center justify-center rounded-[11px] border-0 bg-secondary-600 text-white transition-colors hover:bg-secondary-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary-600"
        >
          <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 2 11 13" />
            <path d="M22 2 15 22l-4-9-9-4z" />
          </svg>
        </button>
      </div>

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
