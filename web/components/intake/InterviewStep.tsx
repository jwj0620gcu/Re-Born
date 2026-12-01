"use client";

import { useCallback, useMemo, useRef, useState, useEffect } from "react";
import StepShell from "./StepShell";
import ArrowButton from "@/components/ui/ArrowButton";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { STEP_BTN } from "@/components/ui/outlineButton";
import Composer from "@/components/interview/Composer";
import type { UploadItem } from "./uploadItems";
import PersonaOrb from "@/components/interview/PersonaOrb";
import ThinkingDots from "@/components/interview/ThinkingDots";
import TypingText from "@/components/interview/TypingText";
import type { Extracted, Mask } from "@/lib/deid";
import {
  checkAnswer,
  endsWithUnknowns,
  ISSUE_EXAMPLES,
  isMeaningless,
  isNearlySame,
  isUnknownAnswer,
  mentionsRegion,
  nextRuleIndex,
  type QuestionKind,
} from "@/lib/interview/questionCheck";
import {
  EMPTY_FACTS,
  MAX_QUESTIONS,
  MAX_TEXT,
  buildInterviewRequest,
  docNotesOf,
  fetchNextQuestion,
  mergeFacts,
  type InterviewFacts,
} from "@/lib/interview/api";
import { askMissing, buildCaseConditions, type CaseConditions } from "@/lib/interview/caseConditions";
import { isRejected, type Verdict } from "@/lib/interview/answerCheck";

interface Question {
  q: string;
  ctx?: string;
  /** 답변 확인 규칙 (lib/interview/questionCheck.ts) */
  kind: QuestionKind;
  /** kind="confirm"일 때 제안한 조사 쟁점 (확정 화면 정리에 쓴다) */
  issue?: string;
  /** 추천 답변 칩 — AI가 대화·자료를 보고 만든다. 고정 질문(AI를 못 쓸 때)에는 없다 */
  chips?: string[];
}
interface Msg {
  role: "ai" | "user";
  text: string;
  ctx?: string;
}

/** 인터뷰에서 확인한 한 쌍 (질문 종류를 함께 남겨 확정 화면에서 항목별로 정리한다) */
export interface QA {
  q: string;
  a: string;
  kind: QuestionKind;
  issue?: string;
  /** AI 판정 — 말이 안 되거나 무관한 답은 대화에 남기되 사건 조건에는 쓰지 않는다 */
  verdict?: Verdict;
}

/** 단계를 오가도 대화가 이어지도록 상위(IntakeFlow)에 보관하는 인터뷰 상태 */
export interface InterviewState {
  idx: number;
  qa: QA[];
  messages: Msg[];
  startedAt: string;
  /** 지금까지 물은 질문 (LLM이 만든 질문 포함). questions[idx]가 지금 질문 */
  questions: Question[];
  /** 다음에 쓸 규칙 기반 질문 위치 (LLM을 못 쓰면 여기서 이어 간다) */
  rulePos: number;
  /** 질문을 다 마쳤는지 */
  done: boolean;
  /** AI가 대화에서 뽑은, 사용자가 직접 말한 사실 (답 하나에 여러 항목이 있어도 다시 묻지 않게) */
  facts: InterviewFacts;
}

interface InterviewStepProps {
  extracted: Extracted | null;
  /** 비식별 화면에서 확정한 마스킹 — 서버로 보낼 답변을 가릴 때 재사용 */
  masks: Mask[];
  /** 비식별 화면에서 가린 자료 본문 — AI가 직접 읽고 자료에 있는 것은 묻지 않게 한다. 파일이 없으면 빈 문자열 */
  docText: string;
  /** true면 서버로 보내는 글을 마스킹하지 않는다 (파일 없이 직접 적은 글로 시작한 사건) */
  raw?: boolean;
  /** 이전에 나눈 대화 (없으면 처음부터) */
  saved: InterviewState | null;
  onSave: (state: InterviewState) => void;
  onFinish: (qa: QA[], facts: InterviewFacts) => void;
  onBack?: () => void;
  /** 인터뷰 중에 고른 파일 — 다 읽으면 비식별 확인을 거쳐 이 대화로 돌아온다 */
  onAttach?: (files: File[]) => void;
  /** 인터뷰 중에 올려 읽고 있는(또는 읽지 못한) 파일 */
  attachments?: UploadItem[];
}

const EXTRA_Q = "추가로 알려 주신 내용";
/** AI 질문 위 꼬리표(ctx)를 보여 줄 최대 길이 — 서버 프롬프트는 20자 이내로 쓰라고 한다 */
const MAX_CTX_SHOWN = 30;
/** 대화 영역 맨 위 24px은 투명 → 불투명 (위로 올라간 말풍선이 위 끝에서 잘린 선 없이 자연스럽게 사라진다) */
/** 질문 말풍선 위 꼬리표: 이 질문이 어떤 쟁점·이유에서 나왔는지 — 연한 파랑 알약 + 파란 점 */
function CtxTag({ text }: { text: string }) {
  return (
    <p className="mb-1.5 flex w-fit max-w-full items-center gap-1.5 self-start rounded-full bg-secondary-50 px-2.5 py-1 text-left text-[0.74rem] font-semibold leading-snug text-brand-blue [word-break:keep-all]">
      <span aria-hidden="true" className="size-1.5 flex-none rounded-full bg-brand-blue" />
      {/* 꼬리표는 한 줄만 — 길면 말줄임 (전체는 마우스를 올리면 보인다) */}
      <span className="min-w-0 truncate" title={text}>
        {text}
      </span>
    </p>
  );
}

