"use client";

import { courtDate } from "@/lib/research/courtDate";
import { useEffect, useId, useRef, useState } from "react";
import { PRIMARY_SM_BTN } from "@/components/ui/outlineButton";
import { downloadBlob } from "@/lib/zip";
import {
  buildSubmissionZip, checkExhibitNumbering, defaultPackageName, numberExhibits, packageFilename,
  type ExhibitNumbering, type ExhibitProblem, type PackageItem, type PdfCopy,
} from "./evidencePackage";
import { authFetch } from "@/lib/access/client";

type Done = { filename: string; exhibits: number; notes: string[] };
type Failure = { message: string; problems?: ExhibitProblem[] };

/**
 * 채택 근거 → 제출 서류 한 번에 받기.
 * 호증 번호는 자동(시작 번호만 선택)이고, 버튼 하나로 원문(의1)·발췌번역문(의2)·증거설명서 초안을
 * ZIP 하나로 내려받는다. 제목·발행기관·발행일이 빠진 문서도 막지 않고 서류에 '미상'으로 적는다. 입증취지는 조사 때 서면 문체로 따로 받은 값(card.purpose)을 쓰고, 없으면 '자료가 보여주는 점'으로 대신한다.
 * 만드는 동안에는 진행 막대를, 끝나면 목록 대신 완료 화면(파일 이름 포함)을 보여 같은 파일을 또 받지 않게 한다.
 */
