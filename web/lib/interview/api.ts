/**
 * AI 인터뷰 API(/api/interview)의 요청·응답 형식과 검증. 서버와 클라이언트가 함께 쓴다.
 *
 * 비식별 경계: 서버로 가는 요청은 반드시 buildInterviewRequest로 만든다.
 * - 질문·답변·쟁점은 maskForAi(해제한 항목도 다시 가림)를 거친 마스킹본만 넣는다.
 * - messages(원문 대화)·rawText·plan.issues 원문은 요청에 쓰지 않는다.
 * - known(이미 확인된 조건)도 같은 maskForAi를 거치고, 항목마다 MAX_KNOWN_TEXT자로 자른다.
 * - missing은 고정된 항목 이름(ASK_KEYS)만 담는다 — 사건 내용이 없다.
 * - doc(업로드 자료 요약: 국가·연도별 사건·위험과 행위자)도 maskForAi를 거친다 — AI가 자료를 알고 묻게 한다.
 * - docText(비식별 화면에서 가린 자료 본문)도 같은 maskForAi를 거치고, 앞에서부터 MAX_DOC_BODY자만 보낸다.
 *   요약만으로는 빠지는 내용이 많아, AI가 원문을 직접 읽고 자료에 있는 것은 묻지 않게 한다.
 * - 예외(raw): 파일 없이 직접 적은 글로 시작한 사건은 마스킹하지 않고 원문을 보낸다.
 *
 * 응답에는 다음 질문과 함께 facts(지금까지 대화에서 사용자가 직접 말한 사실)가 온다.
 * 답 하나에 국가·시기·박해가 함께 들어 있어도 칸마다 다시 묻지 않게 하려는 것. 말하지 않은 값은 null(미상).
 */
import { maskForAi, type Mask } from "@/lib/deid";
import { VERDICTS, isVerdict, type Verdict } from "@/lib/interview/answerCheck";
export { VERDICTS, REJECTED_VERDICTS, isRejected, isVerdict, type Verdict } from "@/lib/interview/answerCheck";
import { ASK_KEYS, type AskKey, type CaseConditions } from "@/lib/interview/caseConditions";
import { QUESTION_KINDS, isQuestionKind, isUnknownAnswer, type QuestionKind } from "@/lib/interview/questionCheck";
import { authFetch } from "@/lib/access/client";

export const INTERVIEW_ENDPOINT = "/api/interview";
// 변호사가 사건 경위를 한 번에 길게 적을 수 있게 답변 길이·본문 한도를 넉넉히 둔다
// 가린 자료 본문(docText, 한글 1자 = 3바이트)까지 담는다
export const MAX_BODY_BYTES = 80 * 1024;
export const MAX_HISTORY = 12;
export const MAX_ISSUES = 10;
export const MAX_TEXT = 1000;
export const MAX_QUESTION_TEXT = 200;
export const MAX_KNOWN_TEXT = 40;
/** 자료 요약 줄 수·한 줄 길이 상한 */
export const MAX_DOC_NOTES = 12;
export const MAX_DOC_TEXT = 200;
/** 보낼 자료 본문 글자 수 상한 (가린 뒤 기준, 분석 단계와 같은 양) */
export const MAX_DOC_BODY = 12_000;
export const KNOWN_KEYS = ["country", "region", "period", "profile"] as const;
/** 추천 답변 칩 개수·한 개 길이 상한 */
export const MAX_SUGGESTIONS = 4;
export const MAX_SUGGESTION_TEXT = 30;
/** facts 항목 하나의 최대 길이 */
export const MAX_FACT_TEXT = 200;
/** facts.issues 최대 개수 */
export const MAX_FACT_ISSUES = 5;
/** 이 수만큼 답하면 더 묻지 않는다 (LLM·규칙 공통) */
export const MAX_QUESTIONS = 10;
/** facts.unsure(확인이 필요한 답) 개수·한 줄 길이 상한 */
export const MAX_UNSURE = 4;
export const MAX_UNSURE_TEXT = 120;
/** judge.reason 길이 상한 */
export const MAX_REASON_TEXT = 200;

