import { evidenceIdentity } from "./evidenceIdentity";
/**
 * ⑧ 의미검색 → ⑨ 문단 선택 → ⑩ 번역 → ⑪ 근거 카드(게이트).
 *
 * 철칙(PRD §5·§6)을 코드로 강제한다:
 *  - 모델은 문단 번호(para_ids)와 범주만 고른다. 원문 텍스트는 수집본에서 잘라 넣는다.
 *  - 모델에게 실제로 보여 준 문단(=열람 기록)만 인용할 수 있다.
 *  - 번역과 설명은 따로 검증하고, 확인된 원문은 보조 정보의 오류가 있어도 남긴다.
 *  - 범주는 확인 가능한 것은 도구가 낮춘다(과대평가 방지): 출처 등급은 도메인 기준, 다루는 연도가 어긋나면 시기 하향,
 *    문단에 지명이 없으면 지역 일치 불인정. 모르는 메타데이터는 미상(null).
 */
import { cosine, embed, structured, type LlmConfig } from "./openai";
import { sourceLinks } from "./links";
import { invalidAssessmentKeys, validity } from "./score";
import { AGGREGATORS, coveredYearFromUrl, domainMatches, domainOf, periodYears, publisherForUrl, tierForUrl } from "./sources";
import type { Assessment, CollectedDoc, DocMeta, EvidenceCard, Paragraph, TextRange } from "./types";

/** 의미검색 순위에 넣을 문단: 소제목·아주 짧은 조각은 빼되, 인용 후보 문맥으로는 보여 준다 */
const MIN_RANK_CHARS = 60;
const MAX_RANK_PARAS = 4000;
const TOP_PER_ISSUE = 12;
export const LONG_REPORT_PAGES = 40;
const LONG_REPORT_TOP_PER_ISSUE = 16;
const CONTEXT_PER_ISSUE = 8;
const MAX_SHOWN = 60;
const HEAD_PARAS = 6;
const CONTEXT_BATCH_LIMIT = HEAD_PARAS + CONTEXT_PER_ISSUE * 3;
const MAX_PARAS_PER_CARD = 8;
const ORIGINAL_SENTENCES = new Intl.Segmenter("en", { granularity: "sentence" });

function sentenceRanges(text: string, segmenter: Intl.Segmenter): TextRange[] {
  // [123] 각주를 문장 시작으로 오인하지 않도록 경계를 찾을 때만 같은 길이의 공백으로 본다.
  const forSegmentation = text.replace(/\[\d{1,4}\]/g, marker => " ".repeat(marker.length));
  return Array.from(segmenter.segment(forSegmentation), ({ segment, index }) => ({
    start: index + segment.length - segment.trimStart().length,
    end: index + segment.trimEnd().length,
  })).filter(({ start, end }) => start < end);
}

/** 판정·임베딩에 넘기는 쟁점. 쟁점 원문(한국어 사건 문장)은 외부로 보내지 않으려고 영문 명제만 둔다. */
export interface IssueQuery {
  issueId: string;
  englishIssue: string;
}

/** 의미검색 대상 문단: 소제목과 아주 짧은 조각은 뺀다. 창고 미리 채우기도 같은 문단을 넣는다 */
export function rankableParagraphs(doc: Pick<CollectedDoc, "paragraphs">): Paragraph[] {
  return doc.paragraphs.filter((p) => p.text.length >= MIN_RANK_CHARS && !p.heading).slice(0, MAX_RANK_PARAS);
}

/** ⑧ 쟁점별로 문서 안 문단 순위를 매긴다 (임베딩 코사인). 순위만 정하고 인용 판단은 하지 않는다. */
export async function rankParagraphs(
  cfg: LlmConfig,
  doc: CollectedDoc,
  issues: readonly IssueQuery[],
  issueVectors: Map<string, number[]>,
  /** 문단 벡터를 받아 갈 곳(문서 창고). 순위에는 영향을 주지 않는다 */
  onVectors?: (paraIds: number[], vectors: number[][]) => void,
): Promise<Map<string, { paraId: number; score: number }[]>> {
  const rankable = rankableParagraphs(doc);
  const out = new Map<string, { paraId: number; score: number }[]>();
  if (rankable.length === 0) {
    for (const i of issues) out.set(i.issueId, []);
    return out;
  }
  const vecs = await embed(cfg, rankable.map((p) => p.text));
  onVectors?.(rankable.map((p) => p.paraId), vecs);
  for (const i of issues) {
    const q = issueVectors.get(i.issueId);
    if (!q) continue;
    const scored = rankable.map((p, k) => ({ paraId: p.paraId, score: cosine(q, vecs[k]) }));
    scored.sort((a, b) => b.score - a.score);
    out.set(i.issueId, scored);
  }
  return out;
}

/** 문서 머리, 쟁점별 상위 문단, 순위가 가장 높은 문단의 앞뒤 문맥을 보여 준다. */
export function shownSet(doc: CollectedDoc, ranked: Map<string, { paraId: number; score: number }[]>, topPerIssue = TOP_PER_ISSUE): number[] {
  const ids = new Set<number>();
  const byId = new Map(doc.paragraphs.map((p) => [p.paraId, p]));
  for (const p of doc.paragraphs.slice(0, HEAD_PARAS)) ids.add(p.paraId);
  // 쟁점별로 번갈아 넣어 한 쟁점이 자리를 다 쓰지 않게 한다
  const lists = [...ranked.values()].map((l) => l.slice(0, topPerIssue));
  for (let rank = 0; rank < topPerIssue; rank++) {
    for (const l of lists) {
      const hit = l[rank];
      if (!hit) continue;
      const nearby = rank < CONTEXT_PER_ISSUE ? [hit.paraId - 1, hit.paraId, hit.paraId + 1] : [hit.paraId];
      for (const id of nearby) {
        if (byId.has(id) && ids.size < MAX_SHOWN) ids.add(id);
      }
    }
  }
  return [...ids].sort((a, b) => a - b);
}

