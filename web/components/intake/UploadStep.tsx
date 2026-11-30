"use client";

import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import StepShell from "./StepShell";
import { readFileText } from "@/lib/deid";
import { createOcr, type FileOcr, type Ocr } from "@/lib/ocr";
import ArrowButton from "@/components/ui/ArrowButton";
import { HEADLINE_ACCENT_ID, HEADLINE_LEAD_ID, pickHeadline, type Headline } from "@/lib/headline";


type HeadlineWindow = Window & { __coiHeadline?: Headline };

interface UploadStepProps {
  /** 올린 파일 목록 — 단계를 오가도 남도록 IntakeFlow가 보관한다 */
  items: UploadItem[];
  setItems: Dispatch<SetStateAction<UploadItem[]>>;
  /** 입력창에 적은 사건 개요 — 파일 목록처럼 IntakeFlow가 보관한다 */
  note: string;
  setNote: (note: string) => void;
  /**
   * text = 글자를 읽은 문서(OCR로 읽은 스캔본·사진 포함)를 올린 순서 그대로 잇고, 입력창에 적은 글을 맨 뒤에 붙인 것. files = 그 문서들. scanFiles = 스캔본·사진 전부(쪽 이미지에서 끌어서 가린다).
   * ocrPages = OCR로 읽은 스캔본의 쪽 글자·낱말 상자 — 미리보기가 다시 읽지 않고 그대로 쓴다
   */
  onText: (text: string, fileName: string, files: File[], scanFiles: File[], ocrPages: Map<File, FileOcr>) => void;
}

const MAX_BYTES = 25 * 1024 * 1024; // 25MB

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  status: "reading" | "ready" | "error";
  pct: number;
  text: string;
  file?: File;
  /** 스캔 PDF·사진 — pages가 없으면(OCR로도 못 읽음) 준비됨으로 두되 분석하지 않는다 */
  scan?: boolean;
  /** OCR로 읽은 쪽들 (스캔본은 모든 쪽, 글자 PDF에 섞인 이미지 쪽은 그 쪽만) */
  pages?: FileOcr;
  /** OCR 진행 — n/m쪽째 읽는 중 */
  ocrAt?: [number, number];
  reason?: string;
}

function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function FileBadge({ name }: { name: string }) {
  return (
    <span className="file-badge flex size-10 flex-none items-center justify-center rounded-[10px] text-[0.62rem] font-extrabold tracking-tight text-brand-blue">
      {(name.split(".").pop() ?? "").toUpperCase().slice(0, 4) || "FILE"}
    </span>
  );
}

/** 드롭존 안 알약 버튼 (흰 바탕 + 얇은 테두리) */
const PILL_BTN =
  "inline-flex cursor-pointer items-center gap-2 rounded-full border border-gray-300 bg-white px-5 py-2.5 text-[0.92rem] font-semibold text-[#0f1b3d] transition-colors hover:border-brand-blue hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue";

/**
 * ① 첫 화면. 위: 사건 개요를 직접 적는 입력창, 아래: 큰 파일 드롭존(주 경로).
 * PDF·HWP·HWPX·DOCX·JPG·PNG를 브라우저에서 읽고(스캔본·사진은 OCR), 적은 글과 파일에서 읽은 글은 모두 onText로 넘어가 같은 길(비식별 → 분석 → 인터뷰)을 탄다 —
 * 단, 파일 없이 글만 적으면 마스킹 없이 바로 인터뷰로 간다(IntakeFlow).
 */
