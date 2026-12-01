"use client";

import { useState } from "react";
import { downloadBlob } from "@/lib/submission/zip";
import { PRIMARY_SM_BTN } from "@/components/ui/outlineButton";
import SubmissionStep from "./SubmissionStep";
import { buildExhibitZip, numberExhibits, type ExhibitNumbering, type ExhibitProblem, type PackageItem } from "@/lib/submission/evidencePackage";

export default function ExhibitPackagePanel({ items, originals, running, numbering }: {
  items: readonly PackageItem[];
  originals: Readonly<Record<string, Blob>>;
  running: boolean;
  numbering: ExhibitNumbering;
}) {
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState<{ key: string; message: string; problems?: ExhibitProblem[] }>();
  const exhibits = numberExhibits(items, numbering);
  if (!exhibits.length) return null;
  const key = JSON.stringify(exhibits.map(exhibit => [exhibit.digest, exhibit.label]));
  const currentResult = result?.key === key ? result : undefined;
  const missing = exhibits.some(exhibit => !originals[exhibit.digest]);

  async function exportExhibits() {
    setExporting(true);
    setResult(undefined);
    try {
      const output = await buildExhibitZip(items, originals, undefined, numbering);
      if (output.status === "download") {
        downloadBlob(output.blob, output.filename);
        setResult({ key, message: "갑호증 ZIP을 내려받았습니다." });
      } else if (output.status === "blocked") {
        setResult({ key, message: "원본 파일을 확인할 수 없어 ZIP을 만들지 않았습니다.", problems: output.problems });
      }
    } catch {
      setResult({ key, message: "ZIP을 만들지 못했습니다. 다시 시도해 주세요." });
    } finally {
      setExporting(false);
    }
  }

  return (
    <SubmissionStep n={2} id="exhibit-package-title" title="갑호증 ZIP 내려받기"
      tone={running ? "wait" : missing ? "todo" : "ready"} status={running ? "조사 끝나면 가능" : missing ? "원본 누락" : "내려받기 가능"}
      description="원문 파일과 발췌·번역을 같은 호증 번호로 묶어 저장합니다.">
      <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
        {exhibits.map(exhibit => {
          const mismatch = currentResult?.problems?.some(problem =>
            problem.exhibit.digest === exhibit.digest && problem.reason === "mismatch");
          const detail = mismatch ? "원본 SHA-256 불일치" :
            !originals[exhibit.digest] ? running ? "원본 수신 대기" : "원본 파일 누락" : null;
          return (
            <li key={exhibit.digest} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-sm">
              <span className="shrink-0 font-bold text-brand-blue">{exhibit.label}</span>
              <span className="min-w-0 break-words text-gray-700">{exhibit.title}</span>
              {detail && <span className="text-xs font-bold text-primary-deep">{detail}</span>}
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={running || missing || exporting} onClick={() => void exportExhibits()}
          className={PRIMARY_SM_BTN}>
          {exporting ? "원본 확인 중" : "갑호증 ZIP 내려받기"}
        </button>
        <p role="status" className="text-xs text-gray-500">
          {currentResult?.message ?? (running ? "조사가 끝나면 내려받을 수 있습니다." :
            missing ? "누락된 원문을 다시 확보해야 합니다." : "")}
        </p>
      </div>
    </SubmissionStep>
  );
}
