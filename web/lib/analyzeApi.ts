/**
 * AI 분석 API(/api/analyze)의 요청·응답 형식과 검증. 서버와 클라이언트가 함께 쓴다.
 *
 * 분석 단계에서 가린 자료를 AI가 읽고 출신 국가·지역·사건(연도)·위험과 행위자·조사 쟁점 후보를 뽑는다.
 * AI를 못 쓰면(키 없음·실패·시간 초과) 규칙 추출(lib/deid의 extract)로 돌아간다.
 *
 * 비식별 경계: 서버로 가는 요청은 반드시 buildAnalyzeRequest로 만든다.
 * - 비식별 화면에서 가린 글(maskedText)을 maskForAi에 한 번 더 넣는다 — 해제한 항목·새로 찾은 개인정보를 가리고,
 *   정확한 날짜는 연도만, 마을·읍 이름은 [장소]로 바꾼다.
 * - 앞에서부터 MAX_ANALYZE_TEXT자만 보낸다.
 * - 서버는 자리표시자 밖에 개인정보 후보가 남아 있으면 OpenAI로 보내지 않는다.
 */
import { extract, maskForAi, needsConfirmOf, type EventItem, type Extracted, type Mask, type RiskItem } from "@/lib/deid";
import { authFetch } from "@/lib/access/client";

export const ANALYZE_ENDPOINT = "/api/analyze";
/** 보낼 자료 글자 수 상한 (가린 뒤 기준) */
export const MAX_ANALYZE_TEXT = 12_000;
/** 한글 1자 = 3바이트 + JSON 여유 */
export const MAX_ANALYZE_BODY_BYTES = 48 * 1024;
export const MAX_EVENTS = 6;
export const MAX_RISKS = 6;
export const MAX_ANALYZE_ISSUES = 5;
/** 국가·지역·행위자·위험 한 칸 */
export const MAX_SHORT_TEXT = 40;
/** 사건 한 줄·쟁점 한 줄 */
export const MAX_LINE_TEXT = 120;
/** 서버의 OpenAI 시간 초과(40초)보다 조금 길게 — 서버가 llm_timeout을 돌려줄 여유 */
const CLIENT_TIMEOUT_MS = 45_000;

export interface AnalyzeRequest {
  /** 가린 자료 (MAX_ANALYZE_TEXT자 이내) */
  text: string;
  /** 자료가 길어 뒷부분을 잘랐는지 */
  truncated: boolean;
}

/** AI가 뽑은 값. 자료에 없으면 null·빈 배열 (추정 없음) */
export interface AnalyzeResult {
  country: string | null;
  region: string | null;
  events: EventItem[];
  risks: RiskItem[];
  issues: string[];
}

const NULLABLE_TEXT = { type: ["string", "null"] } as const;

/** OpenAI response_format(json_schema, strict)용 스키마 — AnalyzeResult와 같은 모양 */
export const ANALYZE_SCHEMA = {
  type: "object",
  properties: {
    country: NULLABLE_TEXT,
    region: NULLABLE_TEXT,
    events: {
      type: "array",
      items: {
        type: "object",
        properties: { when: NULLABLE_TEXT, what: { type: "string" } },
        required: ["when", "what"],
        additionalProperties: false,
      },
    },
    risks: {
      type: "array",
      items: {
        type: "object",
        properties: { risk: { type: "string" }, actor: NULLABLE_TEXT },
        required: ["risk", "actor"],
        additionalProperties: false,
      },
    },
    issues: { type: "array", items: { type: "string" } },
  },
  required: ["country", "region", "events", "risks", "issues"],
  additionalProperties: false,
} as const;

export function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 요청 본문 검증 (서버). 형식·길이가 어긋나면 null */
export function parseAnalyzeRequest(v: unknown): AnalyzeRequest | null {
  if (!isRecord(v) || typeof v.text !== "string" || typeof v.truncated !== "boolean") return null;
  if (!v.text.trim() || v.text.length > MAX_ANALYZE_TEXT) return null;
  return { text: v.text, truncated: v.truncated };
}

/** null·빈 문자열은 null, 길면 형식 오류(undefined) */
function optText(v: unknown, max: number): string | null | undefined {
  if (v === null) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (t.length > max) return undefined;
  return t || null;
}

/** 시기는 연도만 남긴다 ("2019년 3월" → "2019년", "2018~2019년" → "2018~2019년"). 연도가 없으면 null(미상) */
export function normalizeWhen(v: string | null): string | null {
  if (!v) return null;
  const years = v.match(/(?:19|20)\d{2}/g);
  if (!years) return null;
  const uniq = [...new Set(years)];
  return uniq.length > 1 ? `${uniq[0]}~${uniq[uniq.length - 1]}년` : `${uniq[0]}년`;
}

