"use client";

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import StepShell, { StepNavContext } from "./StepShell";
import { PRIMARY_SM_BTN, QUIET_BTN } from "@/components/ui/outlineButton";
import ResearchOrb from "@/components/research/ResearchOrb";
import EvidenceReview from "@/components/research/EvidenceReview";
import ResearchProgress from "@/components/research/ResearchProgress";
import { DEFAULT_EXHIBIT_NUMBERING, type ExhibitNumbering } from "@/lib/submission/evidencePackage";
import SubmissionPackage from "@/components/research/SubmissionPackage";
import { withSubmissionCorrection, type SubmissionCorrection } from "@/lib/research/submissionMetadata";
import { reviewCards, useResearch } from "@/components/research/useResearch";
import ResearchMeter from "@/components/research/ResearchMeter";
import { useWaitingMessage } from "@/components/research/useWaitingMessage";
import { researchIssues } from "@/lib/interview/caseConditions";
import { countryFlagCode } from "@/lib/countryFlags";
import "flag-icons/css/flag-icons.min.css";
import { evidenceIdentity } from "@/lib/research/evidenceIdentity";
import { MAX_ISSUES } from "@/lib/research/researchApi";
import { cardsForReview } from "@/lib/research/score";
import type { DocRow, EvidenceCard, ResearchInput } from "@/lib/research/types";
import { planReuse, type ResearchResult } from "@/lib/research/reuse";
import { caseIdFromPath, casePath, HOME_PATH, issueFromSearch, setPath } from "@/lib/caseUrl";
import { createCase, downloadOriginal, saveCard, saveReview, saveRun, uploadOriginal, type StoredRun } from "@/lib/caseStore/store";
import { useCaseOrg } from "@/lib/caseStore/useCaseOrg";

type PendingAction = "back" | "home";

/** 조사 화면을 떠나거나 새로 조사하기 전에 화면 위쪽에 보이는 확인 줄의 글 */
const LEAVE_TEXT: Record<PendingAction, { title: string; warn: string; go: string }> = {
  // 쟁점 확정으로 돌아가도 끝난 결과는 남으므로(다시 시작하면 그대로 보여 준다) 진행 중일 때만 묻는다
  back: { title: "쟁점 확정으로 돌아갈까요?", warn: "진행 중인 조사가 중지돼요.", go: "돌아가기" },
  home: { title: "처음으로 돌아갈까요?", warn: "지금 조사가 종료돼요.", go: "처음으로" },
};
type ReviewSource = { docId: string; title: string; issueId: string };

type SaveState = "idle" | "saving" | "saved" | "failed";

/** 끝난 조사의 결과와 검토 상태 — 쟁점 확정으로 돌아갔다가 다시 시작할 때 이어 쓴다 */
export interface ResearchSnapshot {
  input: ResearchInput;
  result: ResearchResult;
  /** 채택한 근거의 정체성(evidenceIdentity) */
  adopted: string[];
  corrections: Record<string, SubmissionCorrection>;
  numbering: ExhibitNumbering;
  caseId: string | null;
  runId: string | null;
}

