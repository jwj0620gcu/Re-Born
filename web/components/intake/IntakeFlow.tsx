"use client";

import { useState } from "react";
import { detectMasks, type Extracted, type Mask } from "@/lib/deid";
import type { StepKey } from "./StepShell";
import UploadStep from "./UploadStep";
import DeidStep from "./DeidStep";
import AnalyzeStep from "./AnalyzeStep";
import InterviewStep from "./InterviewStep";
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
  const [qa, setQa] = useState<{ q: string; a: string }[]>([]);

  function reset() {
    setRawText("");
    setFileName("");
    setPdfFiles([]);
    setMasks([]);
    setMaskedText("");
    setExtracted(null);
    setQa([]);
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
            setStep("interview");
          }}
          onBack={() => setStep("deid")}
        />
      );

    case "interview":
      return (
        <InterviewStep
          extracted={extracted}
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
          adoptedIssues={[]}
          qa={qa}
          onBack={() => setStep("interview")}
          onRestart={reset}
        />
      );

    default:
      return null;
  }
}