export default function SubmissionPackage({ items, originals, running, numberingInput, onNumbering, country, openedAt, onClose, onHome }: {
  items: readonly PackageItem[];
  originals: Readonly<Record<string, Blob>>;
  running: boolean;
  numberingInput: ExhibitNumbering;
  onNumbering: (numbering: ExhibitNumbering) => void;
  /** 파일 이름에 넣을 출신 국가 (개인 식별 정보는 넣지 않는다) */
  country: string | null;
  /** 창을 연 시각 — 기본 파일 이름에 들어간다 */
  openedAt: Date;
  onClose: () => void;
  /** 완료 화면의 '처음으로' — 없으면 버튼을 보이지 않는다 */
  onHome?: () => void;
}) {
  const [progress, setProgress] = useState<{ label: string; ratio: number } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [failure, setFailure] = useState<Failure>();
  /**
   * 사건 구분값(사건번호·사무실 관리번호 등) — 여러 사건의 서류를 내려받아도 구분되게 파일 이름과 증거설명서 "사 건" 칸에 넣는다.
   * 사람을 특정할 수 있는 값이라 이 창의 메모리에만 두고, 서버로 보내거나 저장하지 않는다.
   */
  const [caseLabel, setCaseLabel] = useState("");
  const fallbackName = defaultPackageName(country, openedAt, caseLabel);
  /** 파일 이름을 직접 고쳤으면 그 이름, 아니면 기본 이름(사건 구분값을 따라 바뀐다) */
  const [customName, setCustomName] = useState<string | null>(null);
  const name = customName ?? fallbackName;
  const nameId = useId();
  const caseLabelId = useId();
  const caseLabelHintId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const busy = progress !== null;
  // 시작 번호를 비워 두면 1번부터
  const numbering = { ...numberingInput, start: numberingInput.start.trim() || "1" };
  const numberingError = checkExhibitNumbering(items, numbering);
  const exhibits = numberingError ? numberExhibits(items) : numberExhibits(items, numbering);
  const missing = exhibits.filter(exhibit => !originals[exhibit.digest]).length;
  const blocker = running ? "조사가 끝나면 내려받을 수 있어요."
    : numberingError ? numberingError
    : missing ? `원문 파일 ${missing}건을 받지 못했어요. 다시 조사해 원문을 확보해 주세요.`
    : null;

  // 완료 화면으로 바뀌면 '닫기'에 초점을 둔다 — Enter로 같은 파일을 또 받지 않게
  useEffect(() => {
    if (done) closeRef.current?.focus();
  }, [done]);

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
    setFailure(undefined);
    // 웹페이지로 받은 원문은 PDF 사본을 원문 파일로 넣는다 (원본 HTML은 보관용 폴더에 둔다)
    const pages = exhibits.filter(exhibit => exhibit.kind === "html" && originals[exhibit.digest]);
    const steps = pages.length + 1;
    setProgress({ label: "준비하는 중", ratio: 0.04 });
    try {
      const copies: Record<string, PdfCopy | null> = {};
      for (const [index, exhibit] of pages.entries()) {
        setProgress({ label: `웹페이지 원문을 PDF로 만드는 중 ${index + 1}/${pages.length}`, ratio: Math.max(0.04, index / steps) });
        copies[exhibit.digest] = await pdfCopy(exhibit);
      }
      setProgress({ label: "서류를 ZIP 하나로 묶는 중", ratio: Math.max(0.5, pages.length / steps) });
      const output = await buildSubmissionZip(items, originals, {}, undefined, numbering, copies, caseLabel);
      if (output.status === "download") {
        const filename = packageFilename(name, fallbackName);
        setProgress({ label: "내려받는 중", ratio: 1 });
        downloadBlob(output.blob, filename);
        const failed = Object.values(copies).filter(copy => !copy).length;
        const unverified = Object.values(copies).filter(copy => copy?.missing).length;
        setDone({ filename, exhibits: exhibits.length, notes: [
          failed ? `웹페이지 ${failed}건은 PDF로 만들지 못해 HTML 원본만 넣었어요.` : "",
          unverified ? `PDF 사본 ${unverified}건은 인용 문단을 찾지 못했어요. 원본과 대조해 주세요.` : "",
        ].filter(Boolean) });
      } else if (output.status === "blocked") {
        setFailure({ message: "원문 파일을 확인하지 못해 ZIP을 만들지 않았어요.", problems: output.problems });
      } else {
        setFailure({ message: "ZIP을 만들지 못했어요. 입력한 내용을 확인해 주세요." });
      }
    } catch {
      setFailure({ message: "ZIP을 만들지 못했어요. 다시 시도해 주세요." });
    } finally {
      setProgress(null);
    }
  }

  if (done) {
    return (
      <div role="status" className="flex flex-col items-center px-2 pb-1 pt-3 text-center">
        <span className="done-pop relative grid size-14 place-items-center rounded-full bg-emerald-50 text-emerald-600 ring-8 ring-emerald-50/60">
          <span aria-hidden="true" className="done-ripple absolute inset-0 rounded-full bg-emerald-200" />
          <svg aria-hidden="true" className="relative size-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path className="done-check" pathLength={1} d="m5 12.5 4.5 4.5L19 7.5" />
          </svg>
        </span>
        <p className="mt-4 text-lg font-bold tracking-tight text-gray-900">제출 서류를 내려받았어요</p>
        <p className="mt-1 break-keep text-sm text-gray-600">갑호증 {done.exhibits}건과 증거설명서 초안이 들어 있어요.</p>

        <div className="mt-5 flex w-full items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-left">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-white text-secondary-700 ring-1 ring-gray-200">
            <svg aria-hidden="true" className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
              <path d="M14 3v5h5M10 8h1M10 11h1M10 14h1" />
            </svg>
          </span>
          <span className="min-w-0 text-sm font-bold text-gray-900 [overflow-wrap:anywhere]">{done.filename}</span>
        </div>

        {done.notes.length > 0 && (
          <ul className="mt-3 w-full space-y-1 rounded-xl border border-primary-lighter bg-primary-lightest px-4 py-3 text-left text-xs leading-relaxed text-primary-deep">
            {done.notes.map(note => <li key={note} className="break-keep">{note}</li>)}
          </ul>
        )}

        <div className="mt-6 grid w-full grid-cols-2 gap-2">
          <button type="button" onClick={() => setDone(null)}
            className="cursor-pointer rounded-xl border border-gray-200 bg-white py-3 text-sm font-bold text-gray-700 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue">
            다시 내려받기
          </button>
          <button ref={closeRef} type="button" onClick={onClose} className={`${PRIMARY_SM_BTN} py-3`}>닫기</button>
        </div>
        {onHome && (
          <button type="button" onClick={onHome}
            className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold text-gray-600 hover:bg-gray-50 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue">
            <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m3 11 9-8 9 8M5 9.5V20h5v-6h4v6h5V9.5" />
            </svg>
            처음으로
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-bold text-gray-900">갑호증 <span className="ml-1 font-medium text-gray-500">{exhibits.length}건</span></p>
        <label className="flex items-center gap-2 text-sm text-gray-600">
          시작 번호
          <input value={numberingInput.start} disabled={busy} onChange={event => { setFailure(undefined); onNumbering({ ...numberingInput, start: event.currentTarget.value }); }}
            placeholder="1" inputMode="numeric" maxLength={9} aria-invalid={Boolean(numberingError)}
            className="w-14 rounded-lg border border-gray-300 bg-white px-2 py-1 text-center text-sm font-bold text-gray-900 placeholder:text-gray-400 focus-visible:outline-2 focus-visible:outline-brand-blue aria-invalid:border-primary disabled:bg-gray-50 disabled:text-gray-500" />
        </label>
      </div>

      <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200">
        {exhibits.map(exhibit => {
          const { meta } = exhibit.items[0].card;
          const problem = failure?.problems?.find(p => p.exhibit.digest === exhibit.digest);
          const flag = problem?.reason === "mismatch" ? "원문 해시 불일치" : !originals[exhibit.digest] ? (running ? "원문 받는 중" : "원문 없음") : null;
          return (
            <li key={exhibit.digest} className="flex items-start gap-3 px-3.5 py-3">
              <span className="shrink-0 rounded-md bg-secondary-50 px-2 py-1 text-xs font-bold tabular-nums text-secondary-800">{exhibit.label}</span>
              <span className="min-w-0 flex-1">
                <span className="block break-keep text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">{exhibit.title}</span>
                <span className="mt-0.5 block text-xs text-gray-900">
                  {/* 빠진 값은 빨간색으로 적어 한눈에 보이게 한다 */}
                  {meta.publisher?.trim() || <span className="font-bold text-red-600">발행기관 미상</span>}
                  {" · "}
                  {meta.published?.trim() ? courtDate(meta.published) : <span className="font-bold text-red-600">발행일 미상</span>}
                  {" · "}
                  {exhibit.kind === "html" ? "웹페이지 · PDF로 변환" : "PDF"}
                </span>
              </span>
              {flag && <span className="shrink-0 text-xs font-bold text-primary-deep">{flag}</span>}
            </li>
          );
        })}
      </ul>

      <div>
        <label htmlFor={caseLabelId} className="text-sm font-bold text-gray-900">
          사건 구분 <span className="font-normal text-gray-500">(선택)</span>
        </label>
        <input id={caseLabelId} value={caseLabel} disabled={busy} maxLength={40} spellCheck={false} autoComplete="off"
          aria-describedby={caseLabelHintId}
          onChange={event => setCaseLabel(event.currentTarget.value)} placeholder="예: 2025구단12345 또는 사무실 관리번호"
          className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 outline-none placeholder:text-gray-400 focus-visible:outline-2 focus-visible:outline-brand-blue disabled:bg-gray-50 disabled:text-gray-500" />
        <p id={caseLabelHintId} className="mt-1.5 break-keep text-xs text-gray-500">
          파일 이름과 증거설명서의 사건 칸에 들어가요. 내 컴퓨터에서 파일을 만들 때만 쓰고 서버에 보내거나 저장하지 않아요.
        </p>
      </div>

      <div>
        <label htmlFor={nameId} className="text-sm font-bold text-gray-900">파일 이름</label>
        <div className="mt-1.5 flex items-center rounded-xl border border-gray-300 bg-white pr-3.5 focus-within:outline-2 focus-within:outline-brand-blue has-disabled:bg-gray-50">
          <input id={nameId} value={name} disabled={busy} maxLength={60} spellCheck={false} autoComplete="off"
            onChange={event => setCustomName(event.currentTarget.value)} placeholder={fallbackName}
            className="min-w-0 flex-1 rounded-xl bg-transparent px-3.5 py-2.5 text-sm text-gray-900 outline-none placeholder:text-gray-400 disabled:text-gray-500" />
          <span className="shrink-0 text-sm text-gray-500">.zip</span>
        </div>
      </div>

      <div className="flex flex-col items-stretch gap-2">
        {busy ? (
          <div role="status" className="rounded-xl border border-secondary-100 bg-secondary-50 px-4 py-3.5">
            <div className="flex items-center justify-between gap-3 text-sm font-bold text-secondary-800">
              <span className="break-keep">{progress.label}</span>
              <span className="tabular-nums">{Math.round(progress.ratio * 100)}%</span>
            </div>
            <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-white" aria-hidden="true">
              <div className="h-full rounded-full bg-brand-blue transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${progress.ratio * 100}%` }} />
            </div>
            <p className="mt-2 text-xs text-secondary-800/80">만드는 동안 창을 닫지 말아 주세요.</p>
          </div>
        ) : (
          <button type="button" disabled={Boolean(blocker)} onClick={() => void download()} className={`${PRIMARY_SM_BTN} w-full py-3 text-base`}>
            제출 서류 한 번에 내려받기
          </button>
        )}
        {failure ? (
          <p role="alert" className="break-keep rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold leading-relaxed text-red-700">{failure.message}</p>
        ) : blocker && !busy ? (
          <p role="status" className="break-keep text-center text-xs leading-relaxed text-gray-500">{blocker}</p>
        ) : null}
      </div>
    </div>
  );
}