/** 서버의 OpenAI 시간 초과(25초)보다 조금 길게 — 서버가 llm_timeout을 돌려줄 여유 */
const CLIENT_TIMEOUT_MS = 27_000;

export interface HistoryItem {
  q: string;
  a: string;
  kind: QuestionKind;
  /** 이 답을 AI가 어떻게 판정했는지 (다음 차례 AI가 몇 번째 되묻기인지 안다). 아직 판정 전이면 없다 */
  verdict?: Verdict;
}

export type KnownKey = (typeof KNOWN_KEYS)[number];
/** 이미 확인된 사건 조건 (마스킹·MAX_KNOWN_TEXT자 이내). 모르면 null */
export type Known = Record<KnownKey, string | null>;

export interface InterviewRequest {
  /** 마스킹된 질문·답변 이력 */
  history: HistoryItem[];
  /** 마스킹된 쟁점 요약 */
  issues: string[];
  /** 이미 확인된 조건 — LLM이 다시 묻지 않게 한다. 구버전 요청엔 없다(서버가 모두 null로 채움) */
  known: Known;
  /** 아직 확인하지 않은 항목 (askMissing). 구버전 요청엔 없다(서버가 빈 배열로 채움) */
  missing: AskKey[];
  /** 업로드 자료 요약 (마스킹본, 한 줄에 하나). 파일 없이 시작했거나 구버전 요청엔 빈 배열 */
  doc: string[];
  /** 가린 자료 본문 (MAX_DOC_BODY자 이내). 파일 없이 시작했거나 구버전 요청엔 빈 문자열 */
  docText: string;
  /** 자료가 길어 본문 뒷부분을 잘랐는지 */
  docTruncated: boolean;
  /** true면 마스킹하지 않은 원문 요청 (파일 없이 직접 적은 글로 시작한 사건). 서버도 AI 응답의 개인정보 검사를 건너뛴다 */
  raw?: boolean;
}

/**
 * 지금까지 대화에서 사용자가 직접 말한 사실 (마스킹본 그대로, 추정 없음). 말하지 않았으면 null·빈 배열.
 * 자리표시자([이름1] 등)가 섞여 올 수 있다 — 화면에 그대로 보여 주고 확정 화면에서 고칠 수 있다.
 */
export interface InterviewFacts {
  country: string | null;
  region: string | null;
  /** 연도 표현 그대로 (조건으로 쓸 때 normalizePeriod로 연 단위만 남긴다) */
  period: string | null;
  profile: string | null;
  /** 박해·위험과 그 행위자 */
  persecution: string | null;
  /** 사용자가 조사하고 싶다고 말한 쟁점 */
  issues: string[];
  /** 되물어도 말이 안 되거나 어긋나 확인이 필요한 답 (확정 화면에 보여 준다). 예: "시기: 2080년이라고 답함(미래 연도)" */
  unsure: string[];
}

export const FACT_KEYS = ["country", "region", "period", "profile", "persecution"] as const;
export const EMPTY_FACTS: InterviewFacts = { country: null, region: null, period: null, profile: null, persecution: null, issues: [], unsure: [] };

export interface Judge {
  verdict: Verdict;
  /** 판정 이유 한 줄 (로그·되묻기에 쓴다, 화면에 그대로 보이지 않는다) */
  reason: string;
}

export interface NextQuestion {
  /** 방금 받은 답(history의 마지막)의 판정. 첫 질문이면 ok */
  judge: Judge;
  question: string;
  kind: QuestionKind;
  /** 질문 위에 붙는 짧은 맥락. 없으면 빈 문자열 */
  ctx: string;
  /** true면 더 물을 것이 없다 (question은 무시) */
  done: boolean;
  facts: InterviewFacts;
  /** 이 질문에 사용자가 할 법한 짧은 답 (추천 칩). AI가 대화·자료를 보고 만든다. 없으면 빈 배열 */
  suggestions: string[];
}