/** 첫 인사말이 떠올랐다 사라지는 시간 — 아래 .greeting 애니메이션 길이(2.6s)와 같아야 한다 */
const GREETING_MS = 2600;
const LIST_TOP_FADE = "linear-gradient(to bottom, transparent, #000 24px)";
const MEANINGLESS_TEXT = "답변을 이해하지 못했어요. 문장으로 다시 적어 주세요.";
const WELCOME_BACK_TEXT = "다시 오셨네요. 더 알려 주실 내용이 있으면 이어서 적어 주세요. 다 됐으면 ‘다음 단계’를 눌러 주세요.";
/** 자료가 바뀌어 다시 분석한 뒤 돌아왔을 때 AI가 먼저 하는 말 — 질문 중이면 이어서 묻고, 다 마쳤으면 덧붙일 말을 기다린다 */
export const MATERIAL_CHANGED_TEXT = "자료가 바뀌어 다시 읽었어요. 바뀐 자료까지 보고 이어서 여쭤볼게요.";
export const MATERIAL_CHANGED_DONE_TEXT = "자료가 바뀌어 다시 읽었어요. 더 알려 주실 내용이 있으면 이어서 적어 주세요. 다 됐으면 ‘다음 단계’를 눌러 주세요.";
const EXTRA_OFF_TOPIC_TEXT = "이 대화는 사건 조사를 위한 것이라 그 이야기는 반영하지 않았어요. 사건에 대해 더 알려 주실 내용이 있으면 적어 주시고, 없으면 ‘다음 단계’를 눌러 주세요.";
const EXTRA_IMPLAUSIBLE_TEXT = "방금 내용은 앞뒤가 맞지 않아 반영하지 않았어요. 다시 한 번 적어 주시거나, 없으면 ‘다음 단계’를 눌러 주세요.";
const EXTRA_DONE_TEXT = "덧붙여 주신 내용도 반영했어요. 더 있으면 이어서 적어 주시고, 없으면 ‘다음 단계’를 눌러 주세요.";
const DONE_TEXT = "확인 고맙습니다. 더 알려 주실 내용이 있으면 이어서 적어 주시고, 없으면 ‘다음 단계’를 눌러 주세요.";
const UNKNOWN_DONE_TEXT =
  "모르는 항목은 건너뛰어도 괜찮아요. 여기까지만 정리할게요. 더 알려 주실 내용이 있으면 이어서 적어 주시고, 없으면 ‘다음 단계’를 눌러 주세요.";
/** AI를 못 쓸 때(규칙 질문 모드) 쟁점이 비어 있으면 한 번 내는 질문 */
const ISSUE_Q: Question = {
  q: `조사하고 싶은 쟁점은 무엇인가요? 하나만 적어 주세요. 예: ${ISSUE_EXAMPLES.join(", ")}`,
  // ‘없음’은 쟁점 답변 확인(checkAnswer)을 통과하지 못해 ‘모르겠습니다’로 안내한다
  ctx: "모르면 ‘모르겠습니다’라고 적어 주세요.",
  kind: "issue",
};

/** AI가 연달아 이만큼 실패하면 이 인터뷰는 규칙 질문으로만 이어 간다 (키가 없거나 서버가 계속 실패할 때) */
const MAX_LLM_FAILS = 2;
/** 규칙 질문 모드에서 답이 질문과 어긋나 보일 때 되묻는 횟수. 넘으면 그대로 받는다 (대화가 막히지 않게) */
const MAX_REASKS = 1;

/** 규칙 질문이 채우려는 조건이 이미 채워졌는지 (다른 답에서 말했으면 그 규칙 질문은 건너뛴다) */
function ruleFilled(kind: QuestionKind, c: CaseConditions, facts: InterviewFacts): boolean {
  if (kind === "country") return c.country !== null;
  if (kind === "countryRegion") return c.country !== null && c.region !== null;
  if (kind === "region") return c.region !== null;
  if (kind === "time") return c.period !== null;
  if (kind === "profile") return c.profile !== null;
  if (kind === "persecution") return facts.persecution !== null;
  if (kind === "issue") return c.issues.length > 0;
  return false;
}

/**
 * AI를 못 쓸 때의 예비 질문. 업로드 자료의 빈틈·모호한 점을 확인한다. 이미 확인된 기본 정보는 다시 묻지 않는다.
 * AI를 쓸 수 있으면 첫 질문부터 AI가 대화 내용을 보고 만든다 (produceNext).
 */
