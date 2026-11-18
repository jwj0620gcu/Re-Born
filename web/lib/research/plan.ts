/**
 * ③ 검색 질문 구성.
 * - 어떤 시리즈의 몇 년판을 찾을지는 sources.ts 규칙(결정적)으로 정한다 (2.I1·2.I2).
 * - 모델은 쟁점을 영어 명제로 옮기고, 주제어와 추가 질의(COI 질의응답·주제 보고서·언론·불리한 자료·법리)를 만든다.
 * - 외부로 나가는 검색어는 비식별 검사를 통과한 것만 쓴다: 자리표시자([이름1] 등)·개인정보 후보·한글이 남으면 버린다.
 */
import { hasUnmaskedPii } from "@/lib/deid";
import { structured, type LlmConfig } from "./openai";
import { classifyCaseTypes, editionTargets, type CaseType, type EditionTarget } from "./sources";
import type { ResearchInput } from "./types";

export type QueryKind = "coi_qa" | "thematic" | "news" | "adverse" | "legal";

export interface IssuePlan {
  issueId: string;
  issueText: string;
  /** 영어로 옮긴 쟁점 명제 — 의미검색 질의로 쓴다 */
  englishIssue: string;
  topic: string;
  caseTypes: CaseType[];
  queries: { text: string; kind: QueryKind | "edition"; seriesId: string | null }[];
}

export interface ResearchPlan {
  countryEn: string;
  regionEn: string | null;
  editions: EditionTarget[];
  issues: IssuePlan[];
}

const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["country_en", "region_en", "issues"],
  properties: {
    country_en: { type: "string" },
    region_en: { type: ["string", "null"] },
    issues: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "english_issue", "topic", "queries"],
        properties: {
          id: { type: "string" },
          english_issue: { type: "string" },
          topic: { type: "string" },
          queries: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["text", "kind"],
              properties: {
                text: { type: "string" },
                kind: { type: "string", enum: ["coi_qa", "thematic", "news", "adverse", "legal"] },
              },
            },
          },
        },
      },
    },
  },
} as const;

const PLAN_INSTRUCTIONS = `You are a country-of-origin information (COI) research planner for refugee lawyers.
Input: de-identified issues (Korean) plus country, region (province level), and period (years).
Return:
- country_en: the English country name. region_en: English province/state name or null if not given.
- For each issue (keep its id):
  - english_issue: one precise English proposition the evidence must answer (who, what harm, by whom, where, when). Do not add facts that are not in the issue.
  - topic: 2-5 English keywords for report titles (e.g. "opposition party supporters", "Christian converts", "domestic violence state protection").
  - queries: 6-9 English web search queries mixing these kinds:
    coi_qa: COI query-response style (Canada IRB "Responses to Information Requests", UK CPIN topic notes, Landinfo, ACCORD, EUAA).
    thematic: NGO / UN thematic reports on this exact harm and group.
    news: international or national English-language news showing the pattern nationwide, at the period and in later years (include year numbers).
    adverse: material that may limit the risk (improvement, internal relocation, state protection available).
    legal: UNHCR Guidelines on International Protection or foreign tribunal country guidance on this persecution type (only when relevant).
Rules:
- Use only country, province-level region, years, party/group/institution names and harm types. Never include personal names, exact dates, case numbers, towns/villages, employers, family details, or combinations that identify an applicant.
- Bracketed values like [이름1] or [주소2] are masked personal data: never use them.
- Do not invent facts. English only in queries.`;

