"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import StepShell from "./StepShell";
import PersonaOrb from "@/components/interview/PersonaOrb";
import { locationText } from "@/components/research/EvidenceCard";
import EvidenceReview from "@/components/research/EvidenceReview";
import ResearchProgress from "@/components/research/ResearchProgress";
import { buildEvidenceZip } from "@/components/research/evidencePackage";
import { useResearch } from "@/components/research/useResearch";
import { researchIssues } from "@/lib/caseConditions";
import { countryFlagCode } from "@/lib/countryFlags";
import "flag-icons/css/flag-icons.min.css";
import { evidenceIdentity } from "@/lib/research/evidenceIdentity";
import { MAX_ISSUES } from "@/lib/research/researchApi";
import type { DocRow } from "@/lib/research/types";
import { downloadBlob } from "@/lib/zip";

type PendingAction = "restart" | "back";
type ReviewSource = { docId: string; title: string; issueId: string };

export default function ResearchStep({ issues: rawIssues, exportIssues: rawExportIssues, conditions, onBack }: {
  issues: string[];
  exportIssues: string[];
  conditions: { country: string | null; region: string | null; period: string | null };
  onBack: () => void;
}) {
  const issues = useMemo(() => researchIssues(rawIssues), [rawIssues]);
  const exportIssues = useMemo(() => researchIssues(rawExportIssues), [rawExportIssues]);
  const input = useMemo(() => {
    if (!conditions.country) return null;
    return {
      issues: exportIssues.slice(0, MAX_ISSUES).map((text, i) => ({ id: String(i + 1), text })),
      country: conditions.country, region: conditions.region, period: conditions.period,
    };
  }, [exportIssues, conditions.country, conditions.region, conditions.period]);
  const { state, start, stop } = useResearch(input);
  const [source, setSource] = useState<ReviewSource | null>(null);
  const [adopted, setAdopted] = useState<Set<string>>(new Set());
  const [downloadMessage, setDownloadMessage] = useState("");
  const [pending, setPending] = useState<PendingAction | null>(null);
  const progressRef = useRef<HTMLElement>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  const exportDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!input || state.status !== "idle") return;
    const scheduled = setTimeout(() => { void start(); }, 0);
    return () => clearTimeout(scheduled);
  }, [input, state.status, start]);

  const running = state.status === "running" || state.status === "idle";
  const identities = useMemo(() => new Map(state.cards.map(card => [card.id, evidenceIdentity(card)])), [state.cards]);
  const adoptedIds = useMemo(
    () => new Set([...identities].flatMap(([id, key]) => adopted.has(key) ? [id] : [])),
    [identities, adopted],
  );
  const selectedByEvidence = new Map(state.cards.filter(card => adoptedIds.has(card.id)).map(card => [identities.get(card.id), card]));
  const adoptedCards = [...selectedByEvidence.values()];
  const evidenceByDocument = useMemo(() => {
    const result = new Map<string, Map<string, number>>();
    for (const card of state.cards) {
      const byIssue = result.get(card.docId) ?? new Map<string, number>();
      byIssue.set(card.issueId, (byIssue.get(card.issueId) ?? 0) + 1);
      result.set(card.docId, byIssue);
    }
    return result;
  }, [state.cards]);
  const reviewedIssues = input?.issues.map((item, index) => ({ id: item.id, text: issues[index] ?? item.text })) ?? [];
  const status = running ? "쟁점에 관련된 자료를 찾고 있어요"
    : state.status === "stopped" ? "조사를 중지했어요"
    : state.error ? (state.cards.length ? "조사를 일부 마쳤어요" : "조사를 마치지 못했어요")
    : "조사를 마쳤어요";
  const researchSummary = [
    `찾은 문서 ${state.docs.length}건`,
    `근거 카드 ${state.cards.length}개`,
    state.elapsedMs ? `${Math.round(state.elapsedMs / 1000)}초` : null,
  ].filter(Boolean).join(" · ");

  function reviewSource(doc: DocRow, issueId: string) {
    if (!doc.docId) return;
    setSource({ docId: doc.docId, title: doc.title || doc.url, issueId });
    reviewRef.current?.focus();
  }

  function restart() {
    setPending(null);
    setSource(null);
    setAdopted(new Set());
    setDownloadMessage("");
    progressRef.current?.focus();
    void start();
  }

  function askToLeave(action: PendingAction) {
    if (adoptedCards.length || (action === "back" && running)) setPending(action);
    else if (action === "restart") restart();
    else onBack();
  }

  function toggle(id: string) {
    const key = identities.get(id);
    if (!key) return;
    setDownloadMessage("");
    setAdopted(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function exportCards() {
    if (adoptedCards.length === 0) return;
    const items = adoptedCards.map(card => ({
      card,
      issueLabel: `${card.issueId}. ${exportIssues[Number(card.issueId) - 1] ?? ""}`,
    }));
    try {
      const { blob, filename } = buildEvidenceZip(items, exportIssues);
      downloadBlob(blob, filename);
      setDownloadMessage(`채택한 근거 ${items.length}개를 ZIP으로 내보냈습니다.`);
    } catch {
      setDownloadMessage("ZIP을 만들지 못했습니다. 다시 시도해 주세요.");
    }
  }

  if (!input) {
    return (
      <StepShell current="confirm" title="조사를 시작할 수 없습니다" maxWidth={720} onBack={onBack}>
        <p className="rounded-2xl border border-primary-lighter bg-primary-lightest p-5 text-sm leading-relaxed text-primary-deep break-keep">
          출신 국가를 확인해 주세요.
        </p>
      </StepShell>
    );
  }

  return (
    <StepShell current="confirm" hideProgress title={null} maxWidth={1260}>
      <section aria-labelledby="workspace-title">
        <button type="button" onClick={() => askToLeave("back")} className="mb-4 rounded-md py-2 text-sm font-bold text-gray-700 hover:text-secondary-700 focus-visible:outline-2 focus-visible:outline-secondary-700">
          <span aria-hidden="true" className="mr-2">←</span>쟁점 확정으로
        </button>

        <header>
          <h1 id="workspace-title" className="break-keep text-2xl font-bold leading-tight tracking-tight text-gray-900 sm:text-3xl">출신국정보 조사</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm leading-relaxed text-gray-700">
            {input.country.split(/\s*·\s*/).map((country, index) => {
              const code = countryFlagCode(country);
              return (
                <span key={`${index}:${country}`} className="inline-flex items-center gap-2 font-semibold text-gray-800">
                  {code && <span aria-hidden="true" className={`fi fi-${code} shrink-0 rounded-[2px] text-lg ring-1 ring-gray-200`} />}
                  {country}
                </span>
              );
            })}
            <span aria-hidden="true">·</span>
            <span>{[input.region, input.period ? `${input.period}년` : null, `쟁점 ${input.issues.length}개`].filter(Boolean).join(" · ")}</span>
          </div>
        </header>

        {state.error && (
          <div role="alert" className="mt-4 rounded-xl border border-primary-lighter bg-primary-lightest px-4 py-3 text-sm leading-relaxed text-primary-deep break-keep">{state.error.message}</div>
        )}
        {state.status === "stopped" && (
          <p className="mt-4 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm leading-relaxed text-gray-700">중지 전까지 확보한 문서와 근거를 검토할 수 있습니다.</p>
        )}
        {pending && (
          <section aria-label="조사 종료 확인" className="mt-4 rounded-xl border border-primary-lighter bg-primary-lightest px-4 py-3 text-sm leading-relaxed text-primary-deep">
            <p className="break-keep">{pending === "restart" ? "새로 조사하면 현재 채택한 근거가 초기화됩니다." : "쟁점 확정으로 돌아가면 현재 조사가 종료됩니다."}{adoptedCards.length > 0 ? " 채택한 근거는 먼저 내보낼 수 있습니다." : ""}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={() => setPending(null)} className="rounded-md border border-gray-300 bg-white px-3 py-1.5 font-bold text-gray-800">계속 검토</button>
              <button type="button" onClick={pending === "restart" ? restart : onBack} className="rounded-md bg-gray-900 px-3 py-1.5 font-bold text-white">{pending === "restart" ? "새로 조사" : "쟁점 확정으로 이동"}</button>
            </div>
          </section>
        )}

        <div className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]">
          <aside ref={progressRef} tabIndex={-1} aria-label="조사 현황"
            className="min-w-0 rounded-3xl border border-secondary-100 bg-white/90 shadow-[0_14px_40px_-24px_rgb(15_27_61/0.35)] lg:sticky lg:top-5 lg:max-h-[calc(100dvh-2.5rem)] lg:overflow-y-auto">
            <div className="flex flex-col items-center gap-4 px-4 py-6 text-center">
              <div aria-hidden="true" className="relative grid size-24 place-items-center">
                {running && <span className="research-ring absolute inset-0 rounded-full" />}
                <PersonaOrb size={72} still />
              </div>
              <div role="status">
                <p className="break-keep text-base font-bold leading-relaxed text-gray-900">{status}</p>
                {(!running || state.docs.length > 0 || state.cards.length > 0) && (
                  <p className="mt-1 break-keep text-xs leading-relaxed text-gray-600">{researchSummary}</p>
                )}
              </div>
              {state.status === "running" && <button type="button" onClick={stop} className="rounded-md px-2 py-1 text-sm font-bold text-gray-700 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-secondary-700">조사 중지</button>}
              {!running && <button type="button" onClick={() => askToLeave("restart")} className="rounded-md px-2 py-1 text-sm font-bold text-secondary-700 hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-secondary-700">다시 조사하기</button>}
            </div>
            {(state.docs.length > 0 || !running) && (
              <ResearchProgress documents={state.docs} evidenceByDocument={evidenceByDocument} issues={reviewedIssues}
                running={running} onReviewSource={reviewSource} />
            )}
          </aside>

          <div ref={reviewRef} tabIndex={-1} className="min-w-0 scroll-mt-5 rounded-2xl">
            <EvidenceReview key={source ? `${source.issueId}:${source.docId}` : "all-documents"} cards={state.cards} issues={reviewedIssues}
              running={running} source={source} adopted={adoptedIds} adoptedCount={adoptedCards.length}
              onClearSource={() => setSource(null)} onToggle={toggle}
              onExport={() => { setDownloadMessage(""); exportDialog.current?.showModal(); }} />
          </div>
        </div>
      </section>

      <dialog ref={exportDialog} aria-labelledby="export-title"
        className="m-auto w-[92vw] max-w-lg rounded-2xl border border-gray-200 bg-white text-gray-900 shadow-xl backdrop:bg-gray-900/40">
        <div className="p-5 sm:p-6">
          <h2 id="export-title" className="text-xl font-bold">채택 근거 내보내기</h2>
          <p className="mt-2 text-sm text-gray-600">원문 발췌, 번역, 출처가 담긴 ZIP 파일을 내려받습니다.</p>
          <p className="mt-4 text-sm font-bold">채택한 근거 {adoptedCards.length}개</p>
          <ul className="mt-2 max-h-[40dvh] divide-y divide-gray-200 overflow-y-auto rounded-xl border border-gray-200">
            {adoptedCards.map(card => (
              <li key={card.id} className="px-3 py-2.5">
                <p className="break-keep text-sm font-semibold [overflow-wrap:anywhere]">{card.meta.title ?? "문서 제목 미상"}</p>
                <p className="mt-1 text-xs text-gray-600">쟁점 {card.issueId} · {locationText(card)}</p>
              </li>
            ))}
          </ul>
          {downloadMessage && <p role="status" className="mt-3 text-sm text-gray-700">{downloadMessage}</p>}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => exportDialog.current?.close()}
              className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-bold hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-secondary-700">닫기</button>
            <button type="button" disabled={adoptedCards.length === 0} onClick={exportCards}
              className="rounded-lg bg-secondary-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-secondary-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary-700 disabled:bg-gray-200 disabled:text-gray-600">
              ZIP 내려받기
            </button>
          </div>
        </div>
      </dialog>
    </StepShell>
  );
}