const NULLABLE_TEXT = { type: ["string", "null"] } as const;

/** OpenAI response_format(json_schema, strict)용 스키마 — NextQuestion과 같은 모양 */
export const NEXT_QUESTION_SCHEMA = {
  type: "object",
  properties: {
    // 판정을 맨 앞에 둔다 — 질문을 만들기 전에 방금 답부터 따지게
    judge: {
      type: "object",
      properties: {
        verdict: { type: "string", enum: [...VERDICTS] },
        reason: { type: "string" },
      },
      required: ["verdict", "reason"],
      additionalProperties: false,
    },
    question: { type: "string" },
    kind: { type: "string", enum: [...QUESTION_KINDS] },
    ctx: { type: "string" },
    done: { type: "boolean" },
    suggestions: { type: "array", items: { type: "string" } },
    facts: {
      type: "object",
      properties: {
        country: NULLABLE_TEXT,
        region: NULLABLE_TEXT,
        period: NULLABLE_TEXT,
        profile: NULLABLE_TEXT,
        persecution: NULLABLE_TEXT,
        issues: { type: "array", items: { type: "string" } },
        unsure: { type: "array", items: { type: "string" } },
      },
      required: [...FACT_KEYS, "issues", "unsure"],
      additionalProperties: false,
    },
  },
  required: ["judge", "question", "kind", "ctx", "done", "suggestions", "facts"],
  additionalProperties: false,
} as const;

export function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isText(v: unknown, max: number): v is string {
  return typeof v === "string" && v.length <= max;
}

const EMPTY_KNOWN: Known = { country: null, region: null, period: null, profile: null };

/** known 검증: 정확히 KNOWN_KEYS만, 각 값은 null 또는 비어 있지 않은 MAX_KNOWN_TEXT자 이내 문자열 */
function parseKnown(v: unknown): Known | null {
  if (!isRecord(v)) return null;
  const keys = Object.keys(v);
  if (keys.length !== KNOWN_KEYS.length || !keys.every((k) => (KNOWN_KEYS as readonly string[]).includes(k))) return null;
  const known: Known = { ...EMPTY_KNOWN };
  for (const k of KNOWN_KEYS) {
    const x = v[k];
    if (x === null) continue;
    if (!isText(x, MAX_KNOWN_TEXT) || !x.trim()) return null;
    known[k] = x;
  }
  return known;
}

/** missing 검증: 배열, ASK_KEYS 값만, 중복 없음 (그러면 길이도 ASK_KEYS.length 이하) */
function parseMissing(v: unknown): AskKey[] | null {
  if (!Array.isArray(v) || v.length > ASK_KEYS.length) return null;
  const out: AskKey[] = [];
  for (const x of v) {
    const k = ASK_KEYS.find((a) => a === x);
    if (!k || out.includes(k)) return null;
    out.push(k);
  }
  return out;
}

