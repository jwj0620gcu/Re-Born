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

  const need = (label: string) =>
    extracted.needsConfirm.some((n) => n.includes(label)) ? "확인 필요" : null;

  const lines: Line[] = [
    { running: "문서 내용 읽는 중", done: `문서 내용 확인 완료 (${maskedText.trim().length.toLocaleString()}자)` },
    { running: "비식별 적용 확인 중", done: `비식별 적용 완료 (${maskCount}곳 가림)` },
    {
      running: "출신 국가 확인 중",
      done: extracted.country ? `출신 국가: ${extracted.country}${extracted.region ? ` · ${extracted.region}` : ""}` : "출신 국가: 확인 필요",
    },
    {
      running: "사건 경위 정리 중",
      done: extracted.events.length ? `주요 사건 ${extracted.events.length}건 정리 완료` : "주요 사건: 확인 필요",
    },
    {
      running: "조사 쟁점 정리 중",
      done: extracted.issues.length
        ? `COI 조사 쟁점 후보 ${extracted.issues.length}개 정리 완료`
        : need("위험") ?? "조사 쟁점 후보 정리 완료",
    },
  ];

  const allDone = visible >= lines.length;

  useEffect(() => {
    for (let i = 1; i <= lines.length; i++) {
      timers.current.push(setTimeout(() => setVisible(i), i * 650));
    }
    return () => timers.current.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <StepShell
      current="analyze"
      title={<>자료를 읽고 있어요</>}
      subtitle="문서를 읽고 조사에 필요한 정보를 정리하는 중입니다."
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
              {done ? (
                <svg className="size-5 flex-none text-brand-blue motion-safe:animate-[pop_0.25s_ease]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m20 6-11 11-5-5" />
                </svg>
              ) : (
                <svg className="size-5 flex-none animate-spin text-gray-300" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.3" />
                  <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                </svg>
              )}
              <span className={done ? "text-gray-800" : "text-gray-500"}>
                {done ? line.done : line.running}
                {done && line.done.includes("확인 필요") && (
                  <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[0.72rem] font-medium text-amber-700">
                    추측 안 함
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>

      {allDone && (
        <p className="mt-5 text-[0.78rem] leading-relaxed text-gray-400">
          체크는 각 처리가 끝났다는 표시예요. 문서 속 진술이 사실인지까지 검증한 것은 아닙니다. 확인되지 않은 값은 추측하지
          않고 ‘확인 필요’로 두었습니다.
        </p>
      )}

      <style>{`
        @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
        @keyframes pop { 0% { transform: scale(0.6); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }
      `}</style>
    </StepShell>
  );
}
