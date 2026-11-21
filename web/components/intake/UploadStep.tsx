"use client";

import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import StepShell from "./StepShell";
import { readFileText } from "@/lib/deid";
import { createOcr, type FileOcr, type Ocr } from "@/lib/ocr";
import ArrowButton from "@/components/ui/ArrowButton";
import { OUTLINE_BTN } from "@/components/ui/outlineButton";


interface UploadStepProps {
  /** 올린 파일 목록 — 단계를 오가도 남도록 IntakeFlow가 보관한다 */
  items: UploadItem[];
  setItems: Dispatch<SetStateAction<UploadItem[]>>;
  /**
   * text·files = 글자를 읽은 문서(OCR로 읽은 스캔본·사진 포함), 올린 순서 그대로. scanFiles = 스캔본·사진 전부(쪽 이미지에서 끌어서 가린다).
   * ocrPages = OCR로 읽은 스캔본의 쪽 글자·낱말 상자 — 미리보기가 다시 읽지 않고 그대로 쓴다
   */
  onText: (text: string, fileName: string, files: File[], scanFiles: File[], ocrPages: Map<File, FileOcr>) => void;
  onSkip: () => void;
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
    <span className="flex size-9 flex-none items-center justify-center rounded-lg bg-secondary-50 text-[0.62rem] font-extrabold tracking-tight text-brand-blue">
      {(name.split(".").pop() ?? "").toUpperCase().slice(0, 4) || "FILE"}
    </span>
  );
}