/** 각 쟁점의 열람 범위를 유지하면서 큰 선별 요청을 나눈다. */
export function selectionBatches(
  doc: CollectedDoc,
  ranked: Parameters<typeof shownSet>[1],
  issues: readonly IssueQuery[],
): { shown: number[]; issues: readonly IssueQuery[] }[] {
  const topPerIssue = (doc.pages ?? 0) >= LONG_REPORT_PAGES ? LONG_REPORT_TOP_PER_ISSUE : TOP_PER_ISSUE;
  const combined = shownSet(doc, ranked, topPerIssue);
  const singleIssueLimit = CONTEXT_BATCH_LIMIT + TOP_PER_ISSUE - CONTEXT_PER_ISSUE;
  if (issues.length <= 1 || combined.length <= singleIssueLimit) return [{ shown: combined, issues }];
  return issues.map((issue) => ({
    shown: shownSet(doc, new Map([[issue.issueId, ranked.get(issue.issueId) ?? []]]), topPerIssue),
    issues: [issue],
  }));
}

/** 긴 PDF의 2차 검토는 아직 보지 않은 다음 순위 문단과 문맥만 사용한다. */
export function expandedSelectionBatch(
  doc: CollectedDoc,
  ranked: readonly { paraId: number; score: number }[],
  issue: IssueQuery,
  seen: ReadonlySet<number>,
): { shown: number[]; issues: IssueQuery[] } | undefined {
  if ((doc.pages ?? 0) < LONG_REPORT_PAGES) return;
  const next = ranked.filter(hit => !seen.has(hit.paraId)).slice(0, TOP_PER_ISSUE);
  if (!next.length) return;
  const existing = new Set(doc.paragraphs.map(para => para.paraId));
  const ids = new Set<number>();
  for (const [index, hit] of next.entries()) {
    const context = index < CONTEXT_PER_ISSUE ? [hit.paraId - 1, hit.paraId, hit.paraId + 1] : [hit.paraId];
    for (const id of context) if (existing.has(id) && !seen.has(id)) ids.add(id);
  }
  return { shown: [...ids].sort((a, b) => a - b), issues: [issue] };
}

// ── 모델 판정 ───────────────────────────────────────────────

const ENUMS = {
  issue_fit: ["direct", "partial", "background", "none"],
  time: ["match", "adjacent", "mismatch", "unknown"],
  region: ["match", "national", "other", "unknown"],
  group: ["match", "broader", "other"],
  activity_level: ["match", "broader", "higher_only", "unknown"],
  risk_type: ["match", "related", "other"],
  source_tier: ["gov_io", "tribunal_coi", "ngo_major", "research", "news_international", "news_local", "other"],
  specificity: ["concrete", "general"],
  stance: ["supports", "limits"],
} as const;

const PROTECTION_OUTCOMES = ["actual_outcome", "procedure_only", "unconfirmed", "not_applicable"] as const;

export function asksProtectionAfterReporting(issue: string): boolean {
  const reported = /신고|고소|민원|\bcomplaints?\b|\b(?:after|following|upon) report(?:s|ed|ing)?\b|\breport(?:s|ed|ing)?\b.{0,60}\bto (?:the )?police\b|\bfil(?:e|es|ed|ing) a case\b/i.test(issue);
  const protection = /보호|안전|재피해|protect|safety|re[- ]?victimi[sz]/i.test(issue);
  return reported && protection;
}

const nullableString = { type: ["string", "null"] };

const SELECT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["meta", "selections"],
  properties: {
    meta: {
      type: "object",
      additionalProperties: false,
      required: ["publisher", "title", "published", "coverage"],
      properties: { publisher: nullableString, title: nullableString, published: nullableString, coverage: nullableString },
    },
    selections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["issue_id", "para_ids", "translation", "highlight", "relevance", "purpose", "limits", "protection_outcome", "assessment"],
        properties: {
          issue_id: { type: "string" },
          para_ids: { type: "array", items: { type: "integer" } },
          translation: { type: "array", items: { type: "string" } },
          highlight: {
            type: ["object", "null"],
            additionalProperties: false,
            required: ["para_id", "original_sentence", "translation_quote"],
            properties: {
              para_id: { type: "integer" },
              original_sentence: { type: "integer" },
              translation_quote: { type: "string" },
            },
          },
          relevance: { type: "string" },
          purpose: { type: "string" },
          limits: { type: "string" },
          protection_outcome: { type: "string", enum: PROTECTION_OUTCOMES },
          assessment: {
            type: "object",
            additionalProperties: false,
            required: Object.keys(ENUMS),
            properties: Object.fromEntries(Object.entries(ENUMS).map(([k, v]) => [k, { type: "string", enum: [...v] }])),
          },
        },
      },
    },
  },
} as const;