/**
 * AI 응답 검증 (서버: LLM 출력 / 클라이언트: API 응답). 모양이 어긋나면 null.
 * 개수가 넘치면 앞에서부터 자르고, 빈 항목·중복은 뺀다.
 */
export function parseAnalyzeResult(v: unknown): AnalyzeResult | null {
  if (!isRecord(v) || !Array.isArray(v.events) || !Array.isArray(v.risks) || !Array.isArray(v.issues)) return null;
  const country = optText(v.country, MAX_SHORT_TEXT);
  const region = optText(v.region, MAX_SHORT_TEXT);
  if (country === undefined || region === undefined) return null;

  const events: EventItem[] = [];
  for (const e of v.events) {
    if (!isRecord(e)) return null;
    const when = optText(e.when, MAX_SHORT_TEXT);
    const what = optText(e.what, MAX_LINE_TEXT);
    if (when === undefined || what === undefined) return null;
    if (!what || events.some((x) => x.what === what)) continue;
    events.push({ when: normalizeWhen(when), what });
  }

  const risks: RiskItem[] = [];
  for (const r of v.risks) {
    if (!isRecord(r)) return null;
    const risk = optText(r.risk, MAX_SHORT_TEXT);
    const actor = optText(r.actor, MAX_SHORT_TEXT);
    if (risk === undefined || actor === undefined) return null;
    if (!risk || risks.some((x) => x.risk === risk && x.actor === actor)) continue;
    risks.push({ risk, actor });
  }

  const issues: string[] = [];
  for (const it of v.issues) {
    const t = optText(it, MAX_LINE_TEXT);
    if (t === undefined) return null;
    if (t && !issues.includes(t)) issues.push(t);
  }

  return {
    // 신청인이 지금 머무는 나라는 출신국이 아니다 (규칙 추출의 HOST_COUNTRIES와 같은 기준)
    country: country && /^(?:대한민국|한국)$/.test(country) ? null : country,
    region,
    events: events.slice(0, MAX_EVENTS),
    risks: risks.slice(0, MAX_RISKS),
    issues: issues.slice(0, MAX_ANALYZE_ISSUES),
  };
}

/** AI 결과의 모든 글자 (서버가 개인정보 후보를 검사할 때 쓴다) */
export function resultTexts(r: AnalyzeResult): string[] {
  return [
    r.country ?? "",
    r.region ?? "",
    ...r.events.flatMap((e) => [e.when ?? "", e.what]),
    ...r.risks.flatMap((x) => [x.risk, x.actor ?? ""]),
    ...r.issues,
  ];
}

/** 서버로 보낼 요청을 만든다 (클라이언트). 외부로 나가는 분석 데이터는 반드시 이 함수를 거친다 */
export function buildAnalyzeRequest(maskedText: string, masks: readonly Mask[]): AnalyzeRequest {
  const [out] = maskForAi([maskedText.trim()], masks);
  // 자리표시자 중간에서 잘려 "[이름" 같은 조각이 남지 않게, 자를 때는 마지막 줄바꿈·공백에서 끊는다
  if (out.length <= MAX_ANALYZE_TEXT) return { text: out, truncated: false };
  const head = out.slice(0, MAX_ANALYZE_TEXT);
  const cut = Math.max(head.lastIndexOf("\n"), head.lastIndexOf(" "));
  return { text: cut > MAX_ANALYZE_TEXT / 2 ? head.slice(0, cut) : head, truncated: true };
}

/** AI 결과 → 화면·인터뷰가 쓰는 Extracted (자료에서 못 찾은 항목은 needsConfirm으로) */
export function toExtracted(r: AnalyzeResult): Extracted {
  return { ...r, needsConfirm: needsConfirmOf(r) };
}

/** 분석을 서버에 묻는다 (클라이언트). 실패·시간 초과·형식 오류면 null */
export async function fetchAnalysis(req: AnalyzeRequest, signal: AbortSignal): Promise<AnalyzeResult | null> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal.addEventListener("abort", onAbort);
  const timer = setTimeout(onAbort, CLIENT_TIMEOUT_MS);
  try {
    const res = await authFetch(ANALYZE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return parseAnalyzeResult(data);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}

export type AnalysisSource = "ai" | "rules";

/** 가린 자료를 분석한다: AI → 안 되면 규칙 추출. 어느 쪽으로 뽑았는지도 돌려준다 */
export async function analyzeDocument(
  maskedText: string,
  masks: readonly Mask[],
  signal: AbortSignal,
): Promise<{ extracted: Extracted; source: AnalysisSource }> {
  const result = maskedText.trim() ? await fetchAnalysis(buildAnalyzeRequest(maskedText, masks), signal) : null;
  if (result) return { extracted: toExtracted(result), source: "ai" };
  return { extracted: extract(maskedText), source: "rules" };
}