/** 요청 본문 검증 (서버). 형식·개수·길이가 하나라도 어긋나면 null */
export function parseInterviewRequest(v: unknown): InterviewRequest | null {
  if (!isRecord(v) || !Array.isArray(v.history) || !Array.isArray(v.issues)) return null;
  if (v.history.length > MAX_HISTORY || v.issues.length > MAX_ISSUES) return null;
  const history: HistoryItem[] = [];
  for (const h of v.history) {
    if (!isRecord(h) || !isText(h.q, MAX_TEXT) || !isText(h.a, MAX_TEXT) || !isQuestionKind(h.kind)) return null;
    if (h.verdict !== undefined && !isVerdict(h.verdict)) return null;
    history.push({ q: h.q, a: h.a, kind: h.kind, ...(h.verdict ? { verdict: h.verdict } : {}) });
  }
  const issues: string[] = [];
  for (const it of v.issues) {
    if (!isText(it, MAX_TEXT)) return null;
    issues.push(it);
  }
  // known은 선택 필드: 없으면(구버전) 모두 null, 있으면 엄격히 검사
  const known = v.known === undefined ? { ...EMPTY_KNOWN } : parseKnown(v.known);
  if (!known) return null;
  // missing도 선택 필드: 없으면(구버전) 빈 배열
  const missing = v.missing === undefined ? [] : parseMissing(v.missing);
  if (!missing) return null;
  // doc도 선택 필드: 없으면 빈 배열, 있으면 개수·길이를 엄격히 검사
  let doc: string[] = [];
  if (v.doc !== undefined) {
    if (!Array.isArray(v.doc) || v.doc.length > MAX_DOC_NOTES) return null;
    for (const d of v.doc) if (!isText(d, MAX_DOC_TEXT)) return null;
    doc = v.doc as string[];
  }
  // docText도 선택 필드: 없으면 빈 문자열
  if (v.docText !== undefined && !isText(v.docText, MAX_DOC_BODY)) return null;
  if (v.docTruncated !== undefined && typeof v.docTruncated !== "boolean") return null;
  const docText = typeof v.docText === "string" ? v.docText : "";
  const docTruncated = v.docTruncated === true;
  if (v.raw !== undefined && typeof v.raw !== "boolean") return null;
  return { history, issues, known, missing, doc, docText, docTruncated, ...(v.raw ? { raw: true } : {}) };
}

/** 자리표시자 중간에서 잘려 "[이름" 같은 조각이 남지 않게, max자를 넘으면 마지막 줄바꿈·공백에서 끊는다 */
export function cutDocText(text: string, max: number = MAX_DOC_BODY): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  const head = text.slice(0, max);
  const cut = Math.max(head.lastIndexOf("\n"), head.lastIndexOf(" "));
  return { text: cut > max / 2 ? head.slice(0, cut) : head, truncated: true };
}

/** facts 검증: 항목마다 null 또는 MAX_FACT_TEXT자 이내 문자열(빈 문자열은 null로), 쟁점은 MAX_FACT_ISSUES개까지 */
export function parseFacts(v: unknown): InterviewFacts | null {
  if (!isRecord(v) || !Array.isArray(v.issues)) return null;
  const facts: InterviewFacts = { ...EMPTY_FACTS, issues: [], unsure: [] };
  for (const k of FACT_KEYS) {
    const x = v[k];
    if (x === null || x === undefined) continue;
    if (!isText(x, MAX_FACT_TEXT)) return null;
    facts[k] = x.trim() || null;
  }
  for (const it of v.issues.slice(0, MAX_FACT_ISSUES)) {
    if (!isText(it, MAX_FACT_TEXT)) return null;
    if (it.trim()) facts.issues.push(it.trim());
  }
  if (v.unsure !== undefined) {
    if (!Array.isArray(v.unsure)) return null;
    for (const u of v.unsure.slice(0, MAX_UNSURE)) {
      if (!isText(u, MAX_UNSURE_TEXT)) return null;
      if (u.trim() && !facts.unsure.includes(u.trim())) facts.unsure.push(u.trim());
    }
  }
  return facts;
}

/**
 * 추천 답변 검증: 없으면 빈 배열(예전 응답), 있으면 문자열 배열. 앞뒤 공백 정리, 빈 것·긴 것·중복·"모름" 류는 뺀다
 * (모르면 사용자가 직접 적는다). 최대 MAX_SUGGESTIONS개
 */
export function parseSuggestions(v: unknown): string[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string") return null;
    const t = x.trim();
    if (!t || t.length > MAX_SUGGESTION_TEXT || out.includes(t) || isUnknownAnswer(t)) continue;
    out.push(t);
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out;
}