const ANNOTATION_FIELDS = new Set(["translation", "highlight", "relevance", "purpose", "limits"]);
const selectionItem = SELECT_SCHEMA.properties.selections.items;
const ORIGINAL_SELECTION_SCHEMA = {
  ...SELECT_SCHEMA,
  properties: {
    ...SELECT_SCHEMA.properties,
    selections: {
      ...SELECT_SCHEMA.properties.selections,
      items: {
        ...selectionItem,
        required: selectionItem.required.filter(key => !ANNOTATION_FIELDS.has(key)),
        properties: Object.fromEntries(Object.entries(selectionItem.properties).filter(([key]) => !ANNOTATION_FIELDS.has(key))),
      },
    },
  },
};

/** 번역 지시(문체·고유명사 표기 등)를 바꾸면 올린다 — 저장해 둔 번역과 섞이지 않게 하는 열쇠다 */
export const TRANSLATION_PROMPT_VERSION = "select-2";

const SELECT_ANNOTATION_INSTRUCTIONS = ` - translation: 고른 문단마다 1:1 국문 번역(평어체 "~하였다", "~이다"). 고유명사는 첫 등장 시 로마자 병기, 예: 켐 소카(Kem Sokha). 문단 수와 번역 수가 같아야 한다. 요약·생략 금지.
 - highlight: 쟁점과 가장 직접적으로 관련된 문장 한 개를 고른다. para_id는 선택한 문단 번호, original_sentence는 그 문단의 [S숫자] 숫자, translation_quote는 같은 문단의 국문 번역에서 그 원문 문장을 옮긴 부분을 한 글자도 바꾸지 않고 그대로 복사한 글이다(문장 순서를 세지 않는다). 번역에 [S숫자] 표지를 옮기지 않는다. 문장이 잘렸거나 명확히 대응하지 않으면 null.
 - relevance: 이 자료에서 쟁점과 관련해 무엇을 확인할 수 있는지 해요체로 한두 문장. "자료를 제시해요" 대신 자료에 적힌 사실과 출처의 진술을 구분해 구체적으로 쓴다.
 - purpose: 증거설명서에 적을 입증취지. relevance와 같은 내용을 법원 서면 문체로 한 문장, "~한 사실"처럼 명사형으로 끝낸다. 예: "당국이 가정교회 참석자를 체포하여 기소한 사실", 출처의 진술이면 "~라고 보고한 사실". 해요체·합니다체를 쓰지 않고 마침표를 찍지 않는다. 선택한 문단에 적힌 내용만 쓰고 평가·결론을 더하지 않는다.
 - limits: 인용 전에 확인할 점이나 적용 범위의 한계를 해요체로 쓴다. 일치 항목을 반복하지 않는다. 뚜렷한 한계가 없다면 "인용하기 전에 원문 맥락을 확인해 주세요."처럼 쓴다. relevance와 limits에만 해요체를 쓴다.`;

const selectInstructions = (deferAnnotations: boolean) => `너는 난민 사건 변호사를 돕는 출신국정보(COI) 근거 선별자다. 한 문서에서 번호가 붙은 문단들과 쟁점 목록(영문 명제)을 받는다.
할 일:
1) meta: 문단에 적힌 값만 옮긴다. publisher(발행기관), title(문서 제목), published(발행일, 문서에 적힌 그대로), coverage(다루는 시기, 예: "2019" 또는 "2015-2017"). 문단에 없으면 null. 추정 금지.
2) selections: 쟁점에 대한 근거가 되는 문단을 고른다.
 - para_ids: 이 입력에 번호가 있는 문단만. 연속 문단 1~6개를 한 카드로 묶는다. 같은 절의 다른 측면(사례, 수치, 불처벌, 정부 대응)은 다른 카드로 나눈다.
 - 쟁점에 정면으로 답하는 문단을 넓게 고른다. 관련 절에서 1문단만 고르고 넘어가지 않는다. 쟁점과 무관하면 고르지 않는다(빈 배열 가능).
 - 쟁점의 위험을 뒷받침하는 문단만 고른다. 위험을 줄이거나 진술과 충돌하는(사건에 불리한) 문단은 고르지 않는다. 고른 문단의 stance는 supports다.
 - 지역 한정 문단보다 전국 단위 양상 서술을 우선한다.
${deferAnnotations ? "" : SELECT_ANNOTATION_INSTRUCTIONS + "\n"} - assessment는 범주만 고른다. 애매하면 낮은 쪽을 고른다. 높게 매겨 점수를 올리지 않는다.
   issue_fit: direct(쟁점 명제에 바로 답함) / partial(일부 요소만) / background(일반 정황) / none
   신고 뒤 실제 보호 여부가 쟁점일 때는 보호 조치 제공·거부, 피해자 안전이나 재피해 결과가 선택한 문단에 명시되어야 직접 근거다.
   신고 창구·신고 접수·수사·송치·기소·제도 소개만 있으면 절차 근거다. 피해자 보호 결과를 추정하거나 소수 사례를 전국으로 일반화하지 않는다.
 - protection_outcome: 이 쟁점이 신고 뒤 실제 보호 여부를 묻지 않으면 not_applicable. 묻는 경우 선택 문단에서 확인한 피해자 보호 제공·거부 또는 안전·재피해 결과는 actual_outcome, 절차만 있으면 procedure_only, 그 밖에 결과를 알 수 없으면 unconfirmed.
   time: 문단이 다루는 시기가 쟁점의 목표 시기(사건 당시 또는 현재)를 포함하면 match, ±2년 adjacent, 그 외 mismatch, 알 수 없으면 unknown. 발행일이 아니라 다루는 시기 기준.
   region: 문단에 같은 도·주 지명이 명시되면 match, 전국 서술이면 national, 다른 지역 other, 모르면 unknown.
   group: match / broader(상위 범주, 예: 야당 일반) / other.
   activity_level: match / broader / higher_only(지도부·유명인 사례만) / unknown.
   risk_type: 쟁점의 위험 유형(구금, 폭행, 허위 고소 등)과 같으면 match, 비슷하면 related, 다르면 other.
   source_tier: gov_io(정부·국제기구) / tribunal_coi(심판소·이민청 COI 질의응답) / ngo_major / research / news_international / news_local / other.
   specificity: concrete(사건·수치·날짜·지역이 있는 서술) / general.
 - 난민 인정 여부나 사건 결론을 쓰지 않는다. 자리표시자([이름1] 등)는 쓰지 않는다.`;