export default function ResearchStep({ issues: rawIssues, exportIssues: rawExportIssues, conditions, onBack, resume, previous, onSnapshot }: {
  issues: string[];
  exportIssues: string[];
  conditions: { country: string | null; region: string | null; period: string | null };
  onBack: () => void;
  /** 저장해 둔 조사 결과를 다시 여는 경우 — 새로 조사하지 않고 이 결과로 시작한다 */
  resume?: StoredRun;
  /** 이 사건에서 바로 전에 끝낸 조사 — 고친 게 없으면 그대로 보여 주고, 바뀐 쟁점만 다시 조사한다 */
  previous?: ResearchSnapshot | null;
  /** 조사가 끝났거나 채택·보완값이 바뀔 때마다 지금 결과를 알린다 (다음에 previous로 돌려받는다) */
  onSnapshot?: (snapshot: ResearchSnapshot) => void;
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
  // 이전 조사를 얼마나 이어 쓸지 — 화면을 처음 열 때 한 번만 정한다 (다시 열어 둔 결과(resume)가 있으면 그것이 먼저)
  const [reuse] = useState(() => (!resume && input && previous ? planReuse(previous, input) : null));
  const reused = reuse && previous ? { ...reuse, previous } : null;
  const { state, start, stop, fill } = useResearch(
    input,
    resume ?? (reuse && !reuse.request ? { status: "done", error: null, ...reuse.carried } : undefined),
  );
  /** 상태 줄 아래 안내: 이전 결과를 이어 썼는지, 추가 조사로 무엇을 더했는지 */
  const [reuseNote, setReuseNote] = useState<"all" | "partial" | "more" | null>(reuse ? (reuse.request ? "partial" : "all") : null);
  const [source, setSource] = useState<ReviewSource | null>(null);
  const [adopted, setAdopted] = useState<Set<string>>(() => {
    if (reused) {
      // 그대로인 쟁점에서 채택했던 근거는 계속 채택해 둔다 (쟁점 번호가 바뀌었으면 새 번호로)
      return new Set(reused.previous.adopted.flatMap((key) => {
        const to = reused.identityMap.get(key);
        return to ? [to] : [];
      }));
    }
    const ids = new Set(resume?.adoptedCardIds);
    return new Set(resume?.cards.filter(card => ids.has(card.id)).map(evidenceIdentity));
  });
  const [pending, setPending] = useState<PendingAction | null>(null);
  /** 추가 조사를 시작할 때 이미 있던 카드 id — 여기 없는 카드가 "새로 찾음"이다 (추가 조사 전에는 null) */
  const [freshFrom, setFreshFrom] = useState<ReadonlySet<string> | null>(null);
  // 첫 화면으로: 다시 연 결과는 목록으로 돌아가고, 새 조사는 업로드 단계로 간다(입력해 둔 내용은 남는다)
  const nav = useContext(StepNavContext);
  const goHome = resume ? onBack : nav ? () => nav.go("upload") : null;
  const [numberingInput, setNumbering] = useState(resume?.review.numbering ?? reused?.previous.numbering ?? DEFAULT_EXHIBIT_NUMBERING);
  const [corrections] = useState<Record<string, SubmissionCorrection>>(resume?.review.corrections ?? reused?.previous.corrections ?? {});
  // ── 저장: 기관 구성원으로 들어온 경우에만. 조사가 끝나면 새 실행으로 저장하고, 채택·보완값이 바뀌면 덮어쓴다 ──
  const org = useCaseOrg();
  const caseIdRef = useRef<string | null>(resume?.caseId ?? reused?.previous.caseId ?? null);
  // 이전 결과를 쟁점 번호까지 그대로 이어 쓰면 같은 실행에 이어 저장한다. 번호가 바뀌었거나 일부를 새로 조사하면 새 실행으로 저장한다
  const runIdRef = useRef<string | null>(resume?.runId ?? (reused?.sameIds ? reused.previous.runId : null));
  /** 방금 끝난 조사가 아직 저장 전인가 (다시 연 결과는 이미 저장돼 있다) */
  const unsavedRunRef = useRef(!!reused && !reused.request && !reused.sameIds);
  const uploadedRef = useRef<Set<string>>(new Set());
  const [saveState, setSaveState] = useState<SaveState>(resume || runIdRef.current ? "saved" : "idle");
  // ── 주소: 저장된 조사는 `/cases/<사건ID>?issue=<쟁점>`으로 다시 열거나 공유할 수 있다 ──
  /** 지금 고른 쟁점 탭 (null = 모든 쟁점). 주소로 연 결과면 주소의 쟁점으로 시작한다 */
  const [issueTab, setIssueTab] = useState<string | null>(() =>
    resume && typeof window !== "undefined" && caseIdFromPath(window.location.pathname) === resume.caseId.toLowerCase()
      ? issueFromSearch(window.location.search)
      : null,
  );
  const onIssueChange = useCallback((issue: string) => setIssueTab(issue === "all" ? null : issue), []);
  useEffect(() => {
    // 저장이 끝난 뒤에만 사건 주소로 바꾼다 — 그 전에 새로고침하면 열 결과가 없다
    if (saveState === "saved" && caseIdRef.current) setPath(casePath(caseIdRef.current, issueTab));
  }, [saveState, issueTab]);
  useEffect(() => {
    if (resume) return; // 다시 연 결과에서 나갈 때는 IntakeFlow가 주소를 바꾼다
    // 새 조사 화면을 떠나면(쟁점 확정·업로드로) 첫 주소로 돌린다 — 그 단계들은 주소로 되살릴 수 없다
    return () => setPath(HOME_PATH);
  }, [resume]);
  /** 보관소에서 다시 받은 원문 (다시 연 결과의 제출 서류용) */
  const [storedOriginals, setStoredOriginals] = useState<Record<string, Blob>>({});
  const progressRef = useRef<HTMLElement>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  const exportDialog = useRef<HTMLDialogElement>(null);
  /** 내보내기 창을 연 시각 — 열 때마다 창 안의 상태(완료 화면·파일 이름)를 새로 시작한다 */
  const [exportOpenedAt, setExportOpenedAt] = useState<Date | null>(null);

  useEffect(() => {
    if (!input || state.status !== "idle") return;
    // 이전 결과가 일부 있으면 바뀐 쟁점만 조사한다
    const partial = reuse?.request ? { request: reuse.request, base: reuse.carried } : undefined;
    const scheduled = setTimeout(() => { void start(partial); }, 0);
    return () => clearTimeout(scheduled);
  }, [input, state.status, start, reuse]);

  const running = state.status === "running" || state.status === "idle";
  // 검토 대상에서 빼는 카드: 일반 정황(배경), 조사 중 아직 번역·설명이 덜 채워진 것,
  // 근거가 25개 이상인 쟁점의 타당성 60% 미만(채택한 근거는 남긴다) — 문서 목록·카드 수·채택 모두 이 목록을 따른다
  const cards = useMemo(
    () => cardsForReview(reviewCards(state), card => adopted.has(evidenceIdentity(card))),
    [state, adopted],
  );
  const freshIds = useMemo(
    () => new Set(freshFrom ? cards.flatMap(card => freshFrom.has(card.id) ? [] : [card.id]) : []),
    [cards, freshFrom],
  );
  const identities = useMemo(() => new Map(cards.map(card => [card.id, evidenceIdentity(card)])), [cards]);
  const adoptedIds = useMemo(
    () => new Set([...identities].flatMap(([id, key]) => adopted.has(key) ? [id] : [])),
    [identities, adopted],
  );
  const selectedByEvidence = new Map(cards.filter(card => adoptedIds.has(card.id)).map(card => [identities.get(card.id), card]));
  const adoptedCards = [...selectedByEvidence.values()];
  // 제출 서류(갑호증·증거설명서)에는 변호사가 원문에서 확인해 채운 값을 반영한다
  const submissionCards = adoptedCards.map(card => withSubmissionCorrection(card, corrections[card.sha256]));
  const submissionItems = submissionCards.map(card => ({ card, issueLabel: `${card.issueId}. ${exportIssues[Number(card.issueId) - 1] ?? ""}` }));
  const originals = useMemo(() => ({ ...storedOriginals, ...state.originals }), [storedOriginals, state.originals]);
  /** 채택·보완값·호증 번호의 현재 모습 — 마지막으로 저장한 것과 같으면 다시 저장하지 않는다 */
  const reviewSignature = useMemo(
    () => JSON.stringify([[...adoptedIds].sort(), corrections, numberingInput]),
    [adoptedIds, corrections, numberingInput],
  );
  const savedSignatureRef = useRef<string | null>(resume ? reviewSignature : null);

  useEffect(() => {
    if (state.status === "running") unsavedRunRef.current = true;
  }, [state.status]);

  /** 조사 뒤 다시 채운 카드 중 아직 저장소에 반영하지 못한 것 (실행 저장이 끝나야 반영할 수 있다) */
  const filledCardsRef = useRef<EvidenceCard[]>([]);
  const saveFilledCards = () => {
    const runId = runIdRef.current;
    if (!org || !runId || filledCardsRef.current.length === 0) return;
    const cards = filledCardsRef.current.splice(0);
    Promise.all(cards.map(card => saveCard(runId, card))).then(() => setSaveState("saved"), () => setSaveState("failed"));
  };
  /** 번역·설명이 빈 카드 한 장을 다시 채운다. 쟁점은 조사에 보낸 비식별 문장을 쓴다 */
  async function fillCard(card: EvidenceCard): Promise<boolean> {
    const issue = input?.issues.find(item => item.id === card.issueId)?.text;
    if (!issue) return false;
    const filled = await fill(card, issue);
    if (!filled) return false;
    filledCardsRef.current.push(filled);
    saveFilledCards();
    return true;
  }

  // 조사가 끝났을 때(완료·중지·오류) 한 번 저장한다
  useEffect(() => {
    if (!org || !input || !unsavedRunRef.current) return;
    if (state.status !== "done" && state.status !== "stopped" && state.status !== "error") return;
    if (state.docs.length === 0 && state.cards.length === 0) return; // 남길 결과가 없다
    unsavedRunRef.current = false;
    let alive = true;
    const signature = reviewSignature;
    setSaveState("saving");
    (async () => {
      caseIdRef.current ??= await createCase(org.id, input.issues.map(issue => issue.text), { country: input.country, region: input.region, period: input.period });
      runIdRef.current = await saveRun(org.id, caseIdRef.current, {
        status: state.status as "done" | "stopped" | "error",
        docs: state.docs, cards: state.cards, adoptedCardIds: adoptedIds,
        error: state.error, elapsedMs: state.elapsedMs,
        review: { corrections, numbering: numberingInput },
      });
    })().then(() => {
      savedSignatureRef.current = signature;
      if (alive) setSaveState("saved");
      saveFilledCards();
    }, () => { if (alive) setSaveState("failed"); });
    return () => { alive = false; };
    // 조사 상태가 끝남으로 바뀔 때만 — 그 뒤의 채택·보완값 변경은 아래 효과가 저장한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org, state.status]);

  // 채택·보완값·호증 번호가 바뀌면 잠시 뒤 저장한다
  useEffect(() => {
    const runId = runIdRef.current;
    if (!org || !runId || running || savedSignatureRef.current === reviewSignature) return;
    const timer = setTimeout(() => {
      saveReview(runId, adoptedIds, { corrections, numbering: numberingInput }).then(() => {
        savedSignatureRef.current = reviewSignature;
        setSaveState("saved");
      }, () => setSaveState("failed"));
    }, 700);
    return () => clearTimeout(timer);
    // 내용이 바뀐 때만 — reviewSignature가 adoptedIds·corrections·numberingInput을 대표한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org, running, reviewSignature, saveState]);

  // 원문 보관: 이 화면에서 조사해 받은 원문은 채택 여부와 상관없이 모두 기관 보관소에 올린다 (채택한 것부터).
  // 원문은 조사한 화면에만 있으므로, 채택한 것만 올리면 다시 연 조사에서 나중에 채택한 근거는 원문이 없다.
  // 다시 연 결과에서는 채택한 근거의 원문을 보관소에서 받아 온다.
  useEffect(() => {
    if (!org || running) return;
    const adoptedDigests = new Set(adoptedCards.map(card => card.sha256));
    for (const digest of new Set([...adoptedDigests, ...Object.keys(state.originals)])) {
      if (uploadedRef.current.has(digest)) continue;
      const fresh = state.originals[digest];
      if (fresh) {
        uploadedRef.current.add(digest);
        uploadOriginal(org.id, digest, fresh).catch(() => { uploadedRef.current.delete(digest); });
      } else if (!storedOriginals[digest]) {
        uploadedRef.current.add(digest);
        downloadOriginal(org.id, digest).then(blob => {
          if (blob) setStoredOriginals(current => ({ ...current, [digest]: blob }));
        }, () => undefined);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org, running, adoptedIds, state.originals]);

  // 오류 없이 끝난 조사만 다음에 이어 쓸 수 있게 알린다 (채택·보완값·저장 id가 바뀔 때도)
  useEffect(() => {
    if (!onSnapshot || !input || state.status !== "done" || state.error) return;
    onSnapshot({
      input,
      result: { docs: state.docs, cards: state.cards, support: state.support, plans: state.plans, originals, elapsedMs: state.elapsedMs },
      adopted: [...adopted],
      corrections,
      numbering: numberingInput,
      caseId: caseIdRef.current,
      runId: runIdRef.current,
    });
  }, [onSnapshot, input, state, originals, adopted, corrections, numberingInput, saveState]);

  const reviewedIssues = input?.issues.map((item, index) => ({ id: item.id, text: issues[index] ?? item.text })) ?? [];
  const waiting = useWaitingMessage(state, running);
  const status = running ? waiting.message
    : state.status === "stopped" ? "조사를 중지했어요"
    : state.error ? (cards.length ? "조사를 일부 마쳤어요" : "조사를 마치지 못했어요")
    : "조사를 마쳤어요";
  const elapsedSec = state.elapsedMs ? Math.round(state.elapsedMs / 1000) : null;
  // 한 줄 요약 대신 큰 숫자 칸으로 보여 준다. 걸린 시간은 조사가 끝나야 나온다
  const summaryStats = [
    { label: "찾은 문서", value: state.docs.length, unit: "건", strong: false },
    { label: "근거 카드", value: cards.length, unit: "개", strong: true },
    ...(elapsedSec === null ? [] : [{ label: "걸린 시간", value: elapsedSec, unit: "초", strong: false }]),
  ];

  function reviewSource(doc: DocRow, issueId: string) {
    if (!doc.docId) return;
    setSource({ docId: doc.docId, title: doc.title || doc.url, issueId });
    reviewRef.current?.focus();
  }

  /**
   * 추가 조사: 모든 쟁점을 다시 조사하되 지금 결과를 깔고 시작해 새로 찾은 근거만 더한다.
   * 웹 검색·AI 선별은 돌릴 때마다 조금씩 달라서, 지우고 새로 하면 지난번의 좋은 근거와 채택 표시를 잃는다 (QA 위니).
   * 채택·호증 번호·보완값은 그대로 두고, 쌓인 결과 전체를 같은 사건의 새 실행으로 저장한다.
   */
  function researchMore() {
    if (!input) return;
    const base: ResearchResult = {
      docs: state.docs, cards: state.cards, support: state.support, plans: state.plans, originals, elapsedMs: null,
    };
    setPending(null);
    setReuseNote("more");
    setSource(null);
    setFreshFrom(new Set(state.cards.map(card => card.id)));
    runIdRef.current = null;
    setSaveState("idle");
    progressRef.current?.focus();
    void start({ request: input, base });
  }

  function leave(action: PendingAction) {
    if (action === "home") goHome?.();
    else onBack();
  }

  function askToLeave(action: PendingAction) {
    // 쟁점 확정으로 돌아가면 결과·채택이 남는다(다시 시작하면 그대로 보여 준다) — 그때는 진행 중일 때만 묻는다
    const keepsResult = action === "back" && !resume;
    if (keepsResult ? running : adoptedCards.length || running) setPending(action);
    else leave(action);
  }

  // 저장해 둔 조사를 다시 연 화면에서는 "이전"이 처음 화면으로 나간다 — 그때는 처음으로 돌아갈 때의 글을 쓴다
  const leaveText = pending ? LEAVE_TEXT[resume && pending === "back" ? "home" : pending] : null;

  function toggle(id: string) {
    const key = identities.get(id);
    if (!key) return;
    setAdopted(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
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
    <StepShell current="confirm" hideProgress title={null} maxWidth={1260} onLogo={goHome ? () => askToLeave(resume ? "back" : "home") : undefined}>
      {/*
        넓은 화면은 2열 × 3줄 격자: 1줄 = [제목] [COI 검토·쟁점 탭·보기 도구], 2줄 = 알림(양쪽), 3줄 = [조사 현황] [근거 카드].
        같은 줄에 두어 오른쪽 근거 카드가 왼쪽 조사 현황 카드와 같은 높이에서 시작한다. 1줄 오른쪽은 로고 높이까지 끌어올린다.
      */}
      <section aria-labelledby="workspace-title"
        className="grid items-start gap-x-5 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
        <button type="button" onClick={() => askToLeave("back")} className="mb-4 rounded-md py-2 text-sm font-bold text-gray-700 hover:text-secondary-700 focus-visible:outline-2 focus-visible:outline-secondary-700">
          <span aria-hidden="true" className="mr-2">←</span>{resume ? "처음으로" : "쟁점 확정으로"}
        </button>

        <header className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:gap-x-7">
          <h1 id="workspace-title" className="break-keep text-2xl font-bold leading-tight tracking-tight text-gray-900 sm:text-3xl">출신국정보 조사</h1>
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
            {input.country.split(/\s*·\s*/).map((country, index) => {
              const code = countryFlagCode(country);
              return (
                <span key={`${index}:${country}`} className="inline-flex min-w-0 items-center gap-2.5 text-xl font-bold leading-tight tracking-tight text-gray-900 sm:text-2xl">
                  {code && <span aria-hidden="true" className={`fi fi-${code} shrink-0 rounded-sm text-2xl ring-1 ring-gray-200 sm:text-3xl`} />}
                  <span className="break-keep [overflow-wrap:anywhere]">{country}</span>
                </span>
              );
            })}
          </div>
        </header>
        </div>

        <div className="min-w-0 lg:col-span-2 lg:row-start-2">
        {state.error && (
          <div role="alert" className="mt-4 rounded-xl border border-primary-lighter bg-primary-lightest px-4 py-3 text-sm leading-relaxed text-primary-deep break-keep">{state.error.message}</div>
        )}
        {/* 떠나기·새로 조사 확인 — 화면을 막지 않고 제자리에서 묻는다. 모양은 인터뷰의 확인(흰 카드 + 제목 + 설명 + 취소/진행)과 같다 */}
        {pending && leaveText && (
          <section aria-labelledby="leave-title" className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl border border-secondary-100 bg-white px-5 py-4 shadow-[0_14px_40px_-24px_rgb(15_27_61/0.35)]">
            <div className="min-w-0 break-keep">
              <h2 id="leave-title" className="text-base font-bold leading-snug tracking-tight text-gray-900">{leaveText.title}</h2>
              <p className="mt-1 text-sm leading-relaxed text-gray-600">
                {leaveText.warn}{adoptedCards.length > 0 && (pending !== "back" || resume) ? " 채택한 근거는 먼저 내보낼 수 있어요." : ""}
              </p>
            </div>
            <div className="flex flex-none gap-2">
              <button type="button" onClick={() => setPending(null)} className={`${QUIET_BTN} !px-4 !py-2.5`}>계속 검토</button>
              <button type="button" onClick={() => leave(pending)} className={PRIMARY_SM_BTN}>{leaveText.go}</button>
            </div>
          </section>
        )}
        </div>

          <aside ref={progressRef} tabIndex={-1} aria-label="조사 현황"
            className="mt-5 min-w-0 lg:col-start-1 lg:row-start-3 rounded-3xl border border-secondary-100 bg-white/90 shadow-[0_14px_40px_-24px_rgb(15_27_61/0.35)] lg:sticky lg:top-5 lg:max-h-[calc(100dvh-2.5rem)] lg:overflow-y-auto">
            <div className="flex flex-col items-center gap-4 px-4 py-6 text-center">
              <ResearchOrb size={72} running={running} />
              <div role="status">
                <p key={running ? waiting.key : status} className={`${running ? "research-msg-cycle" : "research-msg"} break-keep text-base font-bold leading-relaxed text-gray-900`}>{status}</p>
                {reuseNote && (
                  <p className="mt-1 break-keep text-xs leading-relaxed text-secondary-700">
                    {reuseNote === "all" ? "고친 내용이 없어 이전 조사 결과를 그대로 보여 드려요"
                      : reuseNote === "more" ? (running ? "이전 근거는 그대로 두고 더 찾고 있어요"
                        : freshIds.size ? `이전 근거는 그대로 두고 새 근거 ${freshIds.size}개를 더했어요` : "이전 근거는 그대로 두었어요. 새로 찾은 근거는 없어요")
                      : running ? "바뀐 쟁점만 새로 조사하고 있어요" : "바뀐 쟁점만 새로 조사했어요"}
                  </p>
                )}
                {org && saveState !== "idle" && (
                  <p className={`mt-1 break-keep text-xs leading-relaxed ${saveState === "failed" ? "font-bold text-primary-deep" : "text-gray-500"}`}>
                    {saveState === "saving" ? "저장하는 중…" : saveState === "failed" ? "저장하지 못했어요. 연결을 확인해 주세요." : `${org.name}에 저장됨`}
                  </p>
                )}
              </div>
              {running && <ResearchMeter stages={state.stages} docs={state.docs} />}
              {(!running || state.docs.length > 0 || cards.length > 0) && (
                <dl className="grid w-full divide-x divide-gray-200 border-y border-gray-200 py-3.5" style={{ gridTemplateColumns: `repeat(${summaryStats.length}, minmax(0, 1fr))` }}>
                  {summaryStats.map(stat => (
                    <div key={stat.label} className="flex flex-col-reverse">
                      <dt className="mt-0.5 text-xs text-gray-600">{stat.label}</dt>
                      <dd className={`text-[1.375rem] font-bold leading-tight tracking-tight tabular-nums ${stat.strong ? "text-secondary-700" : "text-gray-900"}`}>
                        {stat.value}<span className={`text-[0.8125rem] font-medium ${stat.strong ? "" : "text-gray-600"}`}>{stat.unit}</span>
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {state.status === "running" && (
                <button type="button" onClick={stop}
                  // 마우스를 올리면 빨간 글씨·아이콘 + 분홍빛 바탕·테두리 — 멈추는 버튼임을 알린다
                  className="btn-press flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[14px] border border-gray-200 bg-white text-sm font-bold text-gray-700 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 focus-visible:outline-2 focus-visible:outline-red-500">
                  <svg aria-hidden="true" className="size-3.5" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="5" y="5" width="14" height="14" rx="3" />
                  </svg>
                  조사 중지
                </button>
              )}
              {!running && (
                <button type="button" onClick={researchMore}
                  className="btn-press flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[14px] bg-secondary-50 text-sm font-bold text-secondary-700 hover:bg-secondary-100 focus-visible:outline-2 focus-visible:outline-secondary-700">
                  <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 11a8 8 0 1 0-2.3 6" />
                    <path d="M20 4v7h-7" />
                  </svg>
                  추가 조사하기
                </button>
              )}
            </div>
            {(state.docs.length > 0 || !running) && (
              <ResearchProgress documents={state.docs} cards={cards} issues={reviewedIssues}
                running={running} selected={source} onReviewSource={reviewSource} />
            )}
          </aside>

            <EvidenceReview key={source ? `${source.issueId}:${source.docId}` : "all-documents"} cards={cards} issues={reviewedIssues}
              running={running} source={source} adopted={adoptedIds} adoptedCount={adoptedCards.length} fresh={freshIds}
              onClearSource={() => { setSource(null); setIssueTab(null); }}
              initialIssue={issueTab} onIssueChange={onIssueChange} onToggle={toggle} onFill={fillCard}
              onExport={() => { setExportOpenedAt(new Date()); exportDialog.current?.showModal(); }}
              bodyRef={reviewRef}
              layout={{
                // 넓은 화면: 섹션 상자를 없애(contents) 윗부분·아랫부분을 바깥 격자에 직접 놓는다
                section: "mt-5 lg:mt-0 lg:contents",
                head: "lg:col-start-2 lg:row-start-1 lg:-mt-16",
                body: "lg:col-start-2 lg:row-start-3 lg:mt-5",
              }} />
      </section>

      <dialog ref={exportDialog} aria-labelledby="export-title"
        className="m-auto w-[94vw] max-w-2xl overflow-hidden rounded-2xl border border-gray-200 bg-white text-gray-900 shadow-xl backdrop:bg-gray-900/40">
        <div className="flex max-h-[88dvh] flex-col">
          <header className="flex items-start justify-between gap-4 border-b border-gray-200 px-5 py-4 sm:px-6">
            <div>
              <h2 id="export-title" className="text-xl font-bold tracking-tight">채택 근거 내보내기</h2>
              <p className="mt-1 break-keep text-sm text-gray-600">채택한 근거 {adoptedCards.length}개로 제출 서류를 만들어요.</p>
            </div>
            <button type="button" aria-label="닫기" onClick={() => exportDialog.current?.close()}
              className="grid size-9 shrink-0 place-items-center rounded-full text-xl text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-secondary-700">×</button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
            {adoptedCards.length === 0 ? (
              <p className="break-keep text-sm leading-relaxed text-gray-600">근거 카드에서 <strong className="text-gray-900">근거 채택</strong>을 누르면 여기에서 제출 서류를 만들 수 있어요.</p>
            ) : exportOpenedAt && (
              <SubmissionPackage key={exportOpenedAt.getTime()} items={submissionItems} originals={originals} running={running}
                numberingInput={numberingInput} onNumbering={setNumbering}
                country={input.country} openedAt={exportOpenedAt} onClose={() => exportDialog.current?.close()}
                // 내려받기를 마친 뒤라 묻지 않고 바로 첫 화면으로 간다
                onHome={goHome ? () => { exportDialog.current?.close(); goHome(); } : undefined} />
            )}
          </div>
        </div>
      </dialog>
    </StepShell>
  );
}