export default function UploadStep({ items, setItems, note, setNote, onText }: UploadStepProps) {
  // 첫 로드: layout의 인라인 스크립트가 이미 고르고 화면에 채운 값을 이어받는다. 단계 이동으로 다시 들어오면 새로 고른다
  const [headline] = useState<Headline | null>(() => {
    if (typeof window === "undefined") return null;
    return (window as HeadlineWindow).__coiHeadline ?? pickHeadline();
  });
  const leadRef = useRef<HTMLSpanElement>(null);
  const [refill, setRefill] = useState(0);
  useEffect(() => {
    delete (window as HeadlineWindow).__coiHeadline;
    // 스크립트가 못 채웠으면(드문 경우) 제목 글자를 다시 그린다
    if (!leadRef.current?.textContent) setRefill(1);
  }, []);
  const [drag, setDrag] = useState(false);
  const pickRef = useRef<HTMLInputElement>(null);
  // 입력창은 글 길이만큼 늘어나다가 15줄(max-h)에서 멈추고, 그 뒤는 스크롤로 본다
  const noteRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = noteRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [note]);

  function patch(id: string, next: Partial<UploadItem>) {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...next } : it)));
  }

  async function addFiles(files: File[]) {
    // OCR worker는 이 묶음에 하나 — 스캔본·사진이 나올 때 처음 만들고, 다 읽으면 끝낸다
    const ocr = createOcr();
    try {
      await readAll(files, ocr);
    } finally {
      await ocr.end();
    }
  }

  async function readAll(files: File[], ocr: Ocr) {
    for (const file of files) {
      const id = `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      if (file.size > MAX_BYTES) {
        setItems((prev) => [
          ...prev,
          { id, name: file.name, size: file.size, status: "error", pct: 0, text: "", reason: "파일이 25MB를 넘어요. 용량을 줄이거나 나눠서 다시 올려 주세요." },
        ]);
        continue;
      }
      setItems((prev) => [...prev, { id, name: file.name, size: file.size, status: "reading", pct: 0, text: "", file }]);
      const res = await readFileText(file, (pct) => patch(id, { pct }), { ocr, onPage: (n, m) => patch(id, { ocrAt: [n, m] }) });
      if (res.supported) patch(id, { status: "ready", pct: 100, text: res.text, scan: res.scan, pages: res.pages, ocrAt: undefined });
      else patch(id, { status: "error", reason: res.reason ?? "이 파일을 읽지 못했어요. 글자를 선택할 수 있는 PDF·HWP·HWPX·DOCX인지 확인하고 다시 올려 주세요." });
    }
  }

  const ready = items.filter((i) => i.status === "ready");
  const reading = items.some((i) => i.status === "reading");
  const typed = note.trim();
  const canProceed = (ready.length > 0 || typed.length > 0) && !reading;

  function proceed() {
    if (!canProceed) return;
    const texts = ready.filter((i) => !i.scan || i.pages);
    // 적은 글은 맨 뒤에 — 비식별 미리보기가 "문서에서 n번째 등장"으로 자리를 세므로, 앞에 붙이면 파일 쪽 순번이 밀린다
    const text = [...texts.map((i) => i.text), typed].filter(Boolean).join("\n\n");
    const name = ready.length === 0 ? "직접 입력" : ready.length === 1 ? ready[0].name : `${ready.length}개 문서`;
    const filesOf = (list: UploadItem[]) => list.map((i) => i.file).filter((f): f is File => !!f);
    const ocrPages = new Map(ready.flatMap((i) => (i.file && i.pages ? [[i.file, i.pages] as const] : [])));
    onText(text, name, filesOf(texts), filesOf(ready.filter((i) => i.scan)), ocrPages);
  }

  return (
    <StepShell
      current="upload"
      hero
      align="center"
      maxWidth={860}
      title={null}
    >
      <h1 className="rise-in mb-8 min-h-[2.7em] text-center text-[clamp(1.45rem,3.2vw,2rem)] font-normal leading-[1.35] tracking-[-0.03em] text-[#0f1b3d] [word-break:keep-all]">
        {/* 서버가 그린 빈 글자를 인라인 스크립트가 먼저 채우므로, 글자 차이는 hydration 경고에서 제외한다 */}
        <span key={`lead-${refill}`} ref={leadRef} id={HEADLINE_LEAD_ID} suppressHydrationWarning>
          {headline ? `${headline.greeting} ${headline.lead}` : ""}
        </span>
        <br />
        <span
          key={`accent-${refill}`}
          id={HEADLINE_ACCENT_ID}
          suppressHydrationWarning
          className="bg-linear-to-r from-brand-blue to-[#22b4f0] bg-clip-text font-medium text-transparent"
        >
          {headline ? headline.accent : ""}
        </span>
      </h1>
      <div className="mx-auto flex w-full flex-col gap-5 text-left">
        {/* 입력창 — 사건 개요를 직접 적는 길 */}
        <div className="rise-in [--rise-delay:90ms] rounded-[1.75rem] border-[1.5px] border-brand-blue bg-white px-5 pb-3 pt-4 shadow-[0_10px_40px_-18px_rgb(37_99_235/0.35)] transition-shadow focus-within:shadow-[0_0_0_4px_rgb(37_99_235/0.12)]">
          <textarea
            ref={noteRef}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              // 한글 조합 중 Enter는 글자 확정이므로 넘기지 않는다
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                proceed();
              }
            }}
            rows={2}
            aria-label="사건 개요"
            placeholder="사건을 한두 문장으로 적어주세요 (예: 출신국, 박해 사유, 겪은 일)"
            className="block max-h-[calc(1.625em*15)] w-full resize-none overflow-y-auto bg-transparent text-[1rem] leading-relaxed text-[#0f1b3d] [word-break:keep-all] placeholder:text-gray-400 focus:outline-none"
          />
          <div className="mt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={proceed}
              disabled={!canProceed}
              aria-label="다음 단계로"
              title={reading ? "파일 읽는 중" : "다음 단계로"}
              className="flex size-10 flex-none cursor-pointer items-center justify-center rounded-full bg-brand-blue text-white transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-400 disabled:hover:scale-100"
            >
              <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12h14m0 0-6-6m6 6-6 6" />
              </svg>
            </button>
          </div>
        </div>

        {/* 드롭존 — 주 경로 */}
        <div
          className={[
            "rise-in [--rise-delay:180ms] flex min-h-[240px] flex-col items-center justify-center gap-6 rounded-[1.75rem] border-[1.5px] border-dashed px-4 py-8 sm:min-h-[300px] sm:px-6 sm:py-10 text-center transition-colors duration-200",
            drag ? "border-brand-blue bg-secondary-50" : "border-gray-300 bg-[#f6f8fb]",
          ].join(" ")}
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
            addFiles(Array.from(e.dataTransfer.files));
          }}
        >
          <div>
            <p className="text-[clamp(1.25rem,2.6vw,1.6rem)] font-medium tracking-[-0.02em] text-[#0f1b3d]">
              {/* 손가락으로 쓰는 기기에서는 끌어다 놓을 수 없으므로 올리기로 안내한다 */}
              <span className="pointer-coarse:hidden">또는 파일을 끌어다 놓으세요</span>
              <span className="hidden pointer-coarse:inline">또는 파일을 올려 주세요</span>
            </p>
            {/* 좁은 화면: 자료 종류와 파일 형식을 두 줄로 나눠 가운뎃점이 줄 끝에 홀로 남지 않게 */}
            <p className="mt-2 text-[0.9rem] text-gray-500 [word-break:keep-all]">
              <span className="block sm:inline">사건 경위서, 상담 기록, 기존 서면</span>
              <span className="hidden sm:inline"> · </span>
              <span className="block sm:inline">PDF·HWP·HWPX·DOCX·JPG·PNG · 최대 25MB</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button type="button" onClick={() => pickRef.current?.click()} className={PILL_BTN}>
              <svg className="size-[18px] flex-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 16V5m0 0-4 4m4-4 4 4" />
                <path d="M5 19h14" />
              </svg>
              파일 올리기
            </button>
          </div>

          {/* 파일 리스트 */}
          {items.length > 0 && (
            <ul className="flex w-full max-w-[560px] flex-col gap-2.5 text-left">
              {items.map((it) => {
                const err = it.status === "error";
                return (
                  <li
                    key={it.id}
                    className={[
                      "file-card flex items-center gap-3 rounded-2xl border px-3.5 py-3",
                      "border-gray-200/80",
                    ].join(" ")}
                  >
                    <FileBadge name={it.name} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[0.9rem] font-semibold text-[#0f1b3d]">{it.name}</p>
                      {err ? (
                        // 오류: 빨간 느낌표 + 검은 글씨 — 카드는 그대로 두고 아이콘만 색을 쓴다
                        <p className="mt-0.5 flex items-start gap-1.5 text-[0.8rem] font-medium text-[#0f1b3d] [word-break:keep-all]">
                          <svg className="mt-[2px] size-3.5 flex-none text-red-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                            <circle cx="12" cy="12" r="9" />
                            <path d="M12 7.5v5.5M12 16.5h.01" />
                          </svg>
                          {it.reason}
                        </p>
                      ) : (
                        <p className={["truncate text-[0.78rem]", it.status === "ready" ? "text-[#0f1b3d]" : "text-gray-500"].join(" ")}>
                          {it.status === "reading"
                            ? it.ocrAt
                              ? `글자 읽는 중 · ${it.ocrAt[0]}/${it.ocrAt[1]}쪽`
                              : `${fmtSize(it.size)} · ${it.pct}% 읽는 중`
                            : `${fmtSize(it.size)} · 다 읽었어요!`}
                        </p>
                      )}
                    </div>
                    {it.status === "reading" ? (
                      <svg className="size-5 flex-none animate-spin text-brand-blue" viewBox="0 0 24 24" fill="none">
                        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" />
                        <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                      </svg>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setItems((prev) => prev.filter((x) => x.id !== it.id))}
                      className="flex size-7 flex-none cursor-pointer items-center justify-center rounded-full text-[1.05rem] leading-none text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-2 focus-visible:outline-brand-blue"
                      aria-label="제거"
                    >
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {/* 개인정보 안내 — 버튼처럼 보이지 않게 테두리·배경 없이 작은 글씨 한 줄 */}
          <p className="inline-flex items-center gap-1.5 text-[0.78rem] font-medium text-gray-500 [word-break:keep-all]">
            <svg className="size-3.5 flex-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="5" y="11" width="14" height="9" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            모든 파일은 서버에 보내기 전에 개인정보를 마스킹합니다
          </p>
          {/* OCRia-nano-1 라이선스의 출처 표시 — 스캔본 글자는 이 기기 안에서 OCRia로 읽는다(public/ocr/NOTICE) */}
          <p className="-mt-1 text-[0.72rem] text-gray-400 [word-break:keep-all]">
            스캔본 글자 인식:{" "}
            <a href="https://huggingface.co/llamaindex/OCRia-nano-1" target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
              OCRia-nano-1 (LlamaIndex)
            </a>{" "}
            ·{" "}
            <a href="/ocr/ocria/LICENSE" target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
              라이선스
            </a>
          </p>
        </div>

        <input
          ref={pickRef}
          type="file"
          hidden
          multiple
          accept=".pdf,application/pdf,.hwp,.hwpx,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.jpg,.jpeg,.png,image/jpeg,image/png"
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />

        {/* 다음 단계 — 파일을 올렸을 때만 */}
        {items.length > 0 && (
          <div className="flex justify-end">
            <ArrowButton direction="next" label={reading ? "파일 읽는 중" : "다음"} onClick={proceed} disabled={!canProceed} />
          </div>
        )}
      </div>
    </StepShell>
  );
}
