"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import StepShell from "./StepShell";
import { PRIMARY_SM_BTN, QUIET_BTN, SOFT_BTN } from "@/components/ui/outlineButton";
import type { Judgment } from "@/components/research/EvidenceCard";
import ExhibitPackagePanel from "@/components/research/ExhibitPackagePanel";
import EvidenceStatementPanel from "@/components/research/EvidenceStatementPanel";
import EvidenceReview from "@/components/research/EvidenceReview";
import ResearchProgress from "@/components/research/ResearchProgress";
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

type WorkspaceView = "progress" | "review";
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
  const [view, setView] = useState<WorkspaceView>("progress");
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

  function navigate(next: WorkspaceView) {
    setView(next);
    requestAnimationFrame(() => {
      workspaceRef.current?.focus({ preventScroll: true });
      workspaceRef.current?.scrollIntoView({ block: "start" });
    });
  }

  function reviewSource(doc: DocRow) {
    if (doc.docId) setSource({ docId: doc.docId, title: doc.title || doc.url });
    navigate("review");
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
    navigate("progress");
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

  const panels = [
    { id: "progress", title: "조사 현황", count: `문서 ${state.docs.length}건` },
    { id: "review", title: "근거 검토", count: `근거 ${state.cards.length}개` },
  ] as const;

  return (
    <StepShell current="confirm" completed title={null} maxWidth={1260}>
      <section ref={workspaceRef} tabIndex={-1} aria-labelledby="workspace-title" className="focus:outline-none">
        <button type="button" onClick={() => askToLeave("back")} className="mb-3 inline-flex cursor-pointer items-center gap-2 rounded-md py-1.5 text-sm font-bold text-gray-500 transition-colors hover:text-brand-blue focus-visible:outline-2 focus-visible:outline-brand-blue">
          <span aria-hidden="true">←</span>쟁점 확정으로
        </button>

        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 id="workspace-title" className="font-thin [word-break:keep-all] text-[clamp(1.4rem,3.4vw,2rem)] leading-[1.3] tracking-[-0.04em] text-[#0f1b3d]">
              출신국정보 <strong className="font-bold text-brand-blue">조사</strong>
            </h1>
            <p className="mt-2 break-keep text-[0.95rem] leading-relaxed text-gray-500">
              {[input.country, input.region, input.period ? `${input.period}년` : null, `쟁점 ${input.issues.length}개`].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span role="status" className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ${running ? "bg-secondary-50 text-brand-blue" : state.error || state.status === "stopped" ? "bg-primary-lightest text-primary-deep" : "bg-emerald-50 text-emerald-800"}`}>
              {running && <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-brand-blue" />}
              {status}{state.elapsedMs !== null && state.elapsedMs > 0 ? ` · ${Math.round(state.elapsedMs / 1000)}초` : ""}
            </span>
            {state.status === "running" && <button type="button" onClick={stop} className={QUIET_BTN}>조사 중지</button>}
            {!running && (state.error || state.status === "stopped") && <button type="button" onClick={() => askToLeave("restart")} className={SOFT_BTN}>다시 조사하기</button>}
          </div>
        </header>

        <nav aria-label="조사와 근거 검토" className="mt-6 flex gap-6 border-b border-gray-200">
          {panels.map(item => (
            <button key={item.id} type="button" aria-current={view === item.id ? "page" : undefined} onClick={() => navigate(item.id)}
              className={`-mb-px flex cursor-pointer items-baseline gap-2 border-b-2 px-1 pb-3 pt-1 transition-colors focus-visible:outline-2 focus-visible:outline-brand-blue ${view === item.id ? "border-brand-blue text-brand-blue" : "border-transparent text-gray-500 hover:text-gray-800"}`}>
              <span className="break-keep text-base font-bold">{item.title}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${view === item.id ? "bg-secondary-50" : "bg-gray-100"}`}>{item.count}</span>
            </button>
          ))}
        </nav>

        {state.error && (
          <div role="alert" className="mt-4 rounded-xl border border-primary-lighter bg-primary-lightest px-4 py-3 text-sm leading-relaxed text-primary-deep break-keep">{state.error.message}</div>
        )}
        {state.status === "stopped" && (
          <p className="mt-4 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm leading-relaxed text-gray-700">중지 전까지 확보한 문서와 근거를 검토할 수 있습니다.</p>
        )}
        {pending && (
          <section aria-label="조사 종료 확인" className="mt-4 rounded-xl border border-primary-lighter bg-primary-lightest px-4 py-3 text-sm leading-relaxed text-primary-deep">
            <p className="break-keep">{pending === "restart" ? "새로 조사하면 현재 카드의 판정과 채택이 초기화됩니다." : "쟁점 확정으로 돌아가면 현재 조사가 종료됩니다."}{adoptedCards.length > 0 ? " 채택한 근거는 먼저 내보낼 수 있습니다." : ""}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={() => setPending(null)} className={QUIET_BTN}>계속 검토</button>
              <button type="button" onClick={pending === "restart" ? restart : onBack} className={`${PRIMARY_SM_BTN} !py-1.5`}>{pending === "restart" ? "새로 조사" : "쟁점 확정으로 이동"}</button>
            </div>
          </section>
        )}

        <div className="mt-5" hidden={view !== "progress"}>
          <ResearchProgress state={state} issues={reviewedIssues} onReviewSource={reviewSource} />
        </div>
        <div className="mt-5" hidden={view !== "review"}>
          <EvidenceReview key={source?.docId ?? "all-documents"} cards={state.cards} issues={reviewedIssues} support={state.support}
            active={view === "review"} running={running} source={source} adopted={adoptedIds} judgments={displayedJudgments} onClearSource={() => setSource(null)}
            onToggle={toggle} onJudge={judge} />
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
      </section>

      <div className={`${adoptedCards.length ? "sticky bottom-0 z-10" : ""} mt-5 rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-sm sm:px-5`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <p className="font-bold text-gray-900">채택 {adoptedCards.length}개 <span className="ml-2 font-medium text-gray-600">판정 {reviewedCount} / {state.cards.length}</span></p>
            <p role="status" className="mt-1 text-xs text-gray-600">{downloadMessage || "발췌·번역·출처·해시를 ZIP으로 저장합니다."}</p>
          </div>
          <button type="button" disabled={adoptedCards.length === 0} onClick={exportCards}
            className={PRIMARY_SM_BTN}>
            채택 근거 내보내기
          </button>
        </div>
      </div>
    </StepShell>
  );
}