const PRIORITY_SELECTION = "시간이 제한된 1차 선별이다. 쟁점별로 가장 직접적인 본문 카드 하나를 우선 반환한다. 번역·근거·검증 필드 규칙은 그대로 적용한다.";

interface RawSelection {
  issue_id: string;
  para_ids: number[];
  translation: string[];
  highlight?: { para_id: number; original_sentence: number; translation_quote: string };
  relevance: string;
  purpose?: string;
  limits: string;
  protection_outcome?: string;
  assessment: Record<string, unknown>;
}

export interface RawJudgement {
  meta: { publisher: string | null; title: string | null; published: string | null; coverage: string | null };
  selections: RawSelection[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
const strOrNull = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const positiveInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;

function parseHighlight(v: unknown): RawSelection["highlight"] {
  if (!isRecord(v)) return;
  const { para_id, original_sentence, translation_quote } = v;
  const quote = strOrNull(translation_quote);
  if (positiveInt(para_id) && positiveInt(original_sentence) && quote) {
    return { para_id, original_sentence, translation_quote: quote };
  }
}

/** 입증취지는 서면 문체일 때만 쓴다 — 해요체·합니다체로 왔으면 버리고 증거설명서가 relevance로 대신한다 */
export function courtPurpose(v: string | undefined): string | undefined {
  const text = v?.trim().replace(/[.。]+$/, "");
  if (!text || /(?:요|니다|세요)$/.test(text)) return;
  return text;
}

export function parseJudgement(v: unknown): RawJudgement | null {
  if (!isRecord(v) || !isRecord(v.meta) || !Array.isArray(v.selections)) return null;
  const m = v.meta;
  const selections: RawSelection[] = [];
  for (const s of v.selections) {
    if (!isRecord(s) || typeof s.issue_id !== "string" || !Array.isArray(s.para_ids) || !isRecord(s.assessment)) continue;
    selections.push({
      issue_id: s.issue_id,
      para_ids: s.para_ids.filter((x): x is number => Number.isInteger(x)),
      translation: Array.isArray(s.translation) && s.translation.every((x): x is string => typeof x === "string") ? s.translation : [],
      highlight: parseHighlight(s.highlight),
      relevance: typeof s.relevance === "string" ? s.relevance : "",
      purpose: typeof s.purpose === "string" && s.purpose.trim() ? s.purpose.trim() : undefined,
      limits: typeof s.limits === "string" ? s.limits : "",
      protection_outcome: typeof s.protection_outcome === "string" ? s.protection_outcome : undefined,
      assessment: s.assessment,
    });
  }
  return {
    meta: { publisher: strOrNull(m.publisher), title: strOrNull(m.title), published: strOrNull(m.published), coverage: strOrNull(m.coverage) },
    selections,
  };
}

export async function judgeDocument(
  cfg: LlmConfig,
  doc: CollectedDoc,
  shown: readonly number[],
  issues: readonly IssueQuery[],
  hints: { countryEn: string; regionEn: string | null; period: string | null; keepFullSelection?: boolean; deferAnnotations?: boolean },
): Promise<RawJudgement> {
  const byId = new Map(doc.paragraphs.map((p) => [p.paraId, p]));
  const lines = shown.map((id) => {
    const p = byId.get(id)!;
    const where = p.page ? ` p.${p.page}${p.pageEnd && p.pageEnd !== p.page ? `-${p.pageEnd}` : ""}` : "";
    const tag = p.heading ? " [소제목]" : p.footnote ? " [각주]" : "";
    const numbered = hints.deferAnnotations ? p.text : numberOriginalSentences(p.text);
    return `#${id}${where}${tag}\n${numbered}`;
  });
  const input = [
    `문서 URL: ${doc.finalUrl}`,
    `사건 조건: 국가=${hints.countryEn}, 지역=${hints.regionEn ?? "미상"}, 시기=${hints.period ?? "미상"}`,
    "쟁점:",
    ...issues.map((i) => `- issue_id=${i.issueId}: ${i.englishIssue}`),
    "",
    `문단(전체 ${doc.paragraphs.length}개 중 ${shown.length}개):`,
    ...lines,
  ].join("\n");
  const expanded = !hints.keepFullSelection && shown.length > CONTEXT_BATCH_LIMIT;
  const { value } = await structured(cfg, {
    name: "evidence_selection",
    schema: hints.deferAnnotations ? ORIGINAL_SELECTION_SCHEMA : SELECT_SCHEMA,
    instructions: selectInstructions(Boolean(hints.deferAnnotations)),
    input,
    // 확장된 후보 묶음은 문서별 제한 안에 번역까지 끝날 가능성을 높인다.
    effort: expanded ? "low" : "medium",
    maxOutputTokens: hints.deferAnnotations ? 8000 : 16000,
    timeoutMs: 120_000,
    hedgeAfterMs: expanded || hints.deferAnnotations ? 35_000 : 60_000,
    hedgeInstructions: expanded && !hints.deferAnnotations ? PRIORITY_SELECTION : undefined,
    parse: parseJudgement,
  });
  return value;
}

function numberOriginalSentences(text: string): string {
  const ranges = sentenceRanges(text, ORIGINAL_SENTENCES);
  return text.slice(0, ranges[0]?.start ?? text.length) + ranges
    .map(({ start }, index) => `[S${index + 1}] ${text.slice(start, ranges[index + 1]?.start)}`).join("");
}

// ── 게이트·카드 (결정적) ─────────────────────────────────────

const YEAR = /(?<!\d)(?:19|20)\d{2}(?!\d)/g;

function urlPath(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname);
  } catch {
    return "";
  }
}