interface RawPlan {
  country_en: string;
  region_en: string | null;
  issues: { id: string; english_issue: string; topic: string; queries: { text: string; kind: QueryKind }[] }[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function parsePlan(v: unknown): RawPlan | null {
  if (!isRecord(v) || typeof v.country_en !== "string" || !Array.isArray(v.issues)) return null;
  const region = typeof v.region_en === "string" && v.region_en.trim() ? v.region_en.trim() : null;
  const issues: RawPlan["issues"] = [];
  for (const it of v.issues) {
    if (!isRecord(it) || typeof it.id !== "string" || typeof it.english_issue !== "string" || typeof it.topic !== "string" || !Array.isArray(it.queries)) {
      return null;
    }
    const queries = it.queries
      .filter((q): q is { text: string; kind: QueryKind } => isRecord(q) && typeof q.text === "string" && typeof q.kind === "string")
      .map((q) => ({ text: q.text, kind: q.kind }));
    issues.push({ id: it.id, english_issue: it.english_issue, topic: it.topic, queries });
  }
  return { country_en: v.country_en.trim(), region_en: region, issues };
}

/** 외부 검색어로 내보내도 되는가: 자리표시자·개인정보 후보·한글(번역 안 된 사건 문장)이 없어야 한다 */
export function safeQuery(q: string): boolean {
  const s = q.trim();
  if (s.length < 4 || s.length > 300) return false;
  if (/\[[^\]]*\]/.test(s)) return false; // 자리표시자
  if (/[가-힣]/.test(s)) return false; // 한글이 남아 있으면 사건 문장 그대로일 수 있음
  if (hasUnmaskedPii(s)) return false;
  // 정확한 날짜(월·일까지)는 외부로 내보내지 않는다
  if (/\b(19|20)\d{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b/.test(s)) return false;
  if (/\b(0?[1-9]|[12]\d|3[01])\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(19|20)\d{2}\b/i.test(s)) return false;
  if (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(0?[1-9]|[12]\d|3[01]),?\s+(19|20)\d{2}\b/i.test(s)) return false;
  return true;
}

/** 영문 명제는 임베딩·판정으로 외부에 나간다: 자리표시자·한글·개인정보 후보가 남으면 쓰지 않는다 */
export function safeEnglishIssue(s: string): boolean {
  const t = s.trim();
  return !!t && !/\[[^\]]*\]/.test(t) && !/[가-힣]/.test(t) && !hasUnmaskedPii(t);
}

export async function buildPlan(cfg: LlmConfig, input: ResearchInput, now = new Date()): Promise<ResearchPlan> {
  const { value: raw } = await structured(cfg, {
    name: "research_plan",
    schema: PLAN_SCHEMA as unknown as Record<string, unknown>,
    instructions: PLAN_INSTRUCTIONS,
    input: JSON.stringify({ country: input.country, region: input.region, period: input.period, issues: input.issues }),
    effort: "low",
    timeoutMs: 60_000,
    hedgeAfterMs: 20_000,
    parse: parsePlan,
  });
  const countryEn = safeQuery(raw.country_en) ? raw.country_en : "";
  if (!countryEn) throw new Error("plan_no_country");
  const regionEn = raw.region_en && safeQuery(raw.region_en) ? raw.region_en : null;

  const issues: IssuePlan[] = input.issues.map((issue) => {
    const r = raw.issues.find((x) => x.id === issue.id);
    const caseTypes = classifyCaseTypes([issue.text, r?.english_issue ?? "", r?.topic ?? ""]);
    const topic = r && safeQuery(r.topic) ? r.topic : "human rights situation";
    const englishIssue = r && safeEnglishIssue(r.english_issue) ? r.english_issue.trim() : `${countryEn} ${topic}`;
    const queries = (r?.queries ?? [])
      .filter((q) => safeQuery(q.text))
      .slice(0, 9)
      .map((q) => ({ text: q.text.trim(), kind: q.kind, seriesId: null }));
    return { issueId: issue.id, issueText: issue.text, englishIssue, topic, caseTypes, queries };
  });

  // 판본 매트릭스: 사건 유형 합집합으로 시리즈를 고르고, 주제형 시리즈는 쟁점별 주제어로 따로 만든다
  const allTypes = [...new Set(issues.flatMap((i) => i.caseTypes))];
  const annual = editionTargets({ caseTypes: allTypes, country: countryEn, period: input.period, topic: "", now }).filter((t) => t.edition !== null);
  for (const ip of issues) {
    const topical = editionTargets({ caseTypes: ip.caseTypes, country: countryEn, period: input.period, topic: ip.topic, now }).filter((t) => t.edition === null);
    for (const t of topical) if (safeQuery(t.query)) ip.queries.unshift({ text: t.query, kind: "edition", seriesId: t.seriesId });
  }
  return { countryEn, regionEn, editions: annual.filter((t) => safeQuery(t.query)), issues };
}