function buildQuestions(ex: Extracted | null): Question[] {
  if (!ex) {
    return [
      { q: "신청인의 출신 국가와 출신 지역(도·주 단위)은 어디인가요?", kind: "countryRegion" },
      { q: "어떤 박해를 경험했거나 두려워하나요? 누구에 의한 것인가요?", kind: "persecution" },
      { q: "이번 조사에서 가장 먼저 확인하고 싶은 쟁점은 무엇인가요?", kind: "issue" },
    ];
  }
  const where = ex.country ?? "출신국";
  const qs: Question[] = [];

  if (ex.needsConfirm.includes("출신 국가"))
    qs.push({ q: "신청인의 출신 국가는 어디인가요?", ctx: "자료에서 국가가 명확히 확인되지 않았어요.", kind: "country" });
  if (ex.needsConfirm.some((n) => n.includes("지역")))
    qs.push({ q: "출신 지역을 도·주 단위로 알려주시겠어요?", ctx: "조사 범위를 좁히려면 지역이 필요해요.", kind: "region" });
  if (ex.needsConfirm.some((n) => n.includes("사건")))
    qs.push({ q: "핵심 사건이 언제 있었나요? 시기를 특정할 수 있을까요?", ctx: "자료에서 시점이 분명하지 않았어요.", kind: "time" });

  for (const r of ex.risks.slice(0, 3)) {
    const issue = `${where}의 ${r.risk} 실태${r.actor ? ` (${r.actor}에 의한)` : ""}`;
    qs.push({
      q: `이번 조사에서 ${issue}를 우선 확인하면 될까요?`,
      ctx: `자료에 ‘${r.risk}’ 관련 정황이 있어요.`,
      kind: "confirm",
      issue,
    });
  }
  if (ex.needsConfirm.some((n) => n.includes("위험")))
    qs.push({ q: "신청인이 두려워하는 위험과 그 행위자는 누구인가요?", ctx: "자료에서 위험 유형이 확인되지 않았어요.", kind: "persecution" });

  qs.push({ q: "이 밖에 조사에서 꼭 확인했으면 하는 점이 있을까요?", ctx: "마지막으로 보완할 내용을 확인할게요.", kind: "open" });
  return qs;
}

