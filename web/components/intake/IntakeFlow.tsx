"use client";

import { useCallback, useState } from "react";
import { detectMasks, type Extracted, type Mask } from "@/lib/deid";
import type { StepKey } from "./StepShell";
import UploadStep from "./UploadStep";
import DeidStep from "./DeidStep";
import AnalyzeStep from "./AnalyzeStep";
import InterviewStep, { type InterviewState, type QA } from "./InterviewStep";
import ConfirmStep from "./ConfirmStep";

/**
 * COI 조사 시작 흐름:
 * 파일 업로드 → 브라우저 내 비식별화 → 사용자 확인 → AI 분석(체크) → 요약 → 파일 기반 인터뷰 → 쟁점 확정.
 * 원본(rawText)과 마스킹 매핑은 이 컴포넌트(브라우저) 안에만 있고, 비식별된 maskedText만 다음 단계로 넘어간다.
 */
export default function IntakeFlow() {
  const [step, setStep] = useState<StepKey>("upload");
  const [rawText, setRawText] = useState("");
  const [, setFileName] = useState("");
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [masks, setMasks] = useState<Mask[]>([]);
  const [maskedText, setMaskedText] = useState("");
  const [extracted, setExtracted] = useState<Extracted | null>(null);
  const [qa, setQa] = useState<QA[]>([]);
  // 인터뷰 대화: 확정 화면에서 돌아와도 이어서 대화할 수 있게 여기 보관한다.
  // 자료를 새로 분석하거나 '파일 없이'로 다시 시작하면 초기화된다.
  const [interview, setInterview] = useState<InterviewState | null>(null);
  const saveInterview = useCallback((s: InterviewState) => setInterview(s), []);

  function reset() {
    setRawText("");
    setFileName("");
    setPdfFiles([]);
    setMasks([]);
    setMaskedText("");
    setExtracted(null);
    setQa([]);
    setInterview(null);
    setStep("upload");
  }

  switch (step) {
    case "upload":
      return (
        <UploadStep
          onText={(text, name, files) => {
            setRawText(text);
            setFileName(name);
            setPdfFiles(files);
            setMasks(detectMasks(text));
            setStep("deid");
          }}
          onSkip={() => {
            setExtracted(null);
            setInterview(null);
            setStep("interview");
          }}
        />
      );

    case "deid":
      return (
        <DeidStep
          rawText={rawText}
          pdfFiles={pdfFiles}
          masks={masks}
          setMasks={setMasks}
          onConfirm={(masked) => {
            setMaskedText(masked);
            setStep("analyze");
          }}
          onBack={() => setStep("upload")}
        />
      );

    case "analyze":
      return (
        <AnalyzeStep
          maskedText={maskedText}
          maskCount={masks.filter((m) => m.enabled).length}
          onDone={(ex) => {
            setExtracted(ex);
            setInterview(null);
            setStep("interview");
          }}
          onBack={() => setStep("deid")}
        />
      );

    case "interview":
      return (
        <InterviewStep
          extracted={extracted}
          saved={interview}
          onSave={saveInterview}
          onFinish={(pairs) => {
            setQa(pairs);
            setStep("confirm");
          }}
          onBack={() => setStep(extracted ? "deid" : "upload")}
        />
      );

    case "confirm":
      return (
        <ConfirmStep
          extracted={extracted}
          qa={qa}
          onBack={() => setStep("interview")}
          onRestart={reset}
        />
      );

    default:
      return null;
  }
}
