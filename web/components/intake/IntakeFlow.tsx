"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyMasks, carryOverMasks, detectMasks, extract, sameFiles, type Extracted, type Mask } from "@/lib/deid";
import StepShell, { PrimaryButton, StepNavContext, type StepKey } from "./StepShell";
import UploadStep from "./UploadStep";
import { materialOf, readUploads, type Material, type UploadItem } from "./uploadItems";
import DeidStep from "./DeidStep";
import type { ScanBoxes } from "./PdfMaskPreview";
import type { FileOcr } from "@/lib/ocr";
import AnalyzeStep from "./AnalyzeStep";
import InterviewStep, { MATERIAL_CHANGED_DONE_TEXT, MATERIAL_CHANGED_TEXT, type InterviewState, type QA } from "./InterviewStep";
import ConfirmStep from "./ConfirmStep";
import ResearchStep from "./ResearchStep";
import SavedCases from "./SavedCases";
import { loadLatestRun, type StoredRun } from "@/lib/caseStore/store";
import { caseIdFromPath, casePath, HOME_PATH, setPath } from "@/lib/caseUrl";
import type { AnalysisSource } from "@/lib/analyzeApi";
import { EMPTY_FACTS, type InterviewFacts } from "@/lib/interview/api";

/** 분석 결과에 기대는 단계 — 가릴 내용이 바뀌면 다시 분석하기 전까지 잠근다 */
const AFTER_ANALYSIS: StepKey[] = ["analyze", "interview", "confirm"];

/**
 * COI 조사 시작 흐름:
 * 파일 업로드 → 브라우저 내 비식별화 → 사용자 확인 → AI 분석(체크) → 요약 → 파일 기반 인터뷰 → 쟁점 확정.
 * 원본(rawText)과 마스킹 매핑은 이 컴포넌트(브라우저) 안에만 있고, 비식별된 maskedText만 다음 단계로 넘어간다.
 *
 * 단계 이동: 상단 진행 표시에서 "가 본 단계"(reached)로만 이동할 수 있다. 앞 단계로 돌아갔다가
 * 다시 가 본 단계로 돌아올 수 있고, 그동안 인터뷰 대화는 유지된다.
 * 자료를 새로 올리거나 가릴 내용을 바꾸면 그 뒤 단계는 다시 잠기고 새로 분석한다. 이미 나눈 인터뷰 대화는 남기고,
 * AI는 바뀐 자료까지 읽고 이어서 묻는다. 인터뷰 화면에서도 파일을 더 올릴 수 있다(읽은 뒤 비식별 → 분석 → 인터뷰로 돌아온다).
 *
 * 주소: 저장된 조사 결과만 주소(`/cases/<사건ID>`)를 가진다 — 새로고침·링크 공유로 다시 열 수 있다.
 * 업로드~쟁점 확정 단계는 원문을 서버에 두지 않으므로 주소로 되살릴 수 없다. 대신 새로고침·닫기 전에 묻는다.
 */
