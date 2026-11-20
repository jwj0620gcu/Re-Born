"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import StepShell from "./StepShell";
import { PRIMARY_SM_BTN, QUIET_BTN, SOFT_BTN } from "@/components/ui/outlineButton";
import type { Judgment } from "@/components/research/EvidenceCard";
import ExhibitPackagePanel from "@/components/research/ExhibitPackagePanel";
import EvidenceStatementPanel from "@/components/research/EvidenceStatementPanel";
import EvidenceReview from "@/components/research/EvidenceReview";
import ResearchProgress from "@/components/research/ResearchProgress";
import ResearchSidePanel from "@/components/research/ResearchSidePanel";
import SubmissionDraftEditor, { ExhibitNumberingEditor } from "@/components/research/SubmissionDraftEditor";
import { buildSubmissionCitationReview, buildSubmissionDraft, type PleadingDraft } from "@/components/research/submissionDraft";
import SubmissionMetadataPanel from "@/components/research/SubmissionMetadataPanel";
import SubmissionStep from "@/components/research/SubmissionStep";
import { buildEvidenceStatement, buildEvidenceStatementRows, buildEvidenceZip, checkExhibitNumbering, DEFAULT_EXHIBIT_NUMBERING, numberExhibits, type EvidencePurposeEdits } from "@/components/research/evidencePackage";
import { useResearch } from "@/components/research/useResearch";
import { researchIssues } from "@/lib/caseConditions";
import { evidenceIdentity } from "@/lib/research/evidenceIdentity";
import { withSubmissionCorrection, checkSubmissionMetadata, type SubmissionCorrection } from "@/lib/research/submissionMetadata";
import { MAX_ISSUES } from "@/lib/research/researchApi";
import type { DocRow, EvidenceCard, ResearchInput } from "@/lib/research/types";
import { downloadBlob } from "@/lib/zip";

type PendingAction = "restart" | "back";