/** facts의 모든 글자 (서버가 개인정보 후보를 검사할 때 쓴다) */
export function factTexts(f: InterviewFacts): string[] {
  return [...FACT_KEYS.map((k) => f[k] ?? ""), ...f.issues, ...f.unsure];
}

/**
 * 새 facts로 갱신하되, 새 응답이 비워 둔 항목은 이전 값을 지킨다 (이력이 잘려 AI가 앞의 답을 못 볼 때 대비).
 * 쟁점은 AI가 대화 전체를 보고 다시 정리한 목록이므로 합치지 않고 바꾼다 (같은 쟁점이 말만 바뀌어 쌓이지 않게).
 */
export function mergeFacts(prev: InterviewFacts, next: InterviewFacts): InterviewFacts {
  // 확인 필요 목록도 AI가 대화 전체를 보고 다시 정리한 것으로 바꾼다 — 나중에 바로잡은 답은 목록에서 빠진다
  const out: InterviewFacts = {
    ...prev,
    issues: next.issues.length > 0 ? [...new Set(next.issues)] : prev.issues,
    unsure: [...new Set(next.unsure)],
  };
  for (const k of FACT_KEYS) out[k] = next[k] ?? prev[k];
  return out;
}

/** 다음 질문 검증 (서버: LLM 출력 / 클라이언트: API 응답) */
export function parseNextQuestion(v: unknown): NextQuestion | null {
  if (!isRecord(v)) return null;
  const { question, kind, ctx, done } = v;
  if (typeof question !== "string" || typeof ctx !== "string" || typeof done !== "boolean" || !isQuestionKind(kind)) return null;
  const q = question.trim();
  const c = ctx.trim();
  if (q.length > MAX_QUESTION_TEXT || c.length > MAX_QUESTION_TEXT) return null;
  if (!done && !q) return null;
  const facts = parseFacts(v.facts);
  if (!facts) return null;
  const suggestions = parseSuggestions(v.suggestions);
  if (!suggestions) return null;
  const judge = parseJudge(v.judge);
  if (!judge) return null;
  return { judge, question: q, kind, ctx: c, done, facts, suggestions };
}

/** 판정 검증: 없으면 ok(예전 응답), 있으면 정해진 판정과 MAX_REASON_TEXT자 이내 이유 */
export function parseJudge(v: unknown): Judge | null {
  if (v === undefined) return { verdict: "ok", reason: "" };
  if (!isRecord(v) || !isVerdict(v.verdict) || typeof v.reason !== "string") return null;
  return { verdict: v.verdict, reason: v.reason.trim().slice(0, MAX_REASON_TEXT) };
}

/**
 * 서버로 보낼 요청을 만든다 (클라이언트). 외부로 나가는 인터뷰 데이터는 반드시 이 함수를 거친다.
 * 질문·답변·쟁점·known을 한 번에 maskForAi에 넣어 같은 값은 같은 자리표시자가 되게 한다.
 * conditions는 buildCaseConditions(extracted, qa)의 결과, missing은 askMissing의 결과, docNotes는 자료 요약(docNotesOf),
 * docText는 비식별 화면에서 가린 자료 본문(maskedText).
 * 본문 한도를 넘으면 오래된 이력부터 뺀다.
 * raw가 true면(파일 없이 직접 적은 글로 시작한 사건) 마스킹하지 않고 원문 그대로 담는다.
 */