export default function IntakeFlow({ initialCaseId }: { initialCaseId?: string } = {}) {
  const [step, setStep] = useState<StepKey>("upload");
  const [reached, setReached] = useState<StepKey[]>(["upload"]);
  const [rawText, setRawText] = useState("");
  const [, setFileName] = useState("");
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  /** 스캔본(글자 없는 PDF·사진)과 사용자가 쪽 이미지에 그린 가림 상자 — 브라우저 메모리에만 둔다 */
  const [scanFiles, setScanFiles] = useState<File[]>([]);
  /** 업로드 때 OCR로 한 번 읽은 스캔본 쪽 글자·낱말 상자 (pdfFiles에도 들어 있다) */
  const [ocrPages, setOcrPages] = useState<Map<File, FileOcr>>(new Map());
  const [scanBoxes, setScanBoxes] = useState<ScanBoxes>(new Map());
  /** 업로드 화면의 파일 목록 — 이전 단계로 돌아와도 남아 있어, 빠뜨린 파일만 더 올릴 수 있다 */
  const [uploadItems, setUploadItems] = useState<UploadItem[]>([]);
  /** 업로드 화면 입력창에 적은 사건 개요 — 파일 목록처럼 단계를 오가도 남는다 */
  const [uploadNote, setUploadNote] = useState("");
  /** 인터뷰 화면에서 올린 파일의 목록 id — 다 읽으면 비식별 화면으로 넘어간다 */
  const [attachIds, setAttachIds] = useState<string[]>([]);
  /** 저장해 둔 조사 결과를 다시 연 경우 — 업로드·인터뷰 단계 없이 바로 검토 화면을 보여 준다 */
  const [resumed, setResumed] = useState<StoredRun | null>(null);
  /** 주소로 연 사건을 불러오는 중(또는 열지 못함) */
  const [opening, setOpening] = useState<{ caseId: string; failed: boolean } | null>(() =>
    initialCaseId ? { caseId: initialCaseId, failed: false } : null,
  );
  /** 마지막 불러오기 요청 번호 — 늦게 온 응답이 그사이 바뀐 화면을 덮지 않게 한다 */
  const loadSeq = useRef(0);
  const [masks, setMasks] = useState<Mask[]>([]);
  const [maskedText, setMaskedText] = useState("");
  /** 마지막으로 분석한 비식별 텍스트 (같으면 다시 분석해도 대화를 지우지 않는다) */
  const [analyzedText, setAnalyzedText] = useState<string | null>(null);
  const [extracted, setExtracted] = useState<Extracted | null>(null);
  /** 마지막 분석을 AI로 했는지 규칙으로 했는지 (같은 글로 분석 화면에 돌아왔을 때 그대로 보여 준다) */
  const [analysisSource, setAnalysisSource] = useState<AnalysisSource>("ai");
  const [qa, setQa] = useState<QA[]>([]);
  /** 인터뷰에서 AI가 뽑은, 사용자가 말한 사실 (확정 화면 정리에 쓴다) */
  const [facts, setFacts] = useState<InterviewFacts>(EMPTY_FACTS);
  // 인터뷰 대화: 단계를 오가도 이어서 대화할 수 있게 여기 보관한다.
  const [interview, setInterview] = useState<InterviewState | null>(null);
  const saveInterview = useCallback((s: InterviewState) => setInterview(s), []);
  /** 파일 없이 직접 적은 글만으로 시작한 사건 — 비식별·분석을 건너뛰고, 인터뷰 요청을 마스킹하지 않는다 */
  const typedOnly = pdfFiles.length === 0 && scanFiles.length === 0;

  /** 지금 비식별 화면의 설정대로 가린 텍스트가 마지막 분석과 다르면, 분석 이후 단계는 잠근다 */
  const currentMasked = useMemo(() => (rawText ? applyMasks(rawText, masks) : null), [rawText, masks]);
  const stale = currentMasked !== null && analyzedText !== null && currentMasked !== analyzedText;
  const navReached = stale ? reached.filter((k) => !AFTER_ANALYSIS.includes(k)) : reached;

  /** 정상 진행(다음 단계 버튼)으로 단계에 들어갈 때 */
  function advance(k: StepKey) {
    setReached((r) => (r.includes(k) ? r : [...r, k]));
    setStep(k);
  }

  /**
   * 업로드 화면(또는 인터뷰 중에 올린 파일)에서 다 읽은 자료를 받는다.
   * 자료가 바뀌면 비식별 설정은 이어받고 분석은 새로 한다. 인터뷰 대화는 지우지 않는다.
   */
  function applyMaterial({ text, name, files, scans, ocrPages: ocr }: Material) {
    setFileName(name);
    // 파일 없이 글만 적은 경우: 비식별·분석 화면을 건너뛰고 바로 인터뷰로 간다
    const typedOnly = files.length === 0 && scans.length === 0;
    if (text === rawText && sameFiles([...pdfFiles, ...scanFiles], [...files, ...scans])) {
      // 파일도 적은 글도 바꾸지 않고 돌아온 것뿐 → 비식별 설정과 이후 단계를 그대로 둔다
      advance(typedOnly ? "interview" : "deid");
      return;
    }
    // 자료가 바뀜(파일 추가·삭제, 적은 글 수정) → 비식별 설정은 이어받고, 분석은 새로 한다
    setPdfFiles(files);
    setScanFiles(scans);
    setOcrPages(ocr);
    // 남아 있는 스캔본에 그린 상자만 이어받는다 — 마스킹이 연결된 상자는 그 위치 마스킹을 버리므로(carryOverMasks) 같이 버린다
    setScanBoxes(
      (prev) =>
        new Map(
          [...prev]
            .filter(([f]) => scans.includes(f) || ocr.has(f))
            .map(([f, pages]) => [f, Object.fromEntries(Object.entries(pages).map(([p, bs]) => [p, bs.filter((b) => !b.maskIds?.length)]))]),
        ),
    );
    setRawText(text);
    setExtracted(null);
    setAnalyzedText(null);
    if (typedOnly) {
      // 직접 적은 글은 마스킹하지 않고 그대로 쓴다 — 인터뷰 요청도 원문 그대로 보낸다(raw).
      // 분석 화면을 거치지 않으므로 규칙 추출(extract)로 국가·쟁점 후보만 잡아 둔다.
      setMasks([]);
      setMaskedText(text);
      setAnalyzedText(text);
      setExtracted(extract(text));
      setAnalysisSource("rules");
      setReached(["upload", "interview"]);
      setStep("interview");
      return;
    }
    setMasks(carryOverMasks(detectMasks(text), masks, text));
    setReached(["upload", "deid"]);
    setStep("deid");
  }

  /** 인터뷰 중에 고른 파일 — 업로드 목록에 넣어 읽기 시작한다 (전에 읽지 못한 파일 안내는 지운다) */
  function attachFiles(files: File[]) {
    setAttachIds(readUploads(files, setUploadItems));
  }

  // 인터뷰 중에 올린 파일을 다 읽었으면, 업로드 목록 전체(+적은 글)를 새 자료로 비식별 화면에 넘긴다.
  // 하나도 읽지 못했으면 인터뷰 화면에 이유를 남겨 둔다
  useEffect(() => {
    const attached = uploadItems.filter((it) => attachIds.includes(it.id));
    if (attached.length === 0 || attached.some((it) => it.status === "reading")) return;
    if (!attached.some((it) => it.status === "ready")) return;
    setAttachIds(attached.filter((it) => it.status === "error").map((it) => it.id));
    applyMaterial(materialOf(uploadItems, uploadNote));
    // 읽기 상태가 바뀔 때만 — applyMaterial은 그때의 자료로 부른다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadItems, attachIds]);


  const nav = useMemo(() => ({ reached: navReached, go: (k: StepKey) => setStep(k) }), [navReached]);

  /** 주소의 사건을 불러와 검토 화면으로 연다. 없거나 다른 기관 사건이면(행 단위 규칙이 숨긴다) 안내를 보여 준다 */
  const openCase = useCallback((caseId: string) => {
    const seq = ++loadSeq.current;
    setOpening({ caseId, failed: false });
    const fail = () => {
      if (seq === loadSeq.current) setOpening({ caseId, failed: true });
    };
    if (!caseIdFromPath(casePath(caseId))) {
      fail();
      return;
    }
    loadLatestRun(caseId).then((run) => {
      if (seq !== loadSeq.current) return;
      if (!run) return fail();
      setResumed(run);
      setOpening(null);
    }, fail);
  }, []);

  useEffect(() => {
    if (initialCaseId) openCase(initialCaseId);
  }, [initialCaseId, openCase]);

  /** 목록에서 연 조사 — 뒤로 가기로 목록에 돌아올 수 있게 새 기록으로 주소를 바꾼다 */
  function openSaved(run: StoredRun) {
    loadSeq.current += 1;
    setOpening(null);
    setResumed(run);
    setPath(casePath(run.caseId), "push");
  }

  /** 다시 연 조사에서 첫 화면으로 */
  function leaveCase() {
    loadSeq.current += 1;
    setOpening(null);
    setResumed(null);
    setPath(HOME_PATH, "push");
  }

  // 브라우저 뒤로·앞으로 가기: 주소에 맞춰 화면을 바꾼다
  const resumedCaseId = resumed?.caseId ?? null;
  useEffect(() => {
    function onPopState() {
      const caseId = caseIdFromPath(window.location.pathname);
      if (!caseId) {
        loadSeq.current += 1;
        setOpening(null);
        setResumed(null);
      } else if (caseId !== resumedCaseId) {
        openCase(caseId);
      }
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [resumedCaseId, openCase]);

  // 저장 전 단계의 자료는 브라우저 메모리에만 있다 — 새로고침·닫기 전에 한 번 묻는다
  const unsaved = !resumed && !opening && (uploadItems.length > 0 || uploadNote.trim() !== "" || rawText !== "" || scanFiles.length > 0);
  useEffect(() => {
    if (!unsaved) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = ""; // 예전 브라우저는 이 값이 있어야 묻는다
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [unsaved]);

  function render() {
    switch (step) {
      case "upload":
        return (
          <UploadStep
            items={uploadItems}
            setItems={setUploadItems}
            note={uploadNote}
            setNote={setUploadNote}
            onText={applyMaterial}
          />
        );

      case "deid":
        return (
          <DeidStep
            rawText={rawText}
            pdfFiles={pdfFiles}
            scanFiles={scanFiles}
            ocrPages={ocrPages}
            scanBoxes={scanBoxes}
            setScanBoxes={setScanBoxes}
            masks={masks}
            setMasks={setMasks}
            onConfirm={(masked) => {
              setMaskedText(masked);
              if (!rawText) {
                // 글자 없는 스캔본만 → 분석할 글자가 없으니 분석을 건너뛰고 인터뷰로 (extracted = null)
                advance("interview");
                return;
              }
              advance("analyze");
            }}
            onBack={() => setStep("upload")}
          />
        );

      case "analyze":
        return (
          <AnalyzeStep
            maskedText={maskedText}
            masks={masks}
            maskCount={masks.filter((m) => m.enabled).length}
            previous={maskedText === analyzedText && extracted ? { extracted, source: analysisSource } : null}
            onDone={({ extracted: ex, source }) => {
              if (maskedText !== analyzedText) {
                // 가린 내용이 달라졌으면 새로 분석한 결과로 인터뷰를 잇는다. 나눈 대화는 남기고,
                // 자료가 바뀌었다고 먼저 말한다 — AI는 다음 질문부터 바뀐 자료(docText)를 읽는다
                setExtracted(ex);
                setAnalysisSource(source);
                setAnalyzedText(maskedText);
                setInterview((prev) => {
                  if (!prev || prev.messages.length === 0) return prev;
                  const text = prev.done ? MATERIAL_CHANGED_DONE_TEXT : MATERIAL_CHANGED_TEXT;
                  return prev.messages.at(-1)?.text === text ? prev : { ...prev, messages: [...prev.messages, { role: "ai", text }] };
                });
                setReached(["upload", "deid", "analyze", "interview"]);
                setStep("interview");
              } else {
                // 같은 내용을 다시 본 것뿐이면 대화를 그대로 이어간다
                advance("interview");
              }
            }}
            onBack={() => setStep("deid")}
          />
        );

      case "interview":
        return (
          <InterviewStep
            extracted={extracted}
            masks={masks}
            docText={maskedText}
            raw={typedOnly}
            saved={interview}
            onSave={saveInterview}
            onFinish={(pairs, said) => {
              setQa(pairs);
              setFacts(said);
              advance("confirm");
            }}
            onBack={() => setStep(!typedOnly && (extracted || scanFiles.length) ? "deid" : "upload")}
            onAttach={attachFiles}
            attachments={uploadItems.filter((it) => attachIds.includes(it.id))}
          />
        );

      case "confirm":
        return <ConfirmStep extracted={extracted} qa={qa} facts={facts} masks={masks} onBack={() => setStep("interview")} />;

      default:
        return null;
    }
  }

  if (opening) {
    return (
      <StepShell current="confirm" hideProgress maxWidth={720} onLogo={leaveCase}
        title={opening.failed ? "조사 기록을 열 수 없어요" : "조사 결과를 여는 중…"}>
        {opening.failed ? (
          <div className="flex flex-col items-start gap-6">
            <p className="rounded-2xl border border-primary-lighter bg-primary-lightest p-5 text-sm leading-relaxed text-primary-deep break-keep">
              이 주소의 조사 기록이 없거나 지워졌어요. 같은 기관에서 저장한 조사만 열 수 있어요.
            </p>
            <PrimaryButton onClick={leaveCase}>처음으로</PrimaryButton>
          </div>
        ) : (
          <p role="status" className="text-sm text-slate-600">저장해 둔 조사 결과를 불러오고 있어요.</p>
        )}
      </StepShell>
    );
  }

  if (resumed) {
    return (
      <ResearchStep
        key={resumed.runId}
        issues={resumed.issues}
        exportIssues={resumed.issues}
        conditions={resumed.conditions}
        resume={resumed}
        onBack={leaveCase}
      />
    );
  }

  const content = render();
  return (
    <StepNavContext.Provider value={nav}>
      {step === "upload" ? <SavedCases onOpen={openSaved}>{content}</SavedCases> : content}
    </StepNavContext.Provider>
  );
}
