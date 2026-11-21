"use client";

import { useEffect, useRef, useState } from "react";
import StepShell from "./StepShell";
import ArrowButton from "@/components/ui/ArrowButton";
import { extract, type Extracted } from "@/lib/deid";

interface AnalyzeStepProps {
  maskedText: string;
  maskCount: number;
  onDone: (extracted: Extracted) => void;
  onBack?: () => void;
}

interface Line {
  running: string;
  done: string;
  /** 처리는 끝났지만 문서에서 찾지 못해 사용자 확인이 필요함 — 체크 대신 느낌표 */
  warn?: boolean;
}

/**
 * ③ 분석 진행 표시. 스피너 → 체크.
 * 추출은 extract()로 '실제로' 끝낸 뒤, 각 줄은 그 결과를 순서대로 공개한다.
 * 체크 = 해당 처리가 끝났다는 의미일 뿐, 진술의 사실 여부 검증이 아니다.
 */
export default function AnalyzeStep({ maskedText, maskCount, onDone, onBack }: AnalyzeStepProps) {
  const [extracted] = useState<Extracted>(() => extract(maskedText));
  const [visible, setVisible] = useState(0); // 공개된 줄 수
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const need = (label: string) => extracted.needsConfirm.some((n) => n.includes(label));

  const lines: Line[] = [
    { running: "문서 내용 읽는 중", done: `문서 내용 확인 완료 (${maskedText.trim().length.toLocaleString()}자)` },
    { running: "비식별 적용 확인 중", done: `자동 비식별 적용 (${maskCount}곳 가림)` },
    {
      running: "출신 국가 확인 중",
      done: extracted.country ? `출신 국가: ${extracted.country}${extracted.region ? ` · ${extracted.region}` : ""}` : "출신 국가: 확인 필요",
      warn: !extracted.country,
    },
    {
      running: "사건 경위 정리 중",
      done: extracted.events.length ? `주요 사건 ${extracted.events.length}건 정리 완료` : "주요 사건: 확인 필요",
      warn: !extracted.events.length,
    },
    {
      running: "조사 쟁점 정리 중",
      done: extracted.issues.length
        ? `COI 조사 쟁점 후보 ${extracted.issues.length}개 정리 완료`
        : need("위험")
          ? "조사 쟁점: 확인 필요"
          : "조사 쟁점 후보 정리 완료",
      warn: !extracted.issues.length && need("위험"),
    },
  ];

  const allDone = visible >= lines.length;

  useEffect(() => {
    // 정리 함수가 쓸 타이머 목록을 효과 안에서 잡아 둔다 (ref가 바뀌어도 같은 목록을 지우게)
    const list = timers.current;
    for (let i = 1; i <= lines.length; i++) {
      list.push(setTimeout(() => setVisible(i), i * 650));
    }
    return () => list.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <StepShell
      current="analyze"
      title={allDone ? <>자료를 다 읽었어요</> : <>자료를 읽고 있어요</>}
      subtitle={
        allDone
          ? "정리한 사건 정보를 다음 단계에서 확인해 주세요."
          : "문서를 읽고 조사에 필요한 정보를 정리하는 중입니다."
      }
      maxWidth={640}
      arrowFooter
      onBack={onBack}
      backPosition="footer"
      footer={
        allDone ? (
          <ArrowButton direction="next" label="사건 정보 요약 보기" onClick={() => onDone(extracted)} />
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
              className="flex items-center gap-3 rounded-xl border border-gray-100 bg-white px-4 py-3 text-[0.95rem] shadow-[0_1px_2px_rgb(15_23_42/0.03)] motion-safe:animate-[fadeIn_0.3s_ease]"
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
              <span className={done ? (line.warn ? "text-amber-700" : "text-gray-800") : "text-gray-500"}>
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
