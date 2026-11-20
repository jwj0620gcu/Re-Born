"use client";

import { useEffect, useMemo, useState } from "react";
import StepShell from "./StepShell";
import ArrowButton from "@/components/ui/ArrowButton";
import { SOFT_BTN } from "@/components/ui/outlineButton";
import ScanMaskPreview from "./ScanMaskPreview";
import PdfMaskPreview, { type ScanBoxes } from "./PdfMaskPreview";
import { applyMasks, makeManualMasks, makeSpotMask, undoEdit, type ManualEdit, type Mask } from "@/lib/deid";

interface DeidStepProps {
  rawText: string;
  pdfFiles?: File[];
  /** 스캔본 — 분석하지 않고, 쪽 이미지에서 끌어서 가린다 */
  scanFiles?: File[];
  scanBoxes?: ScanBoxes;
  setScanBoxes?: (boxes: ScanBoxes) => void;
  masks: Mask[];
  setMasks: (masks: Mask[]) => void;
  onConfirm: (maskedText: string) => void;
  onBack: () => void;
}

/** ② 브라우저 내 비식별화 확인. 전송 전 사용자가 결과를 보고 추가로 가릴 수 있다. */
const NO_FILES: File[] = [];

export default function DeidStep({
  rawText,
  pdfFiles = NO_FILES,
  scanFiles = NO_FILES,
  scanBoxes,
  setScanBoxes,
  masks,
  setMasks,
  onConfirm,
  onBack,
}: DeidStepProps) {
  const [term, setTerm] = useState("");
  const [notFound, setNotFound] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  /** 직접 가린 것 되돌리기(Ctrl/Cmd+Z) 기록 — 이 화면을 떠나면 사라진다 */
  const [history, setHistory] = useState<ManualEdit[]>([]);
  // 미리보기는 글자 PDF + 스캔본을 한 뷰어에서 넘겨 본다 (배열을 고정해야 다시 불러오지 않는다)
  const previewFiles = useMemo(() => [...pdfFiles, ...scanFiles], [pdfFiles, scanFiles]);
  const hasPdf = previewFiles.length > 0;
  const scanOnly = scanFiles.length > 0 && !rawText;
  const masked = useMemo(() => applyMasks(rawText, masks), [rawText, masks]);

  // 사람이 읽는 라벨: 유형명(이름·연락처…), 같은 유형이 여럿이면 번호를 붙인다.
  const labelById = useMemo(() => {
    const total: Record<string, number> = {};
    masks.forEach((m) => (total[m.type] = (total[m.type] ?? 0) + 1));
    const seen: Record<string, number> = {};
    const map: Record<string, string> = {};
    masks.forEach((m) => {
      seen[m.type] = (seen[m.type] ?? 0) + 1;
      map[m.id] = total[m.type] > 1 ? `${m.type} ${seen[m.type]}` : m.type;
    });
    return map;
  }, [masks]);

  function toggle(id: string) {
    setMasks(masks.map((m) => (m.id === id ? { ...m, enabled: !m.enabled } : m)));
  }
  /** 입력 칸: 문서 전체에서 그 글자를 가린다 */
  function addManual() {
    const found = makeManualMasks(term, rawText).filter((m) => m.count > 0);
    if (!found.length) {
      // 못 찾은 항목을 목록에 넣으면 가려진 것처럼 보이므로 넣지 않고 알린다
      setNotFound(term.trim());
      return;
    }
    addMasks(found);
    setTerm("");
  }
  /** 직접 가린 것을 목록에 넣고 되돌리기 기록에 남긴다 (입력 칸·미리보기에서 고른 자리 공용) */
  function addMasks(found: Mask[]) {
    const added = found.filter((m, i) => !masks.some((x) => x.id === m.id) && found.findIndex((f) => f.id === m.id) === i);
    if (added.length) {
      setMasks([...masks, ...added]);
      setHistory((h) => [...h, { maskIds: added.map((m) => m.id) }]);
    }
    // 직접 추가한 항목은 바로 체크 표시
    setRevealed((prev) => new Set([...prev, ...found.map((m) => m.id)]));
    setNotFound(null);
  }

  // Ctrl/Cmd+Z: 직접 가린 것을 하나씩 되돌린다. 입력 칸에 커서가 있으면 브라우저 기본 되돌리기에 맡긴다
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const last = history.at(-1);
      if (!last) return;
      e.preventDefault();
      const out = undoEdit(last, masks, scanBoxes ?? new Map());
      setHistory(history.slice(0, -1));
      if (out.masks !== masks) setMasks(out.masks);
      if (out.boxes !== scanBoxes) setScanBoxes?.(out.boxes);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [history, masks, scanBoxes, setMasks, setScanBoxes]);

  // 스캔 애니메이션 → 목록 체크 동기화
  const onRunStart = () => setRevealed(new Set());
  const onReveal = (id: string) => setRevealed((prev) => new Set(prev).add(id));
  const onDone = () => setRevealed(new Set(masks.filter((m) => m.enabled).map((m) => m.id)));

  return (
    <StepShell
      current="deid"
      title={
        <>
          전송 전에 <strong>가릴 내용</strong>을 확인해 주세요
        </>
      }
      onBack={onBack}
      maxWidth={1080}
      arrowFooter
      footer={
        <ArrowButton direction="next" label={scanOnly ? "인터뷰 시작" : "분석하기"} onClick={() => onConfirm(masked)} />
      }
    >
      <div className="grid gap-12 md:grid-cols-[320px_1fr]">
        {/* 왼쪽: 마스킹 항목 */}
        <div className="flex flex-col gap-3">
          {scanFiles.length > 0 && (
            <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-[0.85rem] leading-relaxed text-amber-800">
              글자를 읽을 수 없는 스캔 문서예요. 쪽 이미지에서 개인정보를 끌어서 가려 주세요. 스캔 문서 내용은 분석되지 않으니, 다음 인터뷰에서 질문에 답하며 알려 주세요.
              {!scanOnly && " 함께 올린 글자 문서(PDF·HWP·HWPX·DOCX)만 분석해요."}
            </p>
          )}
          {!scanOnly && (
          <>
          <div className="flex items-center gap-2">
            <input
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                setNotFound(null);
              }}
              onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && addManual()}
              placeholder="더 가릴 항목 입력"
              className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-[0.88rem] text-gray-700 placeholder:text-gray-400 focus:border-brand-blue focus:outline-none"
            />
            <button
              type="button"
              onClick={() => addManual()}
              disabled={!term.trim()}
              className={SOFT_BTN}
            >
              추가
            </button>
          </div>
          {notFound && (
            <p role="status" className="-mt-1 px-1 text-[0.8rem] text-red-500">
              문서에서 ‘{notFound}’을(를) 찾지 못했어요. 문서에 적힌 그대로 입력하거나, 가릴 값 앞의 항목 이름(예: 생년월일)을 입력해 보세요.
            </p>
          )}

          {masks.length === 0 ? (
            <p className="rounded-lg bg-gray-50 px-3 py-4 text-center text-[0.85rem] text-gray-400">
              자동으로 찾은 항목이 없어요.
              <br />
              그래도 놓친 개인정보가 있을 수 있으니 문서를 확인하고, 있으면 직접 추가해 주세요.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {masks.map((m) => {
                const checked = m.enabled && revealed.has(m.id);
                return (
                  <li
                    key={m.id}
                    className={[
                      "group flex items-center gap-3 rounded-2xl border bg-white px-5 py-4 transition-colors duration-200",
                      checked ? "border-secondary-200" : m.enabled ? "border-gray-200" : "border-gray-100 opacity-70",
                    ].join(" ")}
                  >
                    {/* 라벨 (왼쪽) */}
                    <span
                      className={[
                        "min-w-0 flex-1 truncate text-[1rem] font-bold",
                        m.enabled ? "text-[#334155]" : "text-gray-400 line-through",
                      ].join(" ")}
                    >
                      {labelById[m.id]}
                      {m.count > 1 && <span className="ml-1.5 text-[0.76rem] font-medium text-gray-400">· {m.count}곳</span>}
                    </span>

                    {/* 유지/해제 (은은하게) */}
                    <button
                      type="button"
                      onClick={() => toggle(m.id)}
                      className={[
                        "flex-none cursor-pointer text-[0.78rem] font-medium transition-colors",
                        m.enabled
                          ? "text-red-400 hover:text-red-600"
                          : "text-brand-blue hover:text-secondary-700",
                      ].join(" ")}
                    >
                      {m.enabled ? "가리기 해제" : "다시 가리기"}
                    </button>

                    {/* 체크 원 (오른쪽) */}
                    <span
                      className={[
                        "flex size-7 flex-none items-center justify-center rounded-full transition-colors",
                        checked
                          ? "mask-pop bg-brand-blue text-white shadow-[0_4px_12px_-3px_rgb(37_99_235/0.6)]"
                          : m.enabled
                            ? "border-2 border-gray-200"
                            : "bg-gray-200",
                      ].join(" ")}
                    >
                      {checked && (
                        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
                          <path d="m20 6-11 11-5-5" />
                        </svg>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          </>
          )}
        </div>

        {/* 오른쪽: 전송될 문서 미리보기 (실제 PDF + 마스킹) */}
        <div className="flex min-h-[320px] flex-col">
          {hasPdf ? (
            <PdfMaskPreview
              files={previewFiles}
              scanFiles={scanFiles}
              boxes={scanBoxes}
              onBoxesChange={setScanBoxes}
              masks={masks}
              onRunStart={onRunStart}
              onReveal={onReveal}
              onDone={onDone}
              // 미리보기에서 고른 자리는 그 한 곳만 — rawText에서 못 찾으면 조용히 무시
              onPickSpots={(spots) => addMasks(spots.flatMap((p) => makeSpotMask(p.term, p.nth, rawText) ?? []))}
              onBoxAdd={(file, pageNo, box) => setHistory((h) => [...h, { file, pageNo, box }])}
            />
          ) : (
            <ScanMaskPreview rawText={rawText} masks={masks} onRunStart={onRunStart} onDone={onDone} />
          )}
        </div>
      </div>

      <style jsx>{`
        .mask-pop {
          animation: maskPop 0.42s cubic-bezier(0.34, 1.56, 0.64, 1) both;
        }
        @keyframes maskPop {
          0% {
            transform: scale(0.2);
            opacity: 0;
          }
          60% {
            transform: scale(1.25);
          }
          100% {
            transform: scale(1);
            opacity: 1;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .mask-pop {
            animation: none;
          }
        }
      `}</style>
    </StepShell>
  );
}
