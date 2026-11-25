"use client";

import { useEffect, useState } from "react";
import StepShell from "./StepShell";
import ArrowButton from "@/components/ui/ArrowButton";
import type { Extracted, Mask } from "@/lib/deid";
import { analyzeDocument, type AnalysisSource } from "@/lib/analyzeApi";

interface AnalyzeStepProps {
  maskedText: string;
  /** 비식별 화면의 마스킹 — AI로 보내기 전에 한 번 더 가릴 때 쓴다 */
  masks: readonly Mask[];
  maskCount: number;
  /** 같은 가린 글을 이미 분석했으면 그 결과 — AI를 다시 부르지 않는다 */
  previous?: Analysis | null;
  onDone: (analysis: Analysis) => void;
  onBack?: () => void;
}

export interface Analysis {
  extracted: Extracted;
  source: AnalysisSource;
}

interface Line {
  running: string;
  done: string;
  /** 처리는 끝났지만 문서에서 찾지 못해 사용자 확인이 필요함 — 체크 대신 느낌표 */
  warn?: boolean;
}

/** 줄이 하나씩 공개되는 간격 */
const REVEAL_MS = 650;
/** AI 결과 없이도 공개할 수 있는 줄 수 (문서 읽기·비식별 확인) */
const PRE_LINES = 2;

/**
 * ③ 분석 진행 표시. 스피너 → 체크.
 * 가린 자료를 AI가 읽고 사건 정보를 뽑는다(analyzeDocument — AI를 못 쓰면 규칙 추출).
 * 앞의 두 줄은 바로 공개하고, 나머지 줄은 분석이 '실제로' 끝난 뒤 그 결과를 순서대로 공개한다.
 * 체크 = 해당 처리가 끝났다는 의미일 뿐, 진술의 사실 여부 검증이 아니다.
 */
export default function AnalyzeStep({ maskedText, masks, maskCount, previous = null, onDone, onBack }: AnalyzeStepProps) {
  const [analysis, setAnalysis] = useState<Analysis | null>(previous);
  const [visible, setVisible] = useState(0); // 공개된 줄 수
  const extracted = analysis?.extracted ?? null;

  const need = (label: string) => extracted?.needsConfirm.some((n) => n.includes(label)) ?? false;

  const lines: Line[] = [
    { running: "문서 내용 읽는 중", done: `문서 내용 확인 완료 (${maskedText.trim().length.toLocaleString()}자)` },
    { running: "비식별 적용 확인 중", done: `자동 비식별 적용 (${maskCount}곳 가림)` },
    {
      running: "출신 국가 확인 중",
      done: extracted?.country ? `출신 국가: ${extracted.country}${extracted.region ? ` · ${extracted.region}` : ""}` : "출신 국가: 확인 필요",
      warn: !extracted?.country,
    },
    {
      running: "사건 경위 정리 중",
      done: extracted?.events.length ? `주요 사건 ${extracted.events.length}건 정리 완료` : "주요 사건: 확인 필요",
      warn: !extracted?.events.length,
    },
    {
      running: "조사 쟁점 정리 중",
      done: extracted?.issues.length
        ? `COI 조사 쟁점 후보 ${extracted.issues.length}개 정리 완료`
        : need("위험")
          ? "조사 쟁점: 확인 필요"
          : "조사 쟁점 후보 정리 완료",
      warn: !extracted?.issues.length && need("위험"),
    },
  ];

  // 분석은 화면에 들어올 때 한 번. 화면을 떠나면 요청을 끊는다
  useEffect(() => {
    if (previous) return;
    const ctrl = new AbortController();
    analyzeDocument(maskedText, masks, ctrl.signal).then((r) => {
      if (!ctrl.signal.aborted) setAnalysis(r);
    });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 한 줄씩 공개한다. 분석 결과가 필요한 줄은 결과가 온 뒤에만 (그동안 그 줄은 스피너로 남는다)
  useEffect(() => {
    if (visible >= lines.length || (visible >= PRE_LINES && !analysis)) return;
    const t = setTimeout(() => setVisible((v) => v + 1), REVEAL_MS);
    return () => clearTimeout(t);
  }, [visible, analysis, lines.length]);

  const allDone = visible >= lines.length;

  return (
    <StepShell
      current="analyze"
      title={<span className="font-semibold text-[#191f28]">{allDone ? "보내주신 자료를 다 읽었어요" : "보내주신 자료를 읽고 있어요"}</span>}
      subtitle={
        allDone
          ? analysis?.source === "rules"
            ? "AI에 연결하지 못해 간단한 규칙으로 정리했어요. 다음 단계에서 꼭 확인해 주세요."
            : "정리한 사건 정보를 다음 단계에서 확인해 주세요."
          : "문서를 읽고 조사에 필요한 정보를 정리하는 중입니다."
      }
      maxWidth={640}
      arrowFooter
      onBack={onBack}
      backPosition="footer"
      footer={
        allDone && analysis ? (
          <ArrowButton direction="next" label="사건 정보 요약 보기" onClick={() => onDone(analysis)} />
        ) : undefined
      }
    >
      <ul className="flex flex-col gap-2.5">
        {lines.map((line, i) => {
          if (i > visible) return null;
          const done = i < visible;
          return (
            <li
              key={i}
              className="raised-card flex items-center gap-3 rounded-2xl border border-gray-200/80 px-4 py-3.5 text-[0.95rem] motion-safe:animate-[fadeIn_0.3s_ease]"
            >
              {done && line.warn ? (
                <svg className="size-5 flex-none text-amber-500 motion-safe:animate-[pop_0.25s_ease]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-label="확인 필요">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7.5v5.5" />
                  <path d="M12 16.5h.01" />
                </svg>
              ) : done ? (
                <svg className="size-5 flex-none text-brand-blue motion-safe:animate-[pop_0.25s_ease]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m20 6-11 11-5-5" />
                </svg>
              ) : (
                <svg className="size-5 flex-none animate-spin text-brand-blue" viewBox="0 0 24 24" fill="none" aria-label="처리 중">
                  <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.3" />
                  <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                </svg>
              )}
              <span className={done ? "font-medium text-[#191f28]" : "text-gray-500"}>
                {done ? line.done : line.running}
              </span>
            </li>
          );
        })}
      </ul>

      <style>{`
        @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
        @keyframes pop { 0% { transform: scale(0.6); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }
      `}</style>
    </StepShell>
  );
}