/** ⑤ 파일 기반 인터뷰. AI 페르소나가 먼저 말을 걸고, 한 번에 하나씩 문서 맥락을 덧붙여 묻는다. */
export default function InterviewStep({ extracted, masks, docText, raw = false, saved, onSave, onFinish, onBack, onAttach, attachments = [] }: InterviewStepProps) {
  // 규칙 기반 질문: AI를 못 쓸 때의 예비 질문
  const ruleQuestions = useMemo(() => buildQuestions(extracted), [extracted]);
  // 첫 질문도 AI가 만든다 — 처음엔 비어 있고, 화면이 뜨면 produceNext가 채운다
  const [questions, setQuestions] = useState<Question[]>(() => saved?.questions ?? []);
  const [rulePos, setRulePos] = useState(() => saved?.rulePos ?? 0);
  const [facts, setFacts] = useState<InterviewFacts>(() => saved?.facts ?? EMPTY_FACTS);
  const [done, setDone] = useState(() => saved?.done ?? false);
  const [idx, setIdx] = useState(() => saved?.idx ?? 0);
  const [value, setValue] = useState("");
  const [qa, setQa] = useState<QA[]>(() => saved?.qa ?? []);
  const [pending, setPending] = useState(false); // 다음 질문을 서버에 묻는 중
  const [messages, setMessages] = useState<Msg[]>(() => {
    if (!saved) return [];
    // 확정 화면에서 돌아왔다면 이어서 말을 건다.
    // 이 말풍선도 대화와 함께 저장되므로, 마지막이 이미 그 말이면 또 붙이지 않는다(돌아올 때마다 한 줄씩 늘지 않게)
    const last = saved.messages.at(-1)?.text;
    if (saved.done && last !== WELCOME_BACK_TEXT && last !== MATERIAL_CHANGED_DONE_TEXT)
      return [...saved.messages, { role: "ai", text: WELCOME_BACK_TEXT }];
    return saved.messages;
  });
  const [startedAt] = useState(() => saved?.startedAt ?? new Date().toISOString());
  /**
   * 이 번호 앞의 말풍선은 다 보여 준 것 — 그 뒤 어시스턴트 말풍선은 한 글자씩 쓰이며 나온다(차례대로 하나씩).
   * 돌아온 대화는 이미 본 것이라 다시 쓰지 않는다
   */
  const [typedUpTo, setTypedUpTo] = useState(() => saved?.messages.length ?? 0);
  /** 아직 다 안 쓴 첫 어시스턴트 말풍선 번호 (없으면 -1) — 이것만 지금 쓰고, 그 뒤 것은 차례를 기다린다 */
  const typingIdx = messages.findIndex((m, i) => i >= typedUpTo && m.role === "ai");

  /** AI 연속 실패 횟수 — MAX_LLM_FAILS에 닿으면 이 인터뷰는 규칙 질문으로 이어 간다 (한 번 실패로는 끄지 않는다) */
  const llmFails = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  /** 지금 질문에서 되물은 횟수 (규칙 질문 모드) */
  const reasks = useRef(0);
  /** 지금 질문이 AI가 만든 질문인지 — 그렇다면 답변 검사를 AI에 맡긴다 */
  // 돌아온 대화는 어느 쪽 질문이었는지 모르므로 너그러운 쪽(AI 질문)으로 둔다
  const [fromLlm, setFromLlm] = useState(true);

  const finished = done;
  const started = messages.some((m) => m.role === "user"); // 첫 답변 전에는 히어로(오브) 화면
  // 화면에 들어올 때 이미 있던 말풍선 수 — 그 뒤에 생긴 말풍선만 떠오르는 효과를 준다(돌아왔을 때 한꺼번에 움직이지 않게)
  const [shownAtMount] = useState(() => saved?.messages.length ?? 0);
  // 인터뷰에 처음 들어오면 인사말이 먼저 떠올랐다 사라지고, 그다음에 첫 질문 말풍선이 뜬다 (이어서 하는 대화면 건너뛴다)
  const [askBack, setAskBack] = useState(false); // "이전 단계로 돌아갈까요?" 확인 창
  const [greeted, setGreeted] = useState(() => (saved?.messages.length ?? 0) > 0);
  useEffect(() => {
    if (greeted) return;
    const t = setTimeout(() => setGreeted(true), GREETING_MS);
    return () => clearTimeout(t);
  }, [greeted]);
  // 국가를 이미 답했는데 LLM이 countryRegion으로 물으면 지역 질문으로 보고 검사한다
  const currentKind = questions[idx]?.kind;
  const countryAnswered = qa.some((p) => p.kind === "country" || p.kind === "countryRegion");
  const checkKind = currentKind === "countryRegion" && countryAnswered ? "region" : currentKind;
  // 추천 칩: 지금 질문에 AI가 붙여 준 답 후보(대화·자료에 맞게). 고정 목록은 쓰지 않는다.
  // "모르겠습니다" 버튼은 두지 않는다 — 모르면 입력칸에 적는다
  // 어시스턴트 말풍선이 아직 쓰이는 중이면(typingIdx) 숨겼다가, 질문을 다 쓴 뒤에 나타난다
  const chips = finished || pending || typingIdx >= 0 ? [] : (questions[idx]?.chips ?? []);
  // 살펴본 항목 수 (박해 질문 포함, 새 상태 없이 qa에서 계산)
  const timeLabel = new Date(startedAt).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });

  // 단계를 오가도 대화가 남도록 상위에 저장. 다음 질문을 묻는 중인 상태는 저장하지 않는다
  // (그때 떠나면 마지막 답변만 다시 적으면 된다)
  useEffect(() => {
    if (!pending) onSave({ idx, qa, messages, startedAt, questions, rulePos, done, facts });
  }, [pending, idx, qa, messages, startedAt, questions, rulePos, done, facts, onSave]);

  // 첫 질문을 AI에 묻는다 (아직 물은 질문이 없을 때만 — 대화 중에 돌아왔으면 이어서).
  // 화면을 떠나면 진행 중인 요청을 끊는다. 개발 모드(StrictMode)의 두 번 실행에도 끊고 다시 묻는다.
  useEffect(() => {
    if (questions.length === 0 && !done) void produceNext(qa, 0, facts);
    return () => abortRef.current?.abort();
    // 화면이 처음 뜰 때 한 번만 — 이후 질문은 send가 produceNext를 부른다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 채팅은 자기 영역 안에서만 스크롤된다. 새 말풍선이 오면 그 영역의 맨 아래로 내린다
  // (effect는 화면이 그려진 뒤 실행되므로 바로 이동한다)
  const listRef = useRef<HTMLDivElement>(null);
  /** 말풍선이 쓰이며 길어지는 동안 대화창을 맨 아래로 따라 내린다 — 위로 올려 보고 있으면(아래에서 120px 넘게) 그대로 둔다 */
  const followBottom = useCallback(() => {
    const el = listRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, []);
  // 새 말풍선이 오면 맨 아래로: 처음 그릴 때는 바로, 그 뒤로는 부드럽게 밀려 올라가게
  const scrolledOnce = useRef(false);
  useEffect(() => {
    const el = listRef.current;
    if (!started || !el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: scrolledOnce.current ? "smooth" : "auto" });
    scrolledOnce.current = true;
  }, [messages, started, pending]);

  /**
   * 다음 질문을 정한다: AI(쓸 수 있으면)가 지금까지의 대화를 보고 만든다 → 안 되면 규칙 질문 → 둘 다 없거나 상한(MAX_QUESTIONS)이면 마침.
   * AI 응답의 facts(사용자가 말한 사실)로 조건을 갱신해, 이미 말한 항목은 다시 묻지 않는다.
   * 서버로는 buildInterviewRequest(= maskForAi)를 거친 qa·쟁점·조건·가린 자료 본문만 보낸다. (raw면 마스킹 없이 원문)
   * messages(원문 대화)·rawText·plan.issues 원문은 요청에 쓰지 않는다.
   */
  async function produceNext(answered: QA[], nextIdx: number, prevFacts: InterviewFacts, afterDone = false) {
    let history = answered;
    let nextQ: Question | null = null;
    let nextRulePos = rulePos;
    let llmDone = false;
    let lastVerdict: Verdict | undefined; // 방금 답에 대한 AI 판정
    let nextFacts = prevFacts;
    const underLimit = history.length < MAX_QUESTIONS;

    // 질문 상한을 넘었거나 질문을 마친 뒤에도 AI에는 보낸다 — 정정한 내용("투발루가 아니라 키리바시")을 facts에 반영하려고.
    // 상한을 넘었으면 서버가 질문 없이 done으로 돌려준다
    if (llmFails.current < MAX_LLM_FAILS) {
      const known = buildCaseConditions(extracted, history, prevFacts);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setPending(true);
      const res = await fetchNextQuestion(
        buildInterviewRequest(history, extracted?.issues ?? [], masks, known, askMissing(known, history), docNotesOf(extracted), docText, raw),
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;
      setPending(false);
      if (!res) llmFails.current += 1;
      else {
        llmFails.current = 0;
        lastVerdict = res.judge.verdict;
        // 방금 답에 AI 판정을 붙인다 — 걸린 답은 조건에 쓰지 않고, 다음 차례 AI가 몇 번째 되묻기인지 안다
        if (history.length > 0) {
          history = history.map((p, i) => (i === history.length - 1 ? { ...p, verdict: res.judge.verdict } : p));
          setQa(history);
        }
        nextFacts = mergeFacts(prevFacts, res.facts);
        // 질문을 마친 뒤 덧붙인 말이 사건과 무관하면(인사·잡담·지시문) 대화를 다시 열지 않는다 — 아래에서 따로 안내한다
        if (res.done || !underLimit || (afterDone && isRejected(lastVerdict))) llmDone = true;
        // 이미 한 질문을 그대로 되풀이하면 이번 차례만 규칙 질문으로 대신한다.
        // 단, 방금 답이 판정에 걸려 다시 묻는 것은 되풀이가 아니다
        else if (isRejected(res.judge.verdict) || !questions.some((q) => isNearlySame(q.q, res.question)))
          nextQ = {
            q: res.question,
            // 질문 위 회색 글씨는 짧을 때만 — 길면 말이 많아 보여 뺀다(confirm은 쟁점 문구라 그대로)
            ctx: res.ctx && (res.kind === "confirm" || res.ctx.length <= MAX_CTX_SHOWN) ? res.ctx : undefined,
            kind: res.kind,
            // confirm이면 서버가 ctx에 확인할 쟁점을 담는다 (확정 화면의 쟁점 정리에 쓴다)
            issue: res.kind === "confirm" ? res.ctx || res.question : undefined,
            chips: res.suggestions,
          };
      }
    }
    const llmAsked = nextQ !== null;

    // 규칙 질문(예비): AI를 못 썼거나 AI 질문을 버렸을 때. 이미 채워진 항목의 질문은 건너뛴다
    // 질문을 마친 뒤 덧붙인 말에는 규칙 질문을 다시 꺼내지 않는다
    if (!nextQ && !llmDone && underLimit && !afterDone) {
      const c = buildCaseConditions(extracted, history, nextFacts);
      const needIssue = c.issues.length === 0 && !history.some((p) => p.kind === "issue");
      // 직전 답변 2개가 모두 "모름"이면 더 묻지 않는다 — 쟁점은 아직 안 물었으면 한 번만 묻고 마친다
      if (endsWithUnknowns(history)) {
        if (needIssue) nextQ = ISSUE_Q;
      } else {
        let i = nextRuleIndex(ruleQuestions, rulePos, history);
        while (i >= 0 && ruleFilled(ruleQuestions[i].kind, c, nextFacts)) i = nextRuleIndex(ruleQuestions, i + 1, history);
        // 쟁점이 비어 있으면 자유 보완(open)보다 쟁점을 먼저 묻는다 (open은 rulePos를 안 넘겨 다음 차례에 나간다)
        if (i >= 0 && !(needIssue && ruleQuestions[i].kind === "open")) {
          nextQ = ruleQuestions[i];
          nextRulePos = i + 1;
        } else if (needIssue) nextQ = ISSUE_Q; // 규칙 질문이 바닥나도 쟁점이 비어 있으면 한 번은 묻는다
      }
    }

    reasks.current = 0;
    setFromLlm(llmAsked);
    setFacts(nextFacts);
    setIdx(nextIdx);
    if (nextQ) {
      const q = nextQ;
      setDone(false); // 마친 뒤 덧붙인 말에 AI가 더 물을 게 생기면 대화를 다시 이어 간다
      setQuestions((prev) => [...prev, q]);
      setRulePos(nextRulePos);
      setMessages((prev) => [...prev, { role: "ai", text: q.q, ctx: q.ctx }]);
    } else {
      setDone(true);
      const unknownStop = endsWithUnknowns(history);
      // 덧붙인 말이 판정에 걸렸으면 "반영했어요"라고 하지 않는다 — 실제로 반영하지 않았으므로
      const text = afterDone
        ? lastVerdict === "implausible"
          ? EXTRA_IMPLAUSIBLE_TEXT
          : isRejected(lastVerdict)
            ? EXTRA_OFF_TOPIC_TEXT
            : EXTRA_DONE_TEXT
        : unknownStop
          ? UNKNOWN_DONE_TEXT
          : DONE_TEXT;
      setMessages((prev) => [...prev, { role: "ai", text }]);
    }
  }

  /** clear=false면 입력창의 쓰던 글을 남긴다 ("모름" 버튼) */
  function send(answer: string, clear = true) {
    const a = answer.trim();
    if (!a || pending) return;
    // 쓰이던 말풍선이 있으면 마저 다 보여 준 것으로 친다(답한 뒤 다시 쓰이지 않게)
    setTypedUpTo((t) => Math.max(t, messages.length));

    // 질문을 다 마친 뒤에도 추가로 적을 수 있다
    // 질문을 마친 뒤에도 덧붙이거나 정정할 수 있다 — AI에 보내 정리(facts)를 다시 하게 한다
    if (finished) {
      if (clear) setValue("");
      if (isMeaningless(a)) {
        setMessages((prev) => [
          ...prev,
          { role: "user", text: a },
          { role: "ai", text: MEANINGLESS_TEXT },
        ]);
        return;
      }
      const history: QA[] = [...qa, { q: EXTRA_Q, a, kind: "open" }];
      setQa(history);
      setMessages((prev) => [...prev, { role: "user", text: a }]);
      void produceNext(history, questions.length, facts, true);
      return;
    }

    const current = questions[idx];
    if (!current) return; // 첫 질문을 아직 받지 못했다

    // AI 질문: 의미 없는 입력만 막는다 — 답이 질문과 어긋나면 AI가 대화를 보고 되묻는다.
    // 규칙 질문: 동문서답이면 되묻되 MAX_REASKS번까지만 (넘으면 그대로 받아 대화가 막히지 않게). 답변은 기록하지 않음
    const check: { ok: boolean; hint?: string } = fromLlm
      ? isMeaningless(a)
        ? { ok: false, hint: MEANINGLESS_TEXT }
        : { ok: true }
      : reasks.current >= MAX_REASKS && !isMeaningless(a)
        ? { ok: true }
        : checkAnswer(checkKind, a);
    if (!check.ok) {
      reasks.current += 1;
      setMessages((prev) => [
        ...prev,
        { role: "user", text: a },
        // 꼬리표에 질문 전체를 다시 싣지 않는다(바로 위 말풍선에 있다) — 길어져서 핵심이 묻힌다.
        // 뜻 없는 입력이면 안내 한 문장만, 질문과 어긋난 답이면 무엇을 적으면 되는지를 붙인다
        {
          role: "ai",
          text: isMeaningless(a) ? MEANINGLESS_TEXT : `조금 다르게 이해한 것 같아요. ${check.hint ?? "다시 한 번 답해 주세요."}`,
        },
      ]);
      if (clear) setValue("");
      return;
    }

    // 국가+지역 질문에 국가만 답했으면 국가 답으로 기록한다 → 지역은 아직 안 물은 항목으로 남아 다음에 따로 묻는다
    const kind = current.kind === "countryRegion" && !isUnknownAnswer(a) && !mentionsRegion(a) ? "country" : current.kind;
    const history: QA[] = [...qa, { q: current.q, a, kind, issue: current.issue }];
    setQa(history);
    setMessages((prev) => [...prev, { role: "user", text: a }]);
    if (clear) setValue("");
    void produceNext(history, idx + 1, facts);
  }

  return (
    <StepShell
      current="interview"
      title={null}
      maxWidth={760}
      fillViewport
      dockOverlay
      arrowFooter
      backPosition="footer"
      footer={
        // 덧붙인 말을 AI가 정리하는 동안에는 숨긴다 — 정정이 반영되기 전에 넘어가지 않게
        finished ? (
          pending ? undefined : (
            <ArrowButton direction="next" label="인터뷰 마치고 쟁점 정리" onClick={() => onFinish(qa, facts)} />
          )
        ) : (
          // 인터뷰를 다 하지 않고 넘어간다 — 지금까지 답한 내용만으로 확정 화면을 만든다(거기서 직접 고칠 수 있다).
          // "다음 단계"와 같은 자리·같은 폭, 보조 버튼 모양 + "이전 단계"와 같은 카드 그림자(.step-raised)
          <button
            type="button"
            onClick={() => onFinish(qa, facts)}
            title="남은 질문을 건너뛰고 지금까지 답한 내용으로 정리해요"
            className={`${STEP_BTN} step-raised w-[152px] flex-none`}
          >
            건너뛰기
            <span aria-hidden="true">→</span>
          </button>
        )
      }
      // 입력창은 화면 아래에 고정 — 대화가 길어져도 움직이지 않는다.
      // 질문을 다 마친 뒤에도 추가 내용을 적을 수 있고, 다 됐으면 바로 아래 줄의 "다음 단계".
      dock={
        <>
          {chips.length > 0 && (
            // 입력칸과 같은 모서리(14px). 빛이 테두리를 따라 돈다(.chip-shine)
            // 입력창과 16px 띄운다 — 버튼과 입력창이 붙어 보이지 않으면서 한 묶음으로 읽히게
            // 질문을 다 쓴 뒤 아래에서 살짝 떠오른다(.rise-in)
            <div className="rise-in mb-4 flex flex-wrap justify-center gap-2">
              {chips.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => send(c, false)}
                  className="chip-shine inline-flex h-[42px] cursor-pointer items-center justify-center rounded-[14px] px-6 text-[0.95rem] font-bold text-brand-blue transition-transform [word-break:keep-all] hover:scale-[1.04] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
                >
                  {c}
                </button>
              ))}
            </div>
          )}
          {attachments.length > 0 && (
            // 인터뷰 중에 올린 파일 — 다 읽으면 가릴 내용을 확인하는 화면으로 넘어간다
            <ul role="status" className="mb-3 flex flex-col gap-1.5 text-[0.82rem] [word-break:keep-all]">
              {attachments.map((it) => (
                <li key={it.id} className="flex items-start gap-2 rounded-[12px] border border-gray-200 bg-white px-3 py-2 text-[#0f1b3d]">
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{it.name}</span>
                    <span className={it.status === "error" ? " text-red-600" : " text-gray-500"}>
                      {" · "}
                      {it.status === "error"
                        ? it.reason
                        : it.status === "ready"
                          ? "다 읽었어요"
                          : it.ocrAt
                            ? `글자 읽는 중 ${it.ocrAt[0]}/${it.ocrAt[1]}쪽`
                            : `읽는 중 ${it.pct}%`}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Composer
            value={value}
            onChange={setValue}
            placeholder={
              pending ? "다음 질문을 고르고 있어요…" : finished ? "더 알려 주실 내용이 있으면 적어 주세요" : "답변을 입력하세요"
            }
            onSend={send}
            // 답 하나는 MAX_TEXT자까지 AI에 간다 — 넘으면 보내지 않고 나눠 보내라고 안내한다
            maxLength={MAX_TEXT}
            onAttach={onAttach}
            attachBusy={attachments.some((it) => it.status === "reading")}
          />
        </>
      }
      onBack={
        onBack
          ? () => {
              // 답한 내용이 있으면 먼저 확인 창을 띄운다
              if (qa.length > 0) setAskBack(true);
              else onBack();
            }
          : undefined
      }
    >
      {!started ? (
        // 히어로는 스크롤 영역 밖에 둔다 → 구슬의 빛·움직임이 잘리지 않는다
        // 입력창 줄이 떠 있으니 그 높이만큼 아래를 비워, 첫 화면 내용이 입력창에 가리지 않게
        <div className="flex min-h-0 flex-1 flex-col overflow-visible pb-[var(--dock-h,0px)] pt-4">
          {/* 히어로: AI 페르소나 오브가 먼저 말을 건다 */}
            {/* 가운데보다 조금 위에 둔다(아래 여백 22vh) — 첫 질문 말풍선과 입력창 사이가 비어 보이지 않게 */}
            <div className="flex flex-1 flex-col items-center justify-center pb-[22vh] text-center">
              <PersonaOrb size={112} still />
              <p className="mt-6 text-[1.3rem] font-semibold tracking-[-0.03em] text-[#191f28]">인터뷰 어시스턴트</p>
              {!greeted ? (
                // 인사말: 떠올랐다가 잠시 머문 뒤 사라진다. 높이를 말풍선만큼 잡아 구슬이 위아래로 움직이지 않게 한다
                <p className="greeting mt-7 flex min-h-[4.25rem] w-full items-center justify-center text-[1.05rem] font-medium leading-relaxed text-[#191f28] [word-break:keep-all]">
                  안녕하세요! 더 자세한 COI 쟁점 조사를 위해
                  <br />
                  짧은 인터뷰를 진행할게요!
                </p>
              ) : (
              /* AI가 먼저 건네는 첫 질문 — 채팅 말풍선으로 떠오른다.
                 첫 질문을 AI가 만드는 동안에는 점 세 개가 튀는 "생각 중" 말풍선, 질문이 오면 다시 떠오른다(key) */
              <div key={messages[0]?.text ?? "pending"} className="msg-in mt-7 flex min-h-[4.25rem] w-full items-start gap-2.5 text-left">
                {/* 대화 화면과 같은 자리에 어시스턴트 프로필(작은 구슬) */}
                <div className="w-8 flex-none pt-0.5">
                  <PersonaOrb size={32} still />
                </div>
                <div className="flex min-w-0 flex-col items-start">
                {messages[0]?.ctx && <CtxTag text={messages[0].ctx} />}
                <div
                  className={[
                    "max-w-[42ch] rounded-2xl rounded-tl-sm bg-gray-100 px-4 py-2.5 text-[0.98rem] font-medium leading-relaxed [word-break:keep-all]",
                    messages[0] ? "text-gray-800" : "text-gray-500",
                  ].join(" ")}
                >
                  {messages[0] ? (
                    typingIdx === 0 ? (
                      <TypingText text={messages[0].text} onDone={() => setTypedUpTo(1)} />
                    ) : (
                      messages[0].text
                    )
                  ) : (
                    <ThinkingDots label="첫 질문을 준비하고 있어요" />
                  )}
                </div>
                </div>
              </div>
              )}
              <style jsx>{`
                .greeting {
                  animation: greeting 2.6s ease both;
                }
                @keyframes greeting {
                  0% { opacity: 0; transform: translateY(8px); }
                  18% { opacity: 1; transform: translateY(0); }
                  80% { opacity: 1; transform: translateY(0); }
                  100% { opacity: 0; transform: translateY(-6px); }
                }
                .msg-in {
                  animation: msgIn 0.5s cubic-bezier(0.22, 1, 0.36, 1) both;
                  animation-delay: 0.15s;
                }
                @keyframes msgIn {
                  from { opacity: 0; transform: translateY(10px); }
                  to { opacity: 1; transform: translateY(0); }
                }
                @media (prefers-reduced-motion: reduce) {
                  .msg-in, .greeting { animation: none; }
                }
              `}</style>
            </div>
        </div>
      ) : (
        /* 대화 모드 (웹 메신저 스타일): "대화 시작"·안내와 말풍선이 함께 스크롤된다 */
        <div className="relative flex min-h-0 flex-1 flex-col">
          {/* 스크롤 영역을 좌우로 64px씩 넓히고(-mx-16) 같은 만큼 안쪽 여백(px-16)을 줘서, 말풍선 위치는 그대로 두고
              아바타 구슬의 빛(아래 22px·흐림 55px)과 떠다니는 움직임(최대 11px)이 영역 안에 들어오게 한다 */}
          {/* 스크롤바는 숨긴다(메신저처럼) — 휠·터치·키보드 스크롤은 그대로. 새 말풍선이 오면 맨 아래로 내려간다 */}
          {/* 대화 영역은 화면 맨 아래까지 이어지고, 입력창 줄(dockOverlay)이 그 위에 떠 있다 — 위로 올려 볼 때 말풍선이
              입력창 뒤로 흘러가며 반투명·흐림 너머로 비친다(메신저 앱처럼). 아래 여백 = 입력창 줄 높이(--dock-h) + 24px라서
              맨 아래에서는 마지막 말풍선이 입력창에 가리지 않는다 */}
          <div
            ref={listRef}
            className="-mx-16 min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-16 pb-[calc(var(--dock-h,0px)+1.5rem)] pt-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            // 영역 맨 위에 닿는 말풍선은 24px에 걸쳐 서서히 사라진다(잘린 선이 보이지 않게)
            style={{ maskImage: LIST_TOP_FADE, WebkitMaskImage: LIST_TOP_FADE }}
          >
              {/* 대화 맨 앞: "대화 시작"·시간 — 말풍선과 함께 스크롤된다 */}
              <div className="mb-2 flex flex-col items-center gap-0.5 text-center">
                <span className="text-[0.76rem] font-medium text-gray-400">대화 시작</span>
                <span className="text-[0.72rem] text-gray-300">{timeLabel}</span>
              </div>
              {messages.map((m, i) => {
                const prev = messages[i - 1];
                const firstOfGroup = !prev || prev.role !== m.role;
                if (m.role === "ai") {
                  // 앞 말풍선이 아직 쓰이는 중이면 차례를 기다린다
                  if (typingIdx >= 0 && i > typingIdx) return null;
                  return (
                    <div key={i} className={["flex items-start gap-2.5", firstOfGroup ? "mt-3" : "mt-1", i >= shownAtMount ? "bubble-in-ai" : ""].join(" ")}>
                      <div className="w-8 flex-none pt-0.5">{firstOfGroup && <PersonaOrb size={32} still />}</div>
                      <div className="max-w-[80%]">
                        {firstOfGroup && (
                          <p className="mb-1 pl-1 text-[0.78rem] font-semibold text-gray-500">인터뷰 어시스턴트</p>
                        )}
                        {m.ctx && <CtxTag text={m.ctx} />}
                        <div className="inline-block rounded-2xl rounded-tl-sm bg-gray-100 px-4 py-2.5 text-[0.93rem] font-medium leading-relaxed text-gray-800 [word-break:keep-all]">
                          {i === typingIdx ? (
                            <TypingText text={m.text} onTick={followBottom} onDone={() => setTypedUpTo(i + 1)} />
                          ) : (
                            m.text
                          )}
                        </div>
                      </div>
                    </div>
                  );
                }
                return (
                  <div key={i} className={["flex justify-end", firstOfGroup ? "mt-3" : "mt-1", i >= shownAtMount ? "bubble-in-user" : ""].join(" ")}>
                    {/* 여러 줄로 쓴 답변은 줄바꿈 그대로 보여 준다(whitespace-pre-wrap) */}
                    <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-brand-blue px-4 py-2.5 text-[0.93rem] font-medium leading-relaxed text-white [word-break:keep-all]">
                      {m.text}
                    </div>
                  </div>
                );
              })}
              {pending && (
                // 어시스턴트가 생각하는 중: 점 세 개가 차례로 튄다
                <div className="bubble-in-ai mt-3 flex items-start gap-2.5">
                  <div className="w-8 flex-none pt-0.5">
                    <PersonaOrb size={32} still />
                  </div>
                  <div className="inline-block rounded-2xl rounded-tl-sm bg-gray-100 px-4 py-2.5 text-[0.93rem] leading-relaxed">
                    <ThinkingDots label="다음 질문을 고르고 있어요" />
                  </div>
                </div>
              )}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={askBack}
        title="이전 단계로 돌아갈까요?"
        cancelLabel="계속 인터뷰하기"
        confirmLabel="돌아가기"
        onCancel={() => setAskBack(false)}
        onConfirm={() => {
          setAskBack(false);
          onBack?.();
        }}
      >
        대화는 그대로 남아 있어요. 다만 가릴 내용을 바꾸거나 자료를 새로 올리면 대화가 처음부터 시작돼요.
      </ConfirmDialog>
    </StepShell>
  );
}
