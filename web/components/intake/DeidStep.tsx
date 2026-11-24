"use client";

import { useEffect, useMemo, useState } from "react";
import StepShell from "./StepShell";
import ArrowButton from "@/components/ui/ArrowButton";
import { SOFT_BTN } from "@/components/ui/outlineButton";
import ScanMaskPreview from "./ScanMaskPreview";
import PdfMaskPreview, { type ScanBox, type ScanBoxes } from "./PdfMaskPreview";
import { applyMasks, makeManualMasks, makeSpotMask, removeMask, undoEdit, type ManualEdit, type Mask } from "@/lib/deid";
import type { FileOcr } from "@/lib/ocr";

interface DeidStepProps {
  rawText: string;
  pdfFiles?: File[];
  /** 스캔본·사진 — 쪽 이미지에서 끌어서 가린다. OCR로 읽은 것은 pdfFiles에도 있다 */
  scanFiles?: File[];
  /** 업로드 때 OCR로 읽은 스캔본 쪽들 */
  ocrPages?: Map<File, FileOcr>;
  scanBoxes?: ScanBoxes;
  setScanBoxes?: (boxes: ScanBoxes) => void;
  masks: Mask[];
  setMasks: (masks: Mask[]) => void;
  onConfirm: (maskedText: string) => void;
  onBack: () => void;
}

/** ② 브라우저 내 비식별화 확인. 전송 전 사용자가 결과를 보고 추가로 가릴 수 있다. */
const NO_FILES: File[] = [];
const NO_OCR = new Map<File, FileOcr>();
/** × 눌렀을 때 항목이 미끄러지며 사라지는 시간(ms) — 아래 .mask-leave 애니메이션과 같게 */
const LEAVE_MS = 320;