/**
 * 메타데이터 검증: 모델이 준 값 중 문서(보여 준 문단)·URL 경로·검색 제목에서 확인되는 것만 남긴다.
 * 발행일·다루는 시기는 그 연도가 실제로 보여야 한다. 확인 안 되면 미상(null).
 */
export function verifyMeta(raw: RawJudgement["meta"], ctx: { shownText: string; url: string; searchTitle: string }): DocMeta {
  const evidence = `${ctx.shownText}\n${urlPath(ctx.url)}\n${ctx.searchTitle}`;
  const lower = evidence.toLowerCase();
  const yearsOk = (v: string | null) => {
    if (!v) return null;
    const ys = v.match(YEAR);
    if (!ys) return null;
    return ys.every((y) => evidence.includes(y)) ? v : null;
  };
  const seriesPublisher = publisherForUrl(ctx.url);
  const publisherWords = (raw.publisher ?? "").toLowerCase().match(/[a-z]{4,}/g) ?? [];
  const domain = (() => {
    try {
      return new URL(ctx.url).hostname.toLowerCase();
    } catch {
      return "";
    }
  })();
  const publisherSeen = raw.publisher && (publisherWords.length === 0
    ? ctx.shownText.includes(raw.publisher)
    : publisherWords.some((w) => lower.includes(w) || domain.includes(w)));
  const titleSeen = raw.title && lower.includes(raw.title.toLowerCase().slice(0, 40));
  return {
    publisher: seriesPublisher ?? (publisherSeen ? raw.publisher : null),
    // 모델이 고른 제목이 한 단어뿐이고 더 자세한 제목을 이미 알고 있으면 그쪽을 쓴다 (예: "Iran" → "World Report 2020: Iran")
    title: (titleSeen && !(oneWord(raw.title) && ctx.searchTitle.length > (raw.title ?? "").length) ? raw.title : null) ?? (ctx.searchTitle || null),
    published: yearsOk(raw.published),
    // 문서에서 확인 못 하면, 연례 보고서는 판 규칙으로 계산한 연도를 쓰되 출처를 밝힌다 (예: FH 2020년판 → 2019년 상황)
    coverage: yearsOk(raw.coverage) ?? seriesCoverage(ctx.url, ctx.searchTitle),
  };
}

const oneWord = (title: string | null) => Boolean(title) && !/\s/.test(title!.trim());

function seriesCoverage(url: string, title: string): string | null {
  const y = coveredYearFromUrl(url, title);
  return y === null ? null : `${y} (연례 보고서 판 규칙)`;
}

/** 확인 가능한 범주를 낮춘다(올리지는 않는다). */
export function constrainAssessment(
  a: Assessment,
  ctx: { url: string; title: string; texts: readonly string[]; period: string | null; regionEn: string | null; now: Date },
): Assessment {
  const out = { ...a };
  // 출처 등급: 도메인으로 정해지면 그 값 (게재본·기타 도메인은 모델 판정 유지, 단 정부·국제기구로 올리지 않는다)
  const tier = tierForUrl(ctx.url);
  if (tier) out.source_tier = tier;
  else if (out.source_tier === "gov_io" || out.source_tier === "tribunal_coi") {
    // 도메인으로 확인 못 한 정부 등급은 문단·제목에 정부·국제기구 이름이 보일 때만 인정
    const text = `${ctx.title} ${ctx.texts.join(" ")}`;
    if (!/department of state|home office|immigration and refugee board|unhcr|united nations|european union agency|ministry|government of|landinfo|accord|dfat/i.test(text)) out.source_tier = "research";
  }
  // 시기: 다루는 연도를 URL·제목으로 알 수 있으면 목표 연도(사건 시기 + 최근)와 거리로 상한을 둔다
  const covered = coveredYearFromUrl(ctx.url, ctx.title);
  if (covered !== null) {
    const thisYear = ctx.now.getUTCFullYear();
    const period = periodYears(ctx.period);
    // 목표 연도 = 사건 시기(처음~끝) + 현재(귀국 시 위험 쟁점). 사건 기간 안이면 거리 0
    const inPeriod = period.length > 0 && covered >= period[0] && covered <= period[period.length - 1];
    const targets = [...period, thisYear - 1, thisYear];
    const dist = inPeriod ? 0 : Math.min(...targets.map((y) => Math.abs(y - covered)));
    if (dist > 2 && out.time !== "unknown") out.time = "mismatch";
    else if (dist > 0 && out.time === "match") out.time = "adjacent";
  }
  // 사건 지역을 모르면(미상) 문단 지역이 "다르다"고 할 수 없다 → unknown
  if (!ctx.regionEn && out.region === "other") out.region = "unknown";
  // 지역: 문단에 그 지명이 실제로 있어야 match
  if (out.region === "match") {
    const name = ctx.regionEn?.trim();
    const words = name ? name.toLowerCase().replace(/\b(province|state|region|division|district|governorate|oblast)\b/g, "").trim() : "";
    const joined = ctx.texts.join(" ").toLowerCase();
    if (!words || !joined.includes(words)) out.region = "unknown";
  }
  return out;
}

