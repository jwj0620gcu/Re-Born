"use client";

import { useState, type ReactNode } from "react";
import { PRIMARY_SM_BTN } from "@/components/ui/outlineButton";
import { downloadBlob } from "@/lib/zip";
import {
  buildSubmissionZip, checkExhibitNumbering, numberExhibits,
  type ExhibitNumbering, type ExhibitProblem, type PackageItem, type PdfCopy,
} from "./evidencePackage";
import { authFetch } from "@/lib/access/client";

/**
 * 채택 근거 → 제출 서류 한 번에 받기.
 * 호증 번호는 자동(시작 번호만 선택)이고, 버튼 하나로 원문(의1)·발췌번역문(의2)·증거설명서 초안을
 * ZIP 하나로 내려받는다. 입증취지는 조사 때 서면 문체로 따로 받은 값(card.purpose)을 쓰고, 없으면 '자료가 보여주는 점'으로 대신한다.
 */
export default function SubmissionPackage({ items, originals, running, metadataReady, numberingInput, onNumbering, children }: {
  items: readonly PackageItem[];
  originals: Readonly<Record<string, Blob>>;
  running: boolean;
  /** 제목·발행기관·발행일·원문 주소가 모두 있는가 — 아니면 children(보완 입력)을 먼저 끝내야 한다 */
  metadataReady: boolean;
  numberingInput: ExhibitNumbering;
  onNumbering: (numbering: ExhibitNumbering) => void;
  /** 빠진 필수 정보 보완 입력 */
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState<{ message: string; problems?: ExhibitProblem[] }>();
  // 시작 번호를 비워 두면 1번부터
  const numbering = { ...numberingInput, start: numberingInput.start.trim() || "1" };
  const numberingError = checkExhibitNumbering(items, numbering);
  const exhibits = numberingError ? numberExhibits(items) : numberExhibits(items, numbering);
  const missing = exhibits.filter(exhibit => !originals[exhibit.digest]).length;
  const blocker = running ? "조사가 끝나면 내려받을 수 있어요."
    : !metadataReady ? "빠진 정보를 먼저 채워 주세요."
    : numberingError ? numberingError
    : missing ? `원문 파일 ${missing}건을 받지 못했어요. 다시 조사해 원문을 확보해 주세요.`
    : null;

  /** 웹페이지 원문 하나를 PDF 사본으로 — 실패하면 null(ZIP에는 HTML 원본이 원문 파일로 들어간다) */
  async function pdfCopy(exhibit: (typeof exhibits)[number]): Promise<PdfCopy | null> {
    const { card } = exhibit.items[0];
    const form = new FormData();
    form.set("file", originals[exhibit.digest]);
    form.set("url", card.finalUrl);
    form.set("sha256", exhibit.digest);
    form.set("accessedAt", card.accessedAt);
    form.set("excerpts", JSON.stringify(exhibit.items.flatMap(item => item.card.original.map(o => o.text))));
    try {
      // 한 문서가 오래 걸려도 전체 내려받기가 멈추지 않게 한다 — 넘기면 HTML 원본만 넣는다
      const response = await authFetch("/api/research/pdf", { method: "POST", body: form, signal: AbortSignal.timeout(75_000) });
      if (!response.ok) return null;
      const body = await response.json() as { pdf: string; pages: number; missing: number[] };
      return { bytes: Uint8Array.from(atob(body.pdf), c => c.charCodeAt(0)), pages: body.pages, missing: body.missing.length };
    } catch {
      return null;
    }
  }

  async function download() {
    setBusy(true);
    setResult(undefined);
    try {
      // 웹페이지로 받은 원문은 PDF 사본을 원문 파일로 넣는다 (원본 HTML은 보관용 폴더에 둔다)
      const pages = exhibits.filter(exhibit => exhibit.kind === "html" && originals[exhibit.digest]);
      const copies: Record<string, PdfCopy | null> = {};
      for (const [index, exhibit] of pages.entries()) {
        setProgress(`웹페이지 원문을 PDF로 만드는 중 ${index + 1}/${pages.length}`);
        copies[exhibit.digest] = await pdfCopy(exhibit);
      }
      setProgress("");
      const output = await buildSubmissionZip(items, originals, {}, undefined, numbering, copies);
      if (output.status === "download") {
        downloadBlob(output.blob, output.filename);
        const failed = Object.values(copies).filter(copy => !copy).length;
        const unverified = Object.values(copies).filter(copy => copy?.missing).length;
        setResult({ message: ["제출 서류 ZIP을 내려받았어요.",
          failed ? `웹페이지 ${failed}건은 PDF로 만들지 못해 HTML 원본만 넣었어요.` : "",
          unverified ? `PDF 사본 ${unverified}건은 인용 문단을 찾지 못했어요. 원본과 대조해 주세요.` : ""].filter(Boolean).join(" ") });
      } else if (output.status === "blocked") {
        setResult({ message: "원문 파일을 확인하지 못해 ZIP을 만들지 않았어요.", problems: output.problems });
      } else {
        setResult({ message: "ZIP을 만들지 못했어요. 입력한 내용을 확인해 주세요." });
      }
    } catch {
      setResult({ message: "ZIP을 만들지 못했어요. 다시 시도해 주세요." });
    } finally {
      setProgress("");
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {children}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-bold text-gray-900">갑호증 <span className="ml-1 font-medium text-gray-500">{exhibits.length}건</span></p>
        <label className="flex items-center gap-2 text-sm text-gray-600">
          시작 번호
          <input value={numberingInput.start} onChange={event => { setResult(undefined); onNumbering({ ...numberingInput, start: event.currentTarget.value }); }}
            placeholder="1" inputMode="numeric" maxLength={9} aria-invalid={Boolean(numberingError)}
            className="w-14 rounded-lg border border-gray-300 bg-white px-2 py-1 text-center text-sm font-bold text-gray-900 placeholder:text-gray-400 focus-visible:outline-2 focus-visible:outline-brand-blue aria-invalid:border-primary" />
        </label>
      </div>

      <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200">
        {exhibits.map(exhibit => {
          const { meta } = exhibit.items[0].card;
          const problem = result?.problems?.find(p => p.exhibit.digest === exhibit.digest);
          const flag = problem?.reason === "mismatch" ? "원문 해시 불일치" : !originals[exhibit.digest] ? (running ? "원문 받는 중" : "원문 없음") : null;
          return (
            <li key={exhibit.digest} className="flex items-start gap-3 px-3.5 py-3">
              <span className="shrink-0 rounded-md bg-secondary-50 px-2 py-1 text-xs font-bold tabular-nums text-secondary-800">{exhibit.label}</span>
              <span className="min-w-0 flex-1">
                <span className="block break-keep text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">{exhibit.title}</span>
                <span className="mt-0.5 block text-xs text-gray-500">
                  {[meta.publisher, meta.published, exhibit.kind === "html" ? "웹페이지 · PDF로 변환" : "PDF"].filter(Boolean).join(" · ")}
                </span>
              </span>
              {flag && <span className="shrink-0 text-xs font-bold text-primary-deep">{flag}</span>}
            </li>
          );
        })}
      </ul>

      <div className="flex flex-col items-stretch gap-2">
        <button type="button" disabled={Boolean(blocker) || busy} onClick={() => void download()} className={`${PRIMARY_SM_BTN} w-full py-3 text-base`}>
          {busy ? progress || "만드는 중…" : "제출 서류 한 번에 내려받기"}
        </button>
        {(result || blocker) && (
          <p role="status" className="break-keep text-center text-xs leading-relaxed text-gray-500">{result?.message ?? blocker}</p>
        )}
      </div>
    </div>
  );
}