export function buildInterviewRequest(
  qa: readonly HistoryItem[],
  issues: readonly string[],
  masks: readonly Mask[],
  conditions: Pick<CaseConditions, KnownKey>,
  missing: readonly AskKey[] = [],
  docNotes: readonly string[] = [],
  docText = "",
  raw = false,
): InterviewRequest {
  const recent = qa.slice(-MAX_HISTORY);
  const topIssues = issues.slice(0, MAX_ISSUES);
  const knownIn = KNOWN_KEYS.map((k) => conditions[k]?.trim() ?? "");
  const docIn = docNotes.slice(0, MAX_DOC_NOTES);
  const texts = [...recent.flatMap((h) => [h.q, h.a]), ...topIssues, ...knownIn, ...docIn, docText.trim()];
  const masked = raw ? texts : maskForAi(texts, masks);
  const cut = (s: string) => s.slice(0, MAX_TEXT);

  let history: HistoryItem[] = recent.map((h, i) => ({
    q: cut(masked[2 * i]),
    a: cut(masked[2 * i + 1]),
    kind: h.kind,
    ...(h.verdict ? { verdict: h.verdict } : {}),
  }));
  const outIssues = masked.slice(recent.length * 2, recent.length * 2 + topIssues.length).map(cut);
  const knownOut = masked.slice(recent.length * 2 + topIssues.length, recent.length * 2 + topIssues.length + KNOWN_KEYS.length);
  const docStart = recent.length * 2 + topIssues.length + KNOWN_KEYS.length;
  const doc = masked.slice(docStart, docStart + docIn.length).map((d) => d.slice(0, MAX_DOC_TEXT));
  const body = cutDocText(masked[docStart + docIn.length]);
  const known: Known = { ...EMPTY_KNOWN };
  KNOWN_KEYS.forEach((k, i) => {
    // shortcut: 자리표시자 중간에서 잘리면 "[이름" 같은 조각이 남는다(서버 검사는 통과, LLM엔 무의미). 40자 넘는 조건이 흔해지면 낱말 경계로 자른다.
    known[k] = knownOut[i].slice(0, MAX_KNOWN_TEXT).trim() || null;
  });
  const outMissing = [...new Set(missing)];
  const make = (): InterviewRequest => ({
    history,
    issues: outIssues,
    known,
    missing: outMissing,
    doc,
    docText: body.text,
    docTruncated: body.truncated,
    ...(raw ? { raw: true } : {}),
  });
  while (history.length > 0 && byteLength(JSON.stringify(make())) > MAX_BODY_BYTES) {
    history = history.slice(1);
  }
  return make();
}

/**
 * 업로드 자료 분석값 → AI에 넘길 요약 줄들 (아직 마스킹 전 — buildInterviewRequest가 가린다).
 * 국가·지역, 연도별 사건, 위험과 그 행위자, 자료에서 확인되지 않은 점. 자료가 없으면 빈 배열.
 */
export function docNotesOf(ex: {
  country: string | null;
  region: string | null;
  events: readonly { when: string | null; what: string }[];
  risks: readonly { risk: string; actor: string | null }[];
  needsConfirm: readonly string[];
} | null): string[] {
  if (!ex) return [];
  const notes: string[] = [];
  if (ex.country || ex.region) notes.push(`자료에 나온 국가·지역: ${[ex.country, ex.region].filter(Boolean).join(" ")}`);
  for (const e of ex.events) notes.push(`자료의 사건(${e.when ?? "시기 미상"}): ${e.what}`);
  for (const r of ex.risks) notes.push(`자료의 위험: ${r.risk}${r.actor ? ` (행위자: ${r.actor})` : ""}`);
  if (ex.needsConfirm.length) notes.push(`자료에서 확인되지 않은 점: ${ex.needsConfirm.join(", ")}`);
  return notes.slice(0, MAX_DOC_NOTES).map((n) => n.slice(0, MAX_DOC_TEXT));
}

/** 다음 질문을 서버에 묻는다 (클라이언트). 실패·시간 초과·형식 오류면 null → 호출부가 규칙 기반 질문으로 폴백 */
export async function fetchNextQuestion(req: InterviewRequest, signal: AbortSignal): Promise<NextQuestion | null> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal.addEventListener("abort", onAbort);
  const timer = setTimeout(onAbort, CLIENT_TIMEOUT_MS);
  try {
    const res = await authFetch(INTERVIEW_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return parseNextQuestion(data);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}
