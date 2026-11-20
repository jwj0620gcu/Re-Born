"use client";

import { useState } from "react";
import { downloadBlob } from "@/lib/zip";
import { buildExhibitZip, numberExhibits, type ExhibitNumbering, type ExhibitProblem, type PackageItem } from "./evidencePackage";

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
    <section aria-labelledby="exhibit-package-title" className="mt-4 rounded-2xl border border-gray-200 bg-white px-4 py-4 sm:px-5">
      <h2 id="exhibit-package-title" className="font-bold text-gray-900">갑호증 ZIP</h2>
      <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
        {exhibits.map(exhibit => {
          const mismatch = currentResult?.problems?.some(problem =>
            problem.exhibit.digest === exhibit.digest && problem.reason === "mismatch");
          const detail = mismatch ? "원본 SHA-256 불일치" :
            !originals[exhibit.digest] ? running ? "원본 수신 대기" : "원본 파일 누락" : null;
          return (
            <li key={exhibit.digest} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
              <span className="shrink-0 font-bold text-gray-900">{exhibit.label}</span>
              <span className="min-w-0 break-words text-gray-700">{exhibit.title}</span>
              {detail && <span className="text-xs font-bold text-primary-deep">{detail}</span>}
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={running || missing || exporting} onClick={() => void exportExhibits()}
          className="rounded-lg bg-secondary-700 px-3 py-2 text-sm font-bold text-white hover:bg-secondary-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary-700 disabled:bg-gray-200 disabled:text-gray-600">
          {exporting ? "원본 확인 중" : "갑호증 ZIP 내려받기"}
        </button>
        <p role="status" className="text-xs text-gray-700">
          {currentResult?.message ?? (running ? "조사 종료 후 내려받을 수 있습니다." :
            missing ? "누락된 원문을 다시 확보해야 합니다." : "원문 파일과 발췌·번역을 같은 번호로 저장합니다.")}
        </p>
      </div>
    </section>
  );
}