export interface CardBuildResult {
  cards: EvidenceCard[];
  rejected: string[];
}

const FOOTNOTE_MARKER = /^\[(?:각주|주|footnote|note|fn\.?)\s*(\d+)\]$/i;

/**
 * 숫자로 끝나는 대괄호 표시는 원문에 그대로 있는 것만 허용한다("[6]", "[footnote 135]", "[13 Jan. 2021]").
 * 원문의 각주 번호를 우리말로 옮긴 "[각주 135]"도 같은 번호의 각주가 원문에 있으면 허용한다.
 * 원문에 없는 표시(지어낸 각주, 비식별 자리표시자 "[이름1]")는 계속 차단한다.
 */
function hasUnverifiedMarker(text: string, original: string): boolean {
  const footnotes = new Set([...original.matchAll(/\[[^\]]*\]/g)].flatMap(([marker]) => FOOTNOTE_MARKER.exec(marker)?.[1] ?? []));
  return [...text.matchAll(/\[[^\]]*\d\]/g)].some(([marker]) => {
    if (original.includes(marker)) return false;
    const number = FOOTNOTE_MARKER.exec(marker)?.[1];
    return !number || !footnotes.has(number);
  });
}

type AnnotationDraft = Pick<RawSelection, "translation" | "relevance" | "limits" | "purpose">;

function annotationLimits(limits: string, publicCopy?: boolean): string {
  return [limits, publicCopy ? "원문이 게재된 PDF 또는 공식 대체본을 확인했어요." : ""].filter(Boolean).join(" ");
}

function validateAnnotations(draft: AnnotationDraft, originals: readonly string[]) {
  const original = originals.join("\n");
  const note = (text?: string) => text && !hasUnverifiedMarker(text, original) ? text.trim() : "";
  const translation = draft.translation.length === originals.length &&
    draft.translation.every((text, i) => text.trim() && !hasUnverifiedMarker(text, originals[i]))
    ? draft.translation.map(text => text.trim()) : [];
  const relevance = note(draft.relevance);
  const limits = note(draft.limits);
  const purposeText = note(draft.purpose);
  const purpose = courtPurpose(purposeText);
  const notes = !relevance || !limits || Boolean(draft.purpose && !purposeText);
  const annotationReview = translation.length && !notes ? undefined : { translation: !translation.length, notes };
  return { translation, relevance, limits, purpose, annotationReview };
}

const REPAIR_SCHEMA = {
  type: "object", additionalProperties: false, required: ["cards"],
  properties: { cards: { type: "array", items: {
    type: "object", additionalProperties: false, required: ["id", "translation", "relevance", "limits", "purpose", "highlight"],
    properties: {
      id: { type: "string" }, translation: { type: "array", items: { type: "string" } },
      relevance: { type: "string" }, limits: { type: "string" }, purpose: { type: "string" },
      highlight: selectionItem.properties.highlight,
    },
  } } },
} as const;

/** 원문·쪽·관련성 판정은 그대로 두고, 검증에 실패한 번역과 설명만 한 번 더 작성한다. */
export async function repairAnnotations(
  cfg: LlmConfig,
  cards: readonly EvidenceCard[],
  issues: readonly IssueQuery[],
  publicCopy?: boolean,
): Promise<EvidenceCard[]> {
  const pending = cards.filter(card => card.annotationReview);
  if (!pending.length) return [];
  const { value } = await structured(cfg, {
    name: "evidence_annotation_repair",
    schema: REPAIR_SCHEMA,
    instructions: "제공된 원문 발췌와 쟁점만 사용하세요. id를 그대로 사용하고 문단마다 한국어 번역을 한 개 작성하세요. 요약·생략 없이 평어체로 번역하고 고유명사는 첫 등장 시 로마자를 병기하세요. relevance와 limits는 해요체로, purpose는 서면의 입증취지를 명사형으로 쓰세요. pending에서 true인 항목만 작성하고 나머지는 빈 값으로 두세요. 번역에서 [S숫자]는 빼고 각주·식별자·자리표시자를 새로 넣지 마세요. 번역을 작성했으면 쟁점에 가장 가까운 문장의 para_id, 원문의 [S숫자] 숫자, 그 문장을 옮긴 번역 부분을 글자 그대로 복사한 글(translation_quote)을 highlight에 지정하세요. 대응이 분명하지 않으면 null로 두세요.",
    input: JSON.stringify(pending.map(card => ({
      id: card.id, pending: card.annotationReview, issue: issues.find(issue => issue.issueId === card.issueId)?.englishIssue,
      original: card.original.map(para => ({
        para_id: para.paraId, text: card.annotationReview?.translation ? numberOriginalSentences(para.text) : para.text,
      })),
    }))),
    effort: "low",
    timeoutMs: 30_000,
    maxOutputTokens: 8000,
    parse: value => {
      if (!isRecord(value) || !Array.isArray(value.cards)) return null;
      return value.cards.flatMap(row => {
        if (!isRecord(row) || typeof row.id !== "string" || !Array.isArray(row.translation) ||
          !row.translation.every((text): text is string => typeof text === "string")) return [];
        return [{ id: row.id, translation: row.translation, relevance: strOrNull(row.relevance) ?? "",
          limits: strOrNull(row.limits) ?? "", purpose: strOrNull(row.purpose) ?? undefined, highlight: parseHighlight(row.highlight) }];
      });
    },
  });
  const byId = new Map(value.map(row => [row.id, row]));
  return pending.flatMap(card => {
    const draft = byId.get(card.id);
    if (!draft) return [];
    const checked = validateAnnotations(draft, card.original.map(para => para.text));
    const translation = card.annotationReview?.translation && !checked.annotationReview?.translation;
    const notes = card.annotationReview?.notes && !checked.annotationReview?.notes;
    if (!translation && !notes) return [];
    const review = { translation: Boolean(card.annotationReview?.translation && !translation),
      notes: Boolean(card.annotationReview?.notes && !notes) };
    const highlight = translation ? resolveHighlight(draft.highlight, card.original, checked.translation) : undefined;
    return [{ ...card,
      ...(translation && { translation: checked.translation }),
      ...(highlight && { highlight }),
      ...(notes && { relevance: checked.relevance, limits: annotationLimits(checked.limits, publicCopy), purpose: checked.purpose }),
      annotationReview: review.translation || review.notes ? review : undefined,
    }];
  });
}

