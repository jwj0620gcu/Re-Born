/**
 * ④ 문서 발견: 웹 검색으로 후보 문서 URL을 모으고, 수집할 문서를 고른다.
 * 모델이 돌려준 URL 중 실제 검색 출처에 없던 URL은 "추정 URL"로 표시해 뒤로 미룬다(지어낸 링크 방지).
 * 실제로 있는지는 수집 단계에서 HTTP로 확인한다.
 */
import { canonUrl } from "./fetchDoc";
import { structured, type LlmConfig } from "./openai";
import type { ResearchPlan } from "./plan";
import {
  AGGREGATORS,
  type CaseType,
  coveredYearFromUrl,
  domainMatches,
  domainOf,
  isBlocked,
  periodYears,
  seriesForUrl,
  tierForUrl,
} from "./sources";

export interface Candidate {
  url: string;
  title: string;
  /** 이 후보를 찾은 질의 */
  query: string;
  issueIds: string[];
  seriesId: string | null;
  /** 판본 매트릭스 질의로 찾았으면 그 판이 다루는 연도 */
  targetCovers: number | null;
  /** 실제 웹 검색 출처에 있던 URL인가 */
  verified: boolean;
  priority: number;
}

interface Query {
  text: string;
  issueIds: string[];
  seriesId: string | null;
  covers: number | null;
}

const FOUND_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["docs"],
  properties: {
    docs: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["url", "title", "query_no"],
        properties: { url: { type: "string" }, title: { type: "string" }, query_no: { type: "integer" } },
      },
    },
  },
} as const;

const DISCOVER_INSTRUCTIONS = `You find source documents for refugee country-of-origin research.
For each numbered query, search the web and list up to 3 documents that best match it.
Rules:
- Return the direct URL of the document itself (the report page or PDF), not a search page, index or listing page.
- For an annual report query that names a year, return only that year's edition, for the named country. Never substitute a different year.
- For USCIRF, use the named country's annual report chapter instead of the full annual report when a chapter is available. For EUAA/EASO, prefer the official report PDF over its publication listing.
- Prefer the original publisher's URL. Use ecoi.net or refworld.org copies only when the original is not available.
- Only return URLs you actually saw in search results. If nothing fits, return nothing for that query.
- title: the document title as shown by the publisher. query_no: the query number.`;

function parseFound(v: unknown): { url: string; title: string; query_no: number }[] | null {
  if (typeof v !== "object" || v === null || !Array.isArray((v as { docs?: unknown }).docs)) return null;
  return (v as { docs: unknown[] }).docs.flatMap((d) => {
    if (typeof d !== "object" || d === null) return [];
    const r = d as Record<string, unknown>;
    return typeof r.url === "string" && typeof r.title === "string" && typeof r.query_no === "number"
      ? [{ url: r.url.trim(), title: r.title.trim(), query_no: r.query_no }]
      : [];
  });
}

async function searchBatch(cfg: LlmConfig, batch: Query[]): Promise<Candidate[]> {
  const input = "Queries:\n" + batch.map((q, i) => `${i + 1}. ${q.text}`).join("\n");
  const { value, sources } = await structured(cfg, {
    name: "found_documents",
    schema: FOUND_SCHEMA as unknown as Record<string, unknown>,
    instructions: DISCOVER_INSTRUCTIONS,
    input,
    webSearch: true,
    effort: "low",
    timeoutMs: 90_000,
    hedgeAfterMs: 45_000,
    parse: parseFound,
  });
  const seen = new Set(sources.map((s) => canonUrl(s.url)));
  const out: Candidate[] = [];
  for (const d of value) {
    const q = batch[d.query_no - 1];
    if (!q) continue;
    out.push({
      url: d.url,
      title: d.title,
      query: q.text,
      issueIds: q.issueIds,
      seriesId: seriesForUrl(d.url)?.id ?? null,
      targetCovers: q.covers,
      verified: seen.has(canonUrl(d.url)),
      priority: 0,
    });
  }
  return out;
}