/** ① 파일 업로드(메인). PDF·HWP·HWPX·DOCX·JPG·PNG를 브라우저에서 읽어(스캔본·사진은 OCR) 리스트로 보여주고, 다 읽으면 '다음'으로 넘어간다. */
export default function UploadStep({ items, setItems, onText, onSkip }: UploadStepProps) {
  const [drag, setDrag] = useState(false);
  const pickRef = useRef<HTMLInputElement>(null);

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
  const canProceed = ready.length > 0 && !reading;

  function proceed() {
    if (!canProceed) return;
    const texts = ready.filter((i) => !i.scan || i.pages);
    const text = texts.map((i) => i.text).join("\n\n");
    const name = ready.length === 1 ? ready[0].name : `${ready.length}개 문서`;
    const filesOf = (list: UploadItem[]) => list.map((i) => i.file).filter((f): f is File => !!f);
    const ocrPages = new Map(ready.flatMap((i) => (i.file && i.pages ? [[i.file, i.pages] as const] : [])));
    onText(text, name, filesOf(texts), filesOf(ready.filter((i) => i.scan)), ocrPages);
  }

  return (
    <StepShell
      current="upload"
      hero
      align="center"
      maxWidth={640}
      title={
        <>
          COI 조사에 도움이 되는
          <br />
          <strong>파일을 보내주세요!</strong>
        </>
      }
      subtitle="사건 경위서, 상담 기록, 기존 서면 등을 올려 주세요. 개인정보는 먼저 가린 뒤에 정리하고, 부족한 내용은 질문으로 이어서 채워요."
    >
      <div className="mx-auto flex w-full max-w-[540px] flex-col gap-4 text-left">
        {/* 드롭존 */}
        <div
          className={[
            "overflow-hidden rounded-2xl border bg-white transition-all duration-200",
            drag
              ? "border-brand-blue shadow-[0_12px_40px_-12px_rgb(37_99_235/0.35)]"
              : "border-secondary-200 shadow-[0_10px_40px_-18px_rgb(15_27_61/0.18)]",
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
          <div
            role="button"
            tabIndex={0}
            onClick={() => pickRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") pickRef.current?.click();
            }}
            className={[
              "flex cursor-pointer flex-col items-center justify-center gap-3 px-8 py-12 text-center transition-colors",
              drag ? "bg-secondary-50" : "hover:bg-secondary-50/40",
            ].join(" ")}
          >
            <span className="flex size-12 items-center justify-center rounded-xl bg-secondary-50 text-brand-blue">
              <svg className="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 16V8m0 0-3 3m3-3 3 3" />
                <path d="M20 16.5A4.5 4.5 0 0 0 17.5 8h-1.3A7 7 0 1 0 4 14.9" />
              </svg>
            </span>
            <p className="text-[1rem] font-bold text-[#0f1b3d]">
              <span className="text-brand-blue">클릭해서 올리기</span> 또는 끌어다 놓기
            </p>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-gray-100 bg-gray-50 px-4 py-2.5 text-[0.78rem] font-medium text-gray-500">
            <span>지원 형식: PDF·HWP·HWPX·DOCX·JPG·PNG</span>
            <span>최대 크기: 25MB</span>
          </div>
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

        {/* 파일 리스트 */}
        {items.length > 0 && (
          <ul className="flex flex-col gap-2">
            {items.map((it) => {
              const err = it.status === "error";
              return (
                <li
                  key={it.id}
                  className={[
                    "flex items-center gap-3 rounded-xl border px-3 py-2.5",
                    err ? "border-amber-200 bg-amber-50" : "border-gray-200 bg-white",
                  ].join(" ")}
                >
                  <FileBadge name={it.name} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[0.9rem] font-semibold text-[#0f1b3d]">{it.name}</p>
                    <p className={["text-[0.78rem]", err ? "text-amber-700" : it.scan ? "text-gray-500" : "truncate text-gray-500"].join(" ")}>
                      {err
                        ? it.reason
                        : it.status === "reading"
                          ? it.ocrAt
                            ? `글자 읽는 중 · ${it.ocrAt[0]}/${it.ocrAt[1]}쪽`
                            : `${fmtSize(it.size)} · ${it.pct}% 읽는 중`
                          : it.scan
                            ? it.pages
                              ? "스캔 문서예요 · 글자를 자동으로 읽었어요(틀릴 수 있어요)"
                              : "스캔 문서예요 · 다음 화면에서 개인정보를 직접 가려 주세요"
                            : it.pages
                              ? "일부 쪽은 스캔이라 글자를 자동으로 읽었어요(틀릴 수 있어요)"
                              : `${fmtSize(it.size)} · 준비됨`}
                    </p>
                  </div>
                  {it.status === "reading" ? (
                    <svg className="size-5 flex-none animate-spin text-brand-blue" viewBox="0 0 24 24" fill="none">
                      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" />
                      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                    </svg>
                  ) : it.status === "ready" ? (
                    <svg className="size-5 flex-none text-brand-blue" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m20 6-11 11-5-5" />
                    </svg>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setItems((prev) => prev.filter((x) => x.id !== it.id))}
                    className="flex-none cursor-pointer rounded-md px-1 text-gray-300 hover:text-gray-600"
                    aria-label="제거"
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {/* 개인정보 안내 — 짧고 정직하게 */}
        <p className="inline-flex items-center justify-center gap-2 text-center text-[0.84rem] font-medium text-brand-blue">
          <svg className="size-4 flex-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
          </svg>
          서버·AI로 보내기 전에 브라우저에서 개인정보를 마스킹합니다
        </p>

        {/* 파일 없이 시작 — 업로드 대신 고를 수 있는 두 번째 길 */}
        <div className="flex flex-col items-center gap-3">
          <div aria-hidden="true" className="flex w-full max-w-[280px] items-center gap-3 text-[0.78rem] font-medium text-gray-400">
            <span className="h-px flex-1 bg-gray-200" />
            또는
            <span className="h-px flex-1 bg-gray-200" />
          </div>
          {/* 이 줄에 "다음 단계"도 둔다 → 두 버튼의 높이(가로 정렬)가 항상 같다 */}
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onSkip}
              // 파일을 올리면 주요 버튼은 "다음" → 이 버튼은 흰 바탕·파란 테두리의 보조 버튼으로 물러난다
              className={
                items.length > 0
                  ? "group inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border-[1.5px] border-brand-blue bg-white px-5 py-3 text-[0.95rem] font-bold text-brand-blue transition-colors hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
                  : `group ${OUTLINE_BTN}`
              }
            >
              <svg className="size-[18px] flex-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.6A8 8 0 1 1 21 12Z" />
              </svg>
              파일 없이 인터뷰 시작하기
              <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">→</span>
            </button>
            {/* 다음 단계 — 넓은 화면: 가로 위치는 상단 "3 분석" 원과 세로 정렬(원 44px + 선 24px, 버튼 폭 152px 기준).
                top을 주지 않아 세로 위치는 이 줄을 그대로 따른다 */}
            {items.length > 0 && (
              <ArrowButton
                direction="next"
                label={reading ? "파일 읽는 중" : "다음"}
                onClick={proceed}
                disabled={!canProceed}
                className="lg:absolute lg:right-[calc(clamp(1rem,4vw,2.5rem)+82px)]"
              />
            )}
          </div>
        </div>
      </div>

    </StepShell>
  );
}