export function buildCards(
  doc: CollectedDoc,
  shown: readonly number[],
  judgement: RawJudgement,
  issueIds: readonly string[],
  ctx: { period: string | null; regionEn: string | null; searchTitle: string; now: Date; protectionOutcomeIssues?: ReadonlySet<string> },
): CardBuildResult {
  const shownSetIds = new Set(shown);
  const byId = new Map(doc.paragraphs.map((p) => [p.paraId, p]));
  const cards: EvidenceCard[] = [];
  const rejected: string[] = [];
  const used = new Map<string, Set<number>>(); // 쟁점별로 이미 카드에 쓴 문단 (중복 제거)

  judgement.selections.forEach((s, n) => {
    const label = `선택 ${n + 1}`;
    if (!issueIds.includes(s.issue_id)) return void rejected.push(`${label}: 알 수 없는 쟁점 ${s.issue_id}`);
    const ids = [...new Set(s.para_ids)];
    if (ids.length === 0) return void rejected.push(`${label}: 문단 없음`);
    if (ids.length > MAX_PARAS_PER_CARD) return void rejected.push(`${label}: 문단이 너무 많음(${ids.length})`);
    if (ids.length !== s.para_ids.length) return void rejected.push(`${label}: 중복 문단 번호`);
    const unread = ids.filter((id) => !shownSetIds.has(id));
    if (unread.length) return void rejected.push(`${label}: 열람하지 않은 문단 #${unread.join(", #")}`);
    if (ids.some((id) => !byId.has(id))) return void rejected.push(`${label}: 문서에 없는 문단`);
    const bad = invalidAssessmentKeys(s.assessment);
    if (bad.length) return void rejected.push(`${label}: 범주 값 오류(${bad.join(", ")})`);
    const inputOrder = ids.map(id => byId.get(id)!);
    const annotations = validateAnnotations(s, inputOrder.map(p => p.text));
    // 원문 순서대로 정렬 (번역도 같은 순서로)
    const order = ids.map((id, i) => ({ id, t: annotations.translation[i] })).sort((a, b) => a.id - b.id);
    const paras = order.map((o) => byId.get(o.id)!);
    const translations = annotations.translation.length ? order.map(o => o.t) : [];
    if (paras.every((p) => p.heading)) return void rejected.push(`${label}: 소제목만 선택`);
    const a = s.assessment as unknown as Assessment;
    if (a.issue_fit === "none") return void rejected.push(`${label}: 쟁점과 무관(none)`);
    // 사건에 불리한 근거는 조사 결과에 넣지 않는다 — 지시를 어기고 고른 경우도 여기서 걸러 낸다
    if (a.stance === "limits") return void rejected.push(`${label}: 불리한 근거 제외`);

    // 중복 제거: 같은 쟁점에서 이미 쓴 문단과 겹치면 겹치지 않는 경우만 남긴다
    const seen = used.get(s.issue_id) ?? new Set<number>();
    if (order.some((o) => seen.has(o.id))) return void rejected.push(`${label}: 같은 쟁점의 다른 카드와 문단 중복`);
    order.forEach((o) => seen.add(o.id));
    used.set(s.issue_id, seen);

    const texts = paras.map((p) => p.text);
    const assessment = constrainAssessment(a, {
      url: doc.finalUrl,
      title: doc.meta.title ?? ctx.searchTitle,
      texts,
      period: ctx.period,
      regionEn: ctx.regionEn,
      now: ctx.now,
    });
    if (assessment.issue_fit === "direct" && ctx.protectionOutcomeIssues?.has(s.issue_id) && s.protection_outcome !== "actual_outcome") {
      assessment.issue_fit = "partial";
    }
    const { pct, parts } = validity(assessment, shown.length, doc.paragraphs.length);
    const readPct = Math.round((shown.length * 100) / Math.max(1, doc.paragraphs.length));
    const highlight = resolveHighlight(s.highlight, paras, translations);
    cards.push({
      id: `${doc.docId}:${s.issue_id}:${order.map((o) => o.id).join("-")}`,
      issueId: s.issue_id,
      docId: doc.docId,
      url: doc.url,
      finalUrl: doc.finalUrl,
      kind: doc.kind,
      sha256: doc.sha256,
      collectionMethod: doc.collectionMethod,
      accessedAt: doc.accessedAt,
      meta: doc.meta,
      paraIds: order.map((o) => o.id),
      original: paras.map((p) => ({ paraId: p.paraId, page: p.page, pageEnd: p.pageEnd, text: p.text, fragment: p.fragment })),
      translation: translations,
      ...(highlight && { highlight }),
      relevance: annotations.relevance,
      ...(annotations.purpose && { purpose: annotations.purpose }),
      limits: annotationLimits(annotations.limits, doc.publicCopy),
      ...(annotations.annotationReview && { annotationReview: annotations.annotationReview }),
      assessment,
      pct,
      parts,
      readLevel: readPct >= 100 ? "원문 전체" : `원문 일부 ${readPct}%`,
      links: sourceLinks({ finalUrl: doc.finalUrl, kind: doc.kind, page: paras[0].page, texts }),
    });
  });
  return { cards, rejected };
}