async function pool<T, R>(items: readonly T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** 계획의 모든 질의 (판본 질의는 모든 쟁점에 공유) */
export function planQueries(plan: ResearchPlan): Query[] {
  const allIds = plan.issues.map((i) => i.issueId);
  const byText = new Map<string, Query>();
  const add = (q: Query) => {
    const key = q.text.toLowerCase();
    const prev = byText.get(key);
    if (prev) prev.issueIds = [...new Set([...prev.issueIds, ...q.issueIds])];
    else byText.set(key, { ...q });
  };
  for (const e of plan.editions) add({ text: e.query, issueIds: allIds, seriesId: e.seriesId, covers: e.covers });
  for (const ip of plan.issues) for (const q of ip.queries) add({ text: q.text, issueIds: [ip.issueId], seriesId: q.seriesId, covers: null });
  return [...byText.values()];
}

export async function discover(
  cfg: LlmConfig,
  plan: ResearchPlan,
  onBatch?: (found: Candidate[], done: number, total: number) => void,
): Promise<{ candidates: Candidate[]; failedBatches: number }> {
  const queries = planQueries(plan);
  const BATCH = 4;
  const batches: Query[][] = [];
  for (let i = 0; i < queries.length; i += BATCH) batches.push(queries.slice(i, i + BATCH));
  let done = 0;
  let failedBatches = 0;
  // 묶음을 거의 한꺼번에 돌린다: 웹 검색 한 번이 10~60초로 들쭉날쭉해 순차로 돌리면 시간 상한에 걸린다
  const results = await pool(batches, 10, async (b) => {
    try {
      const found = await searchBatch(cfg, b);
      done += 1;
      onBatch?.(found, done, batches.length);
      return found;
    } catch {
      failedBatches += 1;
      done += 1;
      onBatch?.([], done, batches.length);
      return [];
    }
  });
  return { candidates: mergeCandidates(results.flat()), failedBatches };
}

/** 같은 문서(canon URL)는 하나로 합치고 쟁점 목록을 모은다. 근거로 쓰지 않는 도메인은 뺀다. */
export function mergeCandidates(list: readonly Candidate[]): Candidate[] {
  const map = new Map<string, Candidate>();
  for (const c of list) {
    if (isBlocked(c.url)) continue;
    let u: URL;
    try {
      u = new URL(c.url);
    } catch {
      continue;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") continue;
    const key = canonUrl(c.url);
    const prev = map.get(key);
    if (prev) {
      prev.issueIds = [...new Set([...prev.issueIds, ...c.issueIds])];
      prev.verified = prev.verified || c.verified;
      prev.targetCovers = prev.targetCovers ?? c.targetCovers;
      if (!prev.title && c.title) prev.title = c.title;
    } else {
      map.set(key, { ...c, issueIds: [...c.issueIds] });
    }
  }
  return [...map.values()];
}

export interface PriorityContext {
  periodText: string | null;
  /** 이번 사건의 유형 — 유형 전용 시리즈(예: 종교 → 종교자유보고서)에 가점 */
  caseTypes?: readonly CaseType[];
  /** 쟁점별 핵심어 — 후보 제목과 겹치면 가점 */
  issueKeywords?: ReadonlyMap<string, readonly string[]>;
  now?: Date;
}

/**
 * 수집 순서 점수 (높을수록 먼저).
 * - 핵심 시리즈 +25, 그중 사건 유형 전용 시리즈 +15, 주제별 COI 질의응답·지침(IRB·CPIN·UNHCR·EUAA 등) +10
 * - 연례 보고서: 요청한 연도판 +30, ±1년 +15, 그 밖의 연도 -30 (판본 불일치(B) 방지)
 * - 출처 등급: 정부·국제기구·심판소 +15, 주요 NGO +12, 국제 언론 +8, 게재본 +5
 * - 제목이 쟁점 핵심어와 겹칠수록 +4씩(최대 +20) — 쟁점에 정확히 맞는 주제 보고서·판례를 놓치지 않게
 * - 검색 출처에서 확인되지 않은 URL -20, 여러 쟁점에 걸친 문서 +5씩(최대 +10)
 */
export function prioritize(c: Candidate, ctx: PriorityContext): number {
  let p = 0;
  const now = ctx.now ?? new Date();
  const series = seriesForUrl(c.url);
  const covered = coveredYearFromUrl(c.url, c.title);
  const wanted = new Set([...periodYears(ctx.periodText), now.getUTCFullYear() - 1]);
  if (series) {
    p += 25;
    if (series.caseTypes !== "all" && ctx.caseTypes && series.caseTypes.some((t) => ctx.caseTypes!.includes(t))) p += 15;
    if (series.rule === "topical") p += 10;
    else if (covered !== null) {
      if (c.targetCovers !== null && covered === c.targetCovers) p += 30;
      else if ([...wanted].some((y) => y === covered)) p += 30;
      else if ([...wanted].some((y) => Math.abs(y - covered) <= 1)) p += 15;
      else p -= 30;
    }
  }
  const tier = tierForUrl(c.url);
  if (tier === "gov_io" || tier === "tribunal_coi") p += 15;
  else if (tier === "ngo_major") p += 12;
  else if (tier === "news_international") p += 8;
  if (AGGREGATORS.some((d) => domainMatches(domainOf(c.url), d))) p += 5;
  if (ctx.issueKeywords) {
    const title = `${c.title} ${decodeURIComponent(c.url.split("?")[0])}`.toLowerCase();
    let best = 0;
    for (const id of c.issueIds) {
      const kws = ctx.issueKeywords.get(id) ?? [];
      best = Math.max(best, kws.filter((k) => title.includes(k)).length);
    }
    p += Math.min(20, best * 4);
  }
  if (!c.verified) p -= 20;
  p += Math.min(10, (c.issueIds.length - 1) * 5);
  return p;
}

function countryTokens(value: string): string {
  return value.toLowerCase().replace(/[^a-z]+/g, " ").trim();
}

/**
 * 수집할 후보 고르기: 우선순위대로, 같은 시리즈의 같은 연도판은 하나만(국가별 페이지 우선),
 * 쟁점마다 최소 몇 건은 들어가게 한다.
 */
export function chooseForCollection(
  candidates: readonly Candidate[],
  opts: PriorityContext & { max: number; perIssueMin: number; countryEn: string },
): Candidate[] {
  const country = countryTokens(opts.countryEn);
  const countryWords = ` ${country} `;
  const hasCountry = (value: string) => country !== "" && ` ${countryTokens(value)} `.includes(countryWords);
  const reportKey = (title: string) => ` ${countryTokens(title)} `.split(countryWords)[1]?.trim();
  const years = new Set(periodYears(opts.periodText));
  const documents = candidates.map((candidate) => {
    const path = URL.canParse(candidate.url) ? new URL(candidate.url).pathname.replace(/%20/gi, " ") : "";
    const pdf = /\.pdf$/i.test(path);
    const series = seriesForUrl(candidate.url)?.id;
    const covered = coveredYearFromUrl(candidate.url, candidate.title);
    const uscChapter = series === "uscirf" && pdf && (hasCountry(candidate.title) || hasCountry(path));
    const euaa = domainOf(candidate.url).replace(/^www\./, "") === "euaa.europa.eu";
    return { candidate, series, path, pdf, covered, uscChapter, euaa };
  });
  // USCIRF는 조사당 한 문서만 요청한다. 확인된 국가별 장이 있으면 전권에 그 기회를 쓰지 않는다.
  const hasUscirfChapter = documents.some((d) => d.uscChapter && d.candidate.verified);
  // 공식 보고서 PDF가 보이면 같은 보고서의 소개 페이지에 수집 기회를 쓰지 않는다.
  const euaaReports = new Set(documents
    .filter((d) => d.euaa && d.pdf && d.candidate.verified)
    .map((d) => reportKey(d.candidate.title))
    .filter(Boolean));
  const scored = documents.flatMap(({ candidate, series, path, pdf, covered, uscChapter, euaa }) => {
    const fullAnnualReport = series === "uscirf" && !uscChapter && /annual[-_ ]*report|20\d{2}[_-]ar/i.test(`${candidate.title} ${path}`);
    if (hasUscirfChapter && fullAnnualReport) return [];
    if (euaa && !pdf && euaaReports.has(reportKey(candidate.title)) && /^\/(?:publications|news-events)\//.test(path)) return [];
    const historicalChapter = uscChapter && covered !== null && years.has(covered);
    return [{ ...candidate, priority: prioritize(candidate, opts) + (historicalChapter ? 15 : 0) }];
  });
  scored.sort((a, b) => b.priority - a.priority);
  const editionKey = (c: Candidate) => {
    const covered = coveredYearFromUrl(c.url, c.title);
    return c.seriesId && covered !== null ? `${c.seriesId}:${covered}` : null;
  };
  // 같은 판이 여러 URL이면 국가 이름이 경로에 있는 쪽(국가별 장)을 남긴다
  const bestByEdition = new Map<string, Candidate>();
  for (const c of scored) {
    const k = editionKey(c);
    if (!k) continue;
    const prev = bestByEdition.get(k);
    const countryEdition = (x: Candidate) => hasCountry(x.url) || hasCountry(x.title);
    if (!prev || (!countryEdition(prev) && countryEdition(c))) bestByEdition.set(k, c);
  }
  const pool = scored.filter((c) => {
    const k = editionKey(c);
    return !k || bestByEdition.get(k) === c;
  });
  const chosen: Candidate[] = [];
  const issueIds = [...new Set(pool.flatMap((c) => c.issueIds))];
  for (const id of issueIds) {
    for (const c of pool.filter((x) => x.issueIds.includes(id)).slice(0, opts.perIssueMin)) {
      if (!chosen.includes(c) && chosen.length < opts.max) chosen.push(c);
    }
  }
  for (const c of pool) {
    if (chosen.length >= opts.max) break;
    if (!chosen.includes(c)) chosen.push(c);
  }
  return chosen.sort((a, b) => b.priority - a.priority);
}
