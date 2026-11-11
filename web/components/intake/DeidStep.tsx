"use client";

import { useMemo, useState } from "react";
import StepShell from "./StepShell";
import Button from "@/components/ui/Button";
import ScanMaskPreview from "./ScanMaskPreview";
import PdfMaskPreview from "./PdfMaskPreview";
import { applyMasks, makeManualMask, type Mask } from "@/lib/deid";

interface DeidStepProps {
  rawText: string;
  pdfFiles?: File[];
  masks: Mask[];
  setMasks: (masks: Mask[]) => void;
  onConfirm: (maskedText: string) => void;
  onBack: () => void;
}

/** ② 브라우저 내 비식별화 확인. 전송 전 사용자가 결과를 보고 추가로 가릴 수 있다. */
export default function DeidStep({ rawText, pdfFiles = [], masks, setMasks, onConfirm, onBack }: DeidStepProps) {
  const [term, setTerm] = useState("");
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const hasPdf = pdfFiles.length > 0;
  const masked = useMemo(() => applyMasks(rawText, masks), [rawText, masks]);
  const activeCount = masks.filter((m) => m.enabled).length;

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
  function addManual() {
    const m = makeManualMask(term, rawText);
    if (!m) return;
    if (!masks.some((x) => x.id === m.id)) setMasks([...masks, m]);
    // 직접 추가한 항목은 바로 체크 표시
    setRevealed((prev) => new Set(prev).add(m.id));
    setTerm("");
  }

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
      footer={
        <Button size="lg" onClick={() => onConfirm(masked)}>
          확인하고 분석하기 ({activeCount}곳 가림) →
        </Button>
      }
    >
      <div className="grid gap-12 md:grid-cols-[320px_1fr]">
        {/* 왼쪽: 마스킹 항목 */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <input
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addManual()}
              placeholder="더 가릴 항목 입력"
              className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-[0.88rem] text-gray-700 placeholder:text-gray-400 focus:border-secondary-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={addManual}
              disabled={!term.trim()}
              className="flex-none cursor-pointer rounded-lg bg-gray-800 px-3 py-2 text-[0.85rem] font-medium text-white hover:bg-gray-700 disabled:opacity-40"
            >
              추가
            </button>
          </div>

          {masks.length === 0 ? (
            <p className="rounded-lg bg-gray-50 px-3 py-4 text-center text-[0.85rem] text-gray-400">
              자동으로 탐지된 항목이 없습니다. 가릴 내용이 있으면 직접 추가하세요.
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
                          : "text-secondary-600 hover:text-secondary-700",
                      ].join(" ")}
                    >
                      {m.enabled ? "해제" : "다시 가리기"}
                    </button>

                    {/* 체크 원 (오른쪽) */}
                    <span
                      className={[
                        "flex size-7 flex-none items-center justify-center rounded-full transition-colors",
                        checked
                          ? "mask-pop bg-secondary-600 text-white shadow-[0_4px_12px_-3px_rgb(37_99_235/0.6)]"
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
        </div>

        {/* 오른쪽: 전송될 문서 미리보기 (실제 PDF + 마스킹) */}
        <div className="flex min-h-[320px] flex-col">
          {hasPdf ? (
            <PdfMaskPreview files={pdfFiles} masks={masks} onRunStart={onRunStart} onReveal={onReveal} onDone={onDone} />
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