export default function DeidStep({
  rawText,
  pdfFiles = NO_FILES,
  scanFiles = NO_FILES,
  ocrPages = NO_OCR,
  scanBoxes,
  setScanBoxes,
  masks,
  setMasks,
  onConfirm,
  onBack,
}: DeidStepProps) {
  const [term, setTerm] = useState("");
  const [notFound, setNotFound] = useState<string | null>(null);
  /** 미리보기에서 마우스로 고른 자리에 가릴 글자가 없었는지 */
  const [pickMissed, setPickMissed] = useState(false);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  /** 직접 가린 것 되돌리기(Ctrl/Cmd+Z) 기록 — 이 화면을 떠나면 사라진다 */
  const [history, setHistory] = useState<ManualEdit[]>([]);
  // 미리보기는 글자 문서 + 스캔본을 한 뷰어에서 넘겨 본다 (배열을 고정해야 다시 불러오지 않는다).
  // 글자가 있는 문서(OCR한 스캔본 포함)를 rawText 순서대로 먼저 — 그래야 쪽 글자의 등장 순서가 rawText와 맞는다
  const previewFiles = useMemo(() => [...pdfFiles, ...scanFiles.filter((f) => !pdfFiles.includes(f))], [pdfFiles, scanFiles]);
  // 스캔본·사진, 또는 글자 PDF에 섞인 이미지 쪽을 OCR로 읽음
  const ocrScan = ocrPages.size > 0;
  const plainScan = scanFiles.some((f) => !ocrPages.has(f));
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
      // 사용자가 직접 넣은 항목(입력칸·마우스)은 번호 대신 가린 내용으로 구분한다 (버튼 이름에도 쓴다)
      map[m.id] = m.source === "manual" ? `직접: ${m.original}` : total[m.type] > 1 ? `${m.type} ${seen[m.type]}` : m.type;
    });
    return map;
  }, [masks]);

  /** 체크 원을 눌러 가리기 해제 ↔ 다시 가리기. 다시 가리면 바로 파란 체크로 보인다 */
  function toggle(id: string) {
    setMasks(masks.map((m) => (m.id === id ? { ...m, enabled: !m.enabled } : m)));
    setRevealed((prev) => new Set(prev).add(id));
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
  /** 새로 넣을 마스킹만 (이미 있거나 겹치는 id는 빼고) */
  const newMasks = (found: Mask[]) => found.filter((m, i) => !masks.some((x) => x.id === m.id) && found.findIndex((f) => f.id === m.id) === i);
  /** 직접 가린 것을 목록에 넣고 되돌리기 기록에 남긴다 (입력 칸·미리보기에서 고른 자리 공용) */
  function addMasks(found: Mask[]) {
    const added = newMasks(found);
    if (added.length) {
      setMasks([...masks, ...added]);
      setHistory((h) => [...h, { maskIds: added.map((m) => m.id) }]);
    }
    // 직접 추가한 항목은 바로 체크 표시
    setRevealed((prev) => new Set([...prev, ...found.map((m) => m.id)]));
    setNotFound(null);
    setPickMissed(false);
  }
  /** 미리보기에서 마우스로 고른 자리: 그 한 곳만 가린다. 가릴 글자를 못 찾으면 조용히 넘기지 않고 알린다 */
  function pickSpots(spots: { term: string; nth: number }[]) {
    const found = spotMasks(spots);
    if (found.length) addMasks(found);
    else setPickMissed(true);
  }
  const spotMasks = (spots: { term: string; nth: number }[]) => spots.flatMap((p) => makeSpotMask(p.term, p.nth, rawText) ?? []);
  /** 스캔 쪽에 그린 상자: 상자를 남기고, 상자 아래 OCR 낱말은 그 자리 한 곳만 가린다. 되돌리기·×는 상자와 그 마스킹을 같이 지운다 */
  function addBox(file: File, pageNo: number, rect: ScanBox, spots: { term: string; nth: number }[]) {
    const found = spotMasks(spots);
    const added = newMasks(found);
    const box: ScanBox = added.length ? { ...rect, maskIds: added.map((m) => m.id) } : rect;
    const boxes = new Map(scanBoxes);
    const pages = boxes.get(file);
    boxes.set(file, { ...pages, [pageNo]: [...(pages?.[pageNo] ?? []), box] });
    setScanBoxes?.(boxes);
    if (added.length) setMasks([...masks, ...added]);
    setRevealed((prev) => new Set([...prev, ...found.map((m) => m.id)]));
    setHistory((h) => [...h, { file, pageNo, box }]);
  }
  /** 목록의 ×: 항목을 목록에서 지운다 (스캔 쪽 상자에 연결된 것이면 상자도 같이) */
  function remove(id: string) {
    const out = removeMask(id, masks, scanBoxes ?? new Map());
    setMasks(out.masks);
    if (out.boxes !== scanBoxes) setScanBoxes?.(out.boxes);
  }
  /** 사라지는 중인 항목 — 오른쪽으로 미끄러지며 사라진 뒤(LEAVE_MS) 실제로 지운다 */
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  function removeWithSlide(id: string) {
    if (leaving.has(id)) return;
    // 움직임 줄이기 설정이면 바로 지운다
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return remove(id);
    setLeaving((prev) => new Set(prev).add(id));
  }
  // 애니메이션이 끝나면 지운다 — 최신 masks로 지우도록 effect에서 한다(그사이 다른 항목이 바뀌어도 덮어쓰지 않게)
  useEffect(() => {
    if (!leaving.size) return;
    const t = setTimeout(() => {
      let out = { masks, boxes: scanBoxes ?? new Map<File, Record<number, ScanBox[]>>() };
      for (const id of leaving) out = removeMask(id, out.masks, out.boxes);
      setLeaving(new Set());
      setMasks(out.masks);
      if (out.boxes !== scanBoxes) setScanBoxes?.(out.boxes);
    }, LEAVE_MS);
    return () => clearTimeout(t);
  }, [leaving, masks, scanBoxes, setMasks, setScanBoxes]);
  function removeBox(file: File, pageNo: number, box: ScanBox) {
    const out = undoEdit({ file, pageNo, box }, masks, scanBoxes ?? new Map());
    if (out.masks !== masks) setMasks(out.masks);
    setScanBoxes?.(out.boxes);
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
          {ocrScan && (
            <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-[0.85rem] leading-relaxed text-amber-800 [word-break:keep-all]">
              {/* 뜻이 끊기지 않게 문장·구절 끝에서 줄을 바꾼다 */}
              스캔 문서·사진은 글자를 자동으로 읽었어요.
              <br />
              읽기가 틀리면 개인정보가 가려지지 않을 수 있으니,
              <br />
              쪽 이미지를 보며 빠진 곳을 끌어서 가려 주세요.
            </p>
          )}
          {plainScan && (
            <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-[0.85rem] leading-relaxed text-amber-800 [word-break:keep-all]">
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
            <p role="status" className="-mt-1 px-1 text-[0.8rem] text-red-500 [word-break:keep-all]">
              문서에서 ‘{notFound}’을(를) 찾지 못했어요. 문서에 적힌 그대로 입력하거나, 가릴 값 앞의 항목 이름(예: 생년월일)을 입력해 보세요.
            </p>
          )}

          {pickMissed && (
            <p role="status" className="-mt-1 px-1 text-[0.8rem] text-red-500 [word-break:keep-all]">
              마우스로 고른 자리에서 가릴 글자를 찾지 못했어요. 가릴 글자를 덮도록 조금 더 넓게 그려 보세요.
            </p>
          )}

          {masks.length === 0 ? (
            <p className="rounded-lg bg-gray-50 px-3 py-4 text-center text-[0.85rem] text-gray-400 [word-break:keep-all]">
              자동으로 찾은 항목이 없어요.
              <br />
              그래도 놓친 개인정보가 있을 수 있으니
              <br />
              문서를 확인하고, 있으면 직접 추가해 주세요.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {masks.map((m) => {
                const checked = m.enabled && revealed.has(m.id);
                return (
                  <li
                    key={m.id}
                    className={[
                      // 오른쪽 여백을 넓혀 체크 원과 오른쪽 위 ×가 겹치지 않게 (×가 없을 때도 같은 여백 — 체크를 풀 때 원이 움직이지 않게)
                      "group relative flex items-center gap-3 rounded-2xl border bg-white py-4 pl-5 pr-9 transition-colors duration-200",
                      checked ? "border-secondary-200" : m.enabled ? "border-gray-200" : "border-gray-100 opacity-70",
                      leaving.has(m.id) ? "mask-leave pointer-events-none" : "",
                    ].join(" ")}
                  >
                    {/* 라벨 (왼쪽) */}
                    <span
                      className={[
                        "min-w-0 flex-1 truncate text-[1rem] font-bold",
                        m.enabled ? "text-[#334155]" : "text-gray-400 line-through",
                      ].join(" ")}
                    >
                      {m.source === "manual" ? (
                        // 사용자가 직접 넣은 항목(입력칸·마우스)은 무엇을 가렸는지 함께 보여 준다 (이 목록은 화면에만 있고 밖으로 나가지 않는다)
                        <>
                          직접<span className="font-medium text-gray-500"> : {m.original}</span>
                        </>
                      ) : (
                        labelById[m.id]
                      )}
                      {m.count > 1 && <span className="ml-1.5 text-[0.76rem] font-medium text-gray-400">· {m.count}곳</span>}
                    </span>

                    {/* 오른쪽 위 ×: 가리기를 해제한 항목만 목록에서 지울 수 있다 (평소 회색, 마우스를 올리면 빨간색).
                        가려진 항목에는 두지 않는다 — 지우려면 먼저 체크를 풀어야 해서 실수로 지우는 일이 없다 */}
                    {!m.enabled && (
                    <button
                      type="button"
                      onClick={() => removeWithSlide(m.id)}
                      aria-label={`${labelById[m.id]} 목록에서 지우기`}
                      title="목록에서 지우기"
                      className="absolute right-2 top-1.5 flex size-5 cursor-pointer items-center justify-center rounded-full text-gray-400 transition-colors hover:text-red-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-red-500"
                    >
                      <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
                        <path d="M6 6l12 12M18 6 6 18" />
                      </svg>
                    </button>
                    )}

                    {/* 체크 원 (오른쪽) — 누르면 가리기 해제, 다시 누르면 다시 가리기 */}
                    <button
                      type="button"
                      onClick={() => toggle(m.id)}
                      aria-pressed={m.enabled}
                      aria-label={`${labelById[m.id]} ${m.enabled ? "가리기 해제" : "다시 가리기"}`}
                      title={m.enabled ? "누르면 가리기 해제" : "누르면 다시 가리기"}
                      className={[
                        "flex size-7 flex-none cursor-pointer items-center justify-center rounded-full transition-[colors,transform] hover:scale-110 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue",
                        checked
                          ? "mask-pop bg-brand-blue text-white shadow-[0_4px_12px_-3px_rgb(37_99_235/0.6)]"
                          : m.enabled
                            ? "border-2 border-gray-200"
                            : "bg-gray-200 hover:bg-gray-300",
                      ].join(" ")}
                    >
                      {checked && (
                        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                          <path d="m20 6-11 11-5-5" />
                        </svg>
                      )}
                    </button>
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
              ocrPages={ocrPages}
              boxes={scanBoxes}
              masks={masks}
              onRunStart={onRunStart}
              onReveal={onReveal}
              onDone={onDone}
              // 미리보기에서 고른 자리는 그 한 곳만 — 못 찾으면 목록 위에 알린다
              onPickSpots={pickSpots}
              onBoxAdd={addBox}
              onBoxRemove={removeBox}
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
        /* × 눌렀을 때: 오른쪽으로 미끄러지며 흐려진 뒤, 높이를 접어 아래 항목이 부드럽게 올라온다 (목록 간격 12px도 같이 접는다) */
        .mask-leave {
          overflow: hidden;
          animation: maskLeave ${LEAVE_MS}ms cubic-bezier(0.4, 0, 0.2, 1) forwards;
        }
        @keyframes maskLeave {
          /* 앞 절반은 높이를 그대로 두고 미끄러지기만, 뒤 절반에 높이를 접는다 (py-4 = 16px, 테두리 1px) */
          0% {
            transform: translateX(0);
            opacity: 1;
            max-height: 120px;
            padding-top: 16px;
            padding-bottom: 16px;
            border-width: 1px;
            margin-bottom: 0;
          }
          55% {
            transform: translateX(48px);
            opacity: 0;
            max-height: 120px;
            padding-top: 16px;
            padding-bottom: 16px;
            border-width: 1px;
            margin-bottom: 0;
          }
          100% {
            transform: translateX(48px);
            opacity: 0;
            max-height: 0;
            padding-top: 0;
            padding-bottom: 0;
            border-width: 0;
            margin-bottom: -12px;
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