export default function ResearchStep({ issues: rawIssues, exportIssues: rawExportIssues, conditions, onBack }: {
  issues: string[];
  exportIssues: string[];
  conditions: { country: string | null; region: string | null; period: string | null };
  onBack: () => void;
}) {
  const issues = useMemo(() => researchIssues(rawIssues), [rawIssues]);
  const exportIssues = useMemo(() => researchIssues(rawExportIssues), [rawExportIssues]);
  const input: ResearchInput | null = useMemo(() => {
    if (!conditions.country) return null;
    return {
      issues: exportIssues.slice(0, MAX_ISSUES).map((text, i) => ({ id: String(i + 1), text })),
      country: conditions.country, region: conditions.region, period: conditions.period,
    };
  }, [exportIssues, conditions.country, conditions.region, conditions.period]);
  const { state, start, stop } = useResearch(input);
  const [source, setSource] = useState<{ docId: string; title: string } | null>(null);
  const [adopted, setAdopted] = useState<Set<string>>(new Set());
  const [judgments, setJudgments] = useState<Partial<Record<string, Judgment>>>({});
  const [downloadMessage, setDownloadMessage] = useState("");
  const [numbering, setNumbering] = useState(DEFAULT_EXHIBIT_NUMBERING);
  const [pleading, setPleading] = useState<PleadingDraft>({});
  const [purposeEdits, setPurposeEdits] = useState<EvidencePurposeEdits>({});
  const [corrections, setCorrections] = useState<Record<string, SubmissionCorrection>>({});
  const [pending, setPending] = useState<PendingAction | null>(null);
  const workspaceRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!input || state.status !== "idle") return;
    const scheduled = setTimeout(() => { void start(); }, 0);
    return () => clearTimeout(scheduled);
  }, [input, state.status, start]);

  const running = state.status === "running" || state.status === "idle";
  const identities = useMemo(() => new Map(state.cards.map(card => [card.id, evidenceIdentity(card)])), [state.cards]);
  const adoptedIds = new Set([...identities].flatMap(([id, key]) => adopted.has(key) ? [id] : []));
  const displayedJudgments = Object.fromEntries([...identities].map(([id, key]) => [id, judgments[key]]));
  const reviewedCount = new Set([...identities.values()].filter(key => judgments[key])).size;
  const selectedByEvidence = new Map(state.cards.filter(card => adoptedIds.has(card.id)).map(card => [identities.get(card.id), card]));
  const adoptedCards = [...selectedByEvidence.values()];
  const adoptedItems = packageItems(adoptedCards);
  const numberingError = checkExhibitNumbering(adoptedItems, numbering);
  const pleadingInput = { ...pleading, issues: input?.issues.map(issue => ({ id: issue.id, label: issue.text })) };
  const submissionCards = adoptedCards.map(card => withSubmissionCorrection(card, corrections[card.sha256]));
  const hasCorrections = adoptedCards.some(card => corrections[card.sha256]);
  const reviewedIssues = input?.issues.map((item, index) => ({ id: item.id, text: issues[index] ?? item.text })) ?? [];
  const status = running ? "조사 중" : state.status === "stopped" ? "조사 중지" : state.error ? (state.cards.length ? "조사 일부 완료" : "조사 실패") : "조사 완료";
  const hasChoices = reviewedCount > 0 || adoptedCards.length > 0;

  /** 오른쪽 근거 목록으로 스크롤한다 (왼쪽 문서에서 "근거 N"을 눌렀을 때) */
  function showEvidence() {
    requestAnimationFrame(() => {
      workspaceRef.current?.focus({ preventScroll: true });
      workspaceRef.current?.scrollIntoView({ block: "start" });
    });
  }

  function reviewSource(doc: DocRow) {
    if (doc.docId) setSource({ docId: doc.docId, title: doc.title || doc.url });
    showEvidence();
  }

  function restart() {
    setPending(null);
    setSource(null);
    setAdopted(new Set());
    setJudgments({});
    setCorrections({});
    setPurposeEdits({});
    setNumbering(DEFAULT_EXHIBIT_NUMBERING);
    setPleading({});
    setDownloadMessage("");
    void start();
  }

  function askToLeave(action: PendingAction) {
    if (hasChoices || (action === "back" && running)) setPending(action);
    else if (action === "restart") restart();
    else onBack();
  }

  function toggle(id: string) {
    const key = identities.get(id);
    if (!key || judgments[key] === "irrelevant") return;
    setDownloadMessage("");
    setAdopted(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function judge(id: string, value: Judgment | null) {
    const key = identities.get(id);
    if (!key) return;
    setJudgments(current => {
      const next = { ...current };
      if (value) next[key] = value;
      else delete next[key];
      return next;
    });
    if (value === "irrelevant") {
      setAdopted(current => {
        if (!current.has(key)) return current;
        const next = new Set(current);
        next.delete(key);
        return next;
      });
      setDownloadMessage("");
    }
  }

  function packageItems(cards: readonly EvidenceCard[]) {
    return cards.map(card => ({
      card,
      issueLabel: `${card.issueId}. ${exportIssues[Number(card.issueId) - 1] ?? ""}`,
      judgment: displayedJudgments[card.id] ?? null,
    }));
  }

  function editPurpose(key: string, purpose: string) {
    setPurposeEdits(current => ({ ...current, [key]: purpose }));
    setDownloadMessage("");
  }

  function downloadStatement() {
    if (running) return;
    const statement = buildEvidenceStatement(adoptedItems, purposeEdits, undefined, numbering);
    if (statement.status !== "download") return;
    try {
      downloadBlob(statement.blob, statement.filename);
      setDownloadMessage("증거설명서 초안을 내려받았습니다.");
    } catch {
      setDownloadMessage("증거설명서 초안을 다운로드하지 못했습니다. 다시 시도해 주세요.");
    }
  }

  function correctMetadata(card: EvidenceCard, correction: SubmissionCorrection): boolean {
    const checked = checkSubmissionMetadata([withSubmissionCorrection(card, correction)]);
    if (checked.status !== "ready") return false;
    setCorrections(current => ({ ...current, [card.sha256]: { ...current[card.sha256], ...correction } }));
    setDownloadMessage("");
    return true;
  }

  function resetCorrections() {
    const hashes = new Set(adoptedCards.map(card => card.sha256));
    setCorrections(current => Object.fromEntries(Object.entries(current).filter(([hash]) => !hashes.has(hash))));
    setDownloadMessage("");
  }

  function downloadDraft() {
    if (running || numberingError) return;
    const draft = buildSubmissionDraft(adoptedItems, corrections, undefined, pleadingInput, numbering);
    if (draft.status !== "download") {
      setDownloadMessage("채택 근거의 준비서면 필수 정보를 확인해 주세요.");
      return;
    }
    try {
      downloadBlob(draft.blob, draft.filename);
      setDownloadMessage("준비서면 Word 초안을 내려받았습니다.");
    } catch {
      setDownloadMessage("준비서면 Word 초안을 다운로드하지 못했습니다. 다시 시도해 주세요.");
    }
  }

  function exportCards() {
    if (adoptedCards.length === 0) return;
    const items = packageItems(adoptedCards);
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

  const elapsed = state.elapsedMs !== null && state.elapsedMs > 0 ? ` · ${Math.round(state.elapsedMs / 1000)}초` : "";
  const cardCounts = new Map<string, number>();
  state.cards.forEach(card => cardCounts.set(card.docId, (cardCounts.get(card.docId) ?? 0) + 1));

  return (
    <StepShell current="confirm" lockNav title={null} maxWidth={1240} onBack={() => askToLeave("back")}>
      {pending && (
        <section aria-label="조사 종료 확인" className="mb-4 rounded-xl border border-primary-lighter bg-primary-lightest px-4 py-3 text-sm leading-relaxed text-primary-deep">
          <p className="break-keep">{pending === "restart" ? "새로 조사하면 현재 카드의 판정과 채택이 초기화됩니다." : "쟁점 확정으로 돌아가면 현재 조사가 종료됩니다."}{adoptedCards.length > 0 ? " 채택한 근거는 먼저 내보낼 수 있습니다." : ""}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => setPending(null)} className={QUIET_BTN}>계속 검토</button>
            <button type="button" onClick={pending === "restart" ? restart : onBack} className={`${PRIMARY_SM_BTN} !py-1.5`}>{pending === "restart" ? "새로 조사" : "쟁점 확정으로 이동"}</button>
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-start">
        {/* ── 왼쪽: 찾는 중 ── */}
        <ResearchSidePanel state={state} running={running} issues={reviewedIssues} cardCounts={cardCounts}
          statusLine={`${status}${elapsed}`} onReviewSource={reviewSource}
          actions={<>
            {state.status === "running" && <button type="button" onClick={stop} className={`${QUIET_BTN} !rounded-full !py-1 !text-xs`}>조사 중지</button>}
            {!running && (state.error || state.status === "stopped") && <button type="button" onClick={() => askToLeave("restart")} className={SOFT_BTN}>다시 조사하기</button>}
          </>} />

        {/* ── 오른쪽: 근거 문단 목록 ── */}
        <section ref={workspaceRef} tabIndex={-1} aria-labelledby="workspace-title" className="flex min-w-0 scroll-mt-6 flex-col gap-4 focus:outline-none">
          <header className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 id="workspace-title" className="text-[1.35rem] font-bold tracking-[-0.03em] text-[#0f1b3d]">근거 문단 목록</h1>
              <p className="mt-0.5 text-[0.85rem] text-gray-500">
                {[input.country, input.region, input.period ? `${input.period}년` : null].filter(Boolean).join(" · ")} · {state.cards.length}개 찾음 · <span className="font-bold text-brand-blue">{adoptedCards.length}개 채택</span> · 판정 {reviewedCount}개
              </p>
            </div>
            {/* 채택한 문단을 ZIP으로 — 채택이 있을 때만 누를 수 있다 */}
            <div className="flex flex-col items-end gap-1.5">
              <button type="button" onClick={exportCards} disabled={adoptedCards.length === 0}
                aria-label={`채택한 근거 문단 ${adoptedCards.length}개를 ZIP으로 다운로드`}
                className="btn-glow inline-flex cursor-pointer items-center gap-2 rounded-xl border-[1.5px] border-brand-blue bg-brand-blue py-2.5 pl-4 pr-2.5 text-[0.95rem] font-bold text-white shadow-[0_10px_26px_-12px_rgb(37_99_235/0.7)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:border-gray-200 disabled:bg-gray-100 disabled:text-gray-400 disabled:shadow-none">
                <svg className="size-[18px] flex-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 4v11M7 10.5l5 5 5-5" />
                  <path d="M4 15.5V19a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3.5" />
                </svg>
                ZIP 다운로드
                <span className={`ml-0.5 inline-flex min-w-[1.6rem] items-center justify-center rounded-lg px-1.5 py-0.5 text-[0.78rem] tabular-nums ${adoptedCards.length === 0 ? "bg-gray-200 text-gray-400" : "bg-white/20 text-white"}`}>{adoptedCards.length}</span>
              </button>
              <p role="status" className="text-[0.72rem] text-gray-400">
                {downloadMessage || (adoptedCards.length === 0 ? "문단을 채택하면 받을 수 있어요" : "발췌·번역·출처·해시 포함")}
              </p>
            </div>
          </header>

          {state.error && (
            <div role="alert" className="rounded-xl border border-primary-lighter bg-primary-lightest px-4 py-3 text-sm leading-relaxed text-primary-deep break-keep">{state.error.message}</div>
          )}
          {state.status === "stopped" && (
            <p className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm leading-relaxed text-gray-700">중지 전까지 확보한 문서와 근거를 검토할 수 있습니다.</p>
          )}

          <EvidenceReview key={source?.docId ?? "all-documents"} cards={state.cards} issues={reviewedIssues} support={state.support}
            active running={running} source={source} adopted={adoptedIds} judgments={displayedJudgments} onClearSource={() => setSource(null)}
            onToggle={toggle} onJudge={judge} />
        </section>
      </div>

      <details className="group mt-8 rounded-2xl border border-gray-200 bg-white px-4 py-3 sm:px-6">
        <summary className="cursor-pointer text-sm font-bold text-gray-700">문서별 처리 현황 자세히 보기 <span className="ml-1 text-xs font-medium text-gray-500">문서 {state.docs.length}건 · 검색 계획 · 실행 기록</span></summary>
        <div className="mt-4 pb-2">
          <ResearchProgress state={state} issues={reviewedIssues} onReviewSource={reviewSource} />
        </div>
      </details>

      <div>
          <section aria-labelledby="submission-title" className="mt-8 rounded-2xl border border-gray-200 bg-white px-4 py-5 sm:px-6 sm:py-6">
            <h2 id="submission-title" className="font-thin [word-break:keep-all] text-[1.5rem] leading-snug tracking-[-0.04em] text-[#0f1b3d]">
              제출 <strong className="font-bold text-brand-blue">서류</strong> 만들기
            </h2>
            {adoptedCards.length === 0 ? (
              <p className="mt-2 break-keep text-sm leading-relaxed text-gray-500">근거 카드에서 <strong className="text-gray-700">근거 채택</strong>을 누르면, 채택한 근거로 갑호증 ZIP·증거설명서·준비서면 초안을 순서대로 만들 수 있어요.</p>
            ) : (
              <>
                <p className="mt-2 break-keep text-sm leading-relaxed text-gray-500">채택한 근거 {adoptedCards.length}개로 아래 순서대로 만들어요.</p>
                <ol className="mt-6">
                  <ExhibitNumberingEditor exhibits={numberExhibits(adoptedItems)} numbering={numbering} error={numberingError} onChange={setNumbering} />
                  {numberingError ? (
                    <>
                      <SubmissionStep n={2} id="exhibit-package-title" title="갑호증 ZIP 내려받기" tone="locked" status="호증 번호 먼저" />
                      <SubmissionStep n={3} id="evidence-statement-title" title="증거설명서 초안" tone="locked" status="호증 번호 먼저" />
                    </>
                  ) : (
                    <>
                      <ExhibitPackagePanel items={adoptedItems} originals={state.originals} running={running} numbering={numbering} />
                      <EvidenceStatementPanel rows={buildEvidenceStatementRows(adoptedItems, purposeEdits, numbering)} running={running}
                        onEdit={editPurpose} onDownload={downloadStatement} />
                    </>
                  )}
                  <SubmissionMetadataPanel cards={submissionCards} hasCorrections={hasCorrections} blocked={running || Boolean(numberingError)}
                    onCorrect={correctMetadata} onReset={resetCorrections} onDownload={downloadDraft}>
                    <SubmissionDraftEditor draft={pleadingInput} onChange={setPleading}
                      citations={numberingError ? undefined : buildSubmissionCitationReview(adoptedItems, corrections, numbering)} />
                  </SubmissionMetadataPanel>
                </ol>
              </>
            )}
          </section>
      </div>
    </StepShell>
  );
}