function resolveHighlight(
  choice: RawSelection["highlight"],
  paragraphs: readonly (Pick<Paragraph, "paraId" | "text" | "fragment"> & Partial<Pick<Paragraph, "heading" | "footnote">>)[],
  translations: readonly string[],
): EvidenceCard["highlight"] {
  if (!choice || !translations.length) return;
  const index = paragraphs.findIndex(p => p.paraId === choice.para_id);
  const paragraph = paragraphs[index];
  if (!paragraph || paragraph.heading || paragraph.footnote) return;
  const original = sentenceRanges(paragraph.text, ORIGINAL_SENTENCES)[choice.original_sentence - 1];
  const translation = findQuote(translations[index] ?? "", choice.translation_quote);
  if (!original || !translation || (paragraph.fragment && original.end === paragraph.text.length)) return;
  return { paraId: paragraph.paraId, original, translation };
}

/** 번역 하이라이트로 받은 글이 이보다 짧으면 엉뚱한 곳과 겹칠 수 있어 칠하지 않는다 */
const MIN_QUOTE_CHARS = 4;
const FOOTNOTE = /^\[\d{1,4}\]/;

/** 비교용으로 각주 표시([12])를 빼고 공백을 하나로 줄인 글과, 그 글의 각 글자가 원래 글의 몇 번째 글자였는지 */
function comparable(text: string): { text: string; at: number[] } {
  let out = "";
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const footnote = FOOTNOTE.exec(text.slice(i, i + 6));
    if (footnote) {
      i += footnote[0].length - 1;
      continue;
    }
    if (/\s/.test(text[i])) {
      if (out.endsWith(" ") || out === "") continue;
      out += " ";
    } else out += text[i];
    at.push(i);
  }
  return { text: out.trimEnd(), at };
}

/**
 * 번역 하이라이트는 AI가 번역에서 그대로 옮겨 준 글을 번역문에서 찾아 정한다.
 * 문장 순서로 받으면 원문·번역을 나누는 방식이 달라(각주·절 번호가 섞인 문단) 다른 문장이 칠해졌다.
 * 각주 표시와 공백 차이는 봐주고, 못 찾거나 두 군데 이상이면 칠하지 않는다.
 */
function findQuote(translation: string, quote: string): TextRange | undefined {
  const haystack = comparable(translation);
  const needle = comparable(quote).text.trim();
  if (needle.length < MIN_QUOTE_CHARS) return;
  const first = haystack.text.indexOf(needle);
  if (first < 0 || haystack.text.indexOf(needle, first + 1) >= 0) return;
  return { start: haystack.at[first], end: haystack.at[first + needle.length - 1] + 1 };
}

/** 이보다 짧은 문단은 우연히 겹칠 수 있어 포함 관계로 지우지 않는다 */
const MIN_CONTAINED_CHARS = 120;

/**
 * 3.I4 쟁점 안에서 같은 원문을 다른 URL로 받은 카드(게재본 등)를 하나로: 원 발행처 쪽을 남긴다.
 * 같은 보고서의 PDF판·웹판처럼 문단 묶음만 다른 경우, 더 긴 카드에 통째로 들어 있는 카드도 뺀다.
 */
export function dedupeAcrossDocs(cards: readonly EvidenceCard[]): EvidenceCard[] {
  const best = new Map<string, EvidenceCard>();
  const isCopy = (card: EvidenceCard) => AGGREGATORS.some(domain => domainMatches(domainOf(card.finalUrl), domain));
  for (const card of cards) {
    const key = evidenceIdentity(card);
    const previous = best.get(key);
    if (!previous || (isCopy(previous) && !isCopy(card)) || (isCopy(previous) === isCopy(card) && card.pct > previous.pct)) {
      best.set(key, card);
    }
  }
  const plain = (card: EvidenceCard) => ` ${card.original.map(p => p.text).join(" ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const kept = [...best.values()].map(card => ({ card, text: plain(card) }));
  return kept.filter(a => a.text.length < MIN_CONTAINED_CHARS || !kept.some(b =>
    b !== a && b.card.issueId === a.card.issueId && b.text.length > a.text.length && b.text.includes(a.text),
  )).map(item => item.card);
}
