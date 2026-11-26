/**
 * ④ 문서 발견: 웹 검색으로 후보 문서 URL을 모으고, 수집할 문서를 고른다.
 * 모델이 돌려준 URL 중 실제 검색 출처에 없던 URL은 "추정 URL"로 표시해 뒤로 미룬다(지어낸 링크 방지).
 * 실제로 있는지는 수집 단계에서 HTTP로 확인한다.
 */
import { canonUrl } from "./fetchDoc";
import { structured, type LlmConfig } from "./openai";
import type { ResearchPlan } from "./plan";
import { VERIFIED_SOURCES, verifiedSource } from "./verifiedSources";
import { handbookCopyForTitle, namedUnhcrGuidelines, relatedUnReportFor, scopedOfficialCopyFor } from "./officialCopies";
import { ecoiIrbNumber, findIrbOriginals, type IrbOriginal } from "./irbOriginal";
import {
  AGGREGATORS,
  SERIES,
  type CaseType,
  coveredYearFromUrl,
  domainMatches,
  domainOf,
  isBlocked,
  periodYears,
  seriesAppliesTo,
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
  /** 웹 검색 출처 또는 검증된 공식 문서 목록의 URL인가 */
  verified: boolean;
  priority: number;
  storedPublication?: { sha256: string; published: string };
  irbOriginal?: IrbOriginal;
  namedGuideline?: boolean;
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
- For a topical query, prioritize sources about the named population and harm over country-wide summaries, even when the summaries come from well-known institutions. For a coverage period, prefer reports that discuss that period, even if published later. If the institute has an earlier name, search under it too.
- For USCIRF, use the named country's annual report chapter instead of the full annual report when a chapter is available. For EUAA/EASO, prefer the official report PDF over its publication listing.
- For queries naming a specific COI institution, search for its own reports or verified reprints. Leave that query empty if you cannot find its publication.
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
    const series = seriesForUrl(d.url);
    const covered = coveredYearFromUrl(d.url, d.title);
    if (q.covers !== null && series?.id === q.seriesId && covered !== null && covered !== q.covers) continue;
    out.push({
      url: d.url,
      title: d.title,
      query: q.text,
      issueIds: q.issueIds,
      seriesId: series?.id ?? null,
      targetCovers: series?.id === q.seriesId && covered === q.covers ? covered : null,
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

/** 전문 기관의 연도판과 주제 질의를 쟁점별로 번갈아 먼저 보낸다. */
export function planQueries(plan: ResearchPlan): Query[] {
  const byText = new Map<string, Query>();
  const add = (q: Query) => {
    const key = q.text.toLowerCase();
    const prev = byText.get(key);
    if (prev) prev.issueIds = [...new Set([...prev.issueIds, ...q.issueIds])];
    else byText.set(key, { ...q });
  };
  const sourceById = new Map(SERIES.map(series => [series.id, series]));
  const issueQueries = plan.issues.map(issue => {
    const own = issue.queries.map(q => ({ text: q.text, issueIds: [issue.issueId], seriesId: q.seriesId, covers: null }));
    const specialtyEditions = plan.editions.filter(e => {
      const series = sourceById.get(e.seriesId);
      return series && series.caseTypes !== "all" && seriesAppliesTo(series, issue.caseTypes);
    }).map(e => ({ text: e.query, issueIds: [issue.issueId], seriesId: e.seriesId, covers: e.covers }));
    const coreTopics = ["uk_cpin", "irb_rir", "euaa"].flatMap(id => own.filter(q => q.seriesId === id).slice(0, 1));
    const specialtyTopics = own.filter(q => q.seriesId !== null && !coreTopics.includes(q) && sourceById.get(q.seriesId)?.caseTypes !== "all");
    return {
      focused: [...coreTopics, ...specialtyTopics.slice(0, 2), ...specialtyEditions, ...specialtyTopics.slice(2)],
      other: own.filter(q => !coreTopics.includes(q) && !specialtyTopics.includes(q)),
    };
  });
  const addInTurns = (lists: Query[][]) => {
    const rounds = Math.max(0, ...lists.map(list => list.length));
    for (let i = 0; i < rounds; i++) {
      for (const list of lists) if (list[i]) add(list[i]);
    }
  };
  addInTurns(issueQueries.map(q => q.focused));
  for (const edition of plan.editions) {
    const series = sourceById.get(edition.seriesId);
    if (!series || series.caseTypes === "all") {
      add({ text: edition.query, issueIds: plan.issues.map(issue => issue.issueId), seriesId: edition.seriesId, covers: edition.covers });
    }
  }
  addInTurns(issueQueries.map(q => q.other));
  return [...byText.values()];
}

export function verifiedCandidates(plan: ResearchPlan): Candidate[] {
  const country = plan.countryEn.trim().toLowerCase().replace(/^(islamic republic of |federal republic of |state of )/, "");
  return VERIFIED_SOURCES.flatMap((source) => {
    if (source.country && source.country.toLowerCase() !== country) return [];
    const edition = plan.editions.find((e) => e.seriesId === source.series && e.edition === source.year);
    const issueIds = plan.issues.filter((issue) => {
      if (source.series === "usdos_hr") return Boolean(edition);
      if (source.series === "usdos_irf") {
        return Boolean(edition) && issue.caseTypes.some((type) => type === "religion" || type === "minority");
      }
      if (source.caseType) return issue.caseTypes.includes(source.caseType);
      const issueText = `${issue.englishIssue} ${issue.topic}`;
      if (source.historical && source.year !== undefined) {
        const year = source.year;
        const mentioned = periodYears(issueText);
        const [first, last = first] = mentioned.length ? mentioned : periodYears(plan.period ?? null);
        if (first === undefined
          ? !plan.editions.some((e) => e.covers === year)
          : year < first || year > last) return false;
      }
      return source.keywords && new RegExp(source.keywords, "i").test(issueText);
    }).map((issue) => issue.issueId);
    if (!issueIds.length) return [];
    return [{
      url: source.url,
      title: source.title,
      query: edition?.query ?? source.title,
      issueIds,
      seriesId: source.series ?? null,
      targetCovers: edition?.covers ?? null,
      verified: true,
      priority: 0,
    }];
  });
}

export async function discover(
  cfg: LlmConfig,
  plan: ResearchPlan,
  onBatch?: (found: Candidate[], done: number, total: number) => void,
  deadline = Date.now() + 90_000,
): Promise<{ candidates: Candidate[]; failedBatches: number }> {
  const queries = planQueries(plan);
  const BATCH = 4;
  const batches: Query[][] = [];
  for (let i = 0; i < queries.length; i += BATCH) batches.push(queries.slice(i, i + BATCH));
  const registered = verifiedCandidates(plan);
  if (registered.length) onBatch?.(registered, 0, batches.length);
  let done = 0;
  let failedBatches = 0;
  // 묶음을 거의 한꺼번에 돌린다: 웹 검색 한 번이 10~60초로 들쭉날쭉해 순차로 돌리면 시간 상한에 걸린다
  const results = await pool(batches, 10, async (b) => {
    try {
      const found = await searchBatch(cfg, b);
      done += 1;
      onBatch?.(mergeCandidates(found), done, batches.length);
      return found;
    } catch {
      failedBatches += 1;
      done += 1;
      onBatch?.([], done, batches.length);
      return [];
    }
  });
  const candidates = mergeCandidates([...registered, ...results.flat()]);
  const originals = await findIrbOriginals(cfg, candidates, deadline);
  for (const candidate of candidates) {
    const number = ecoiIrbNumber(candidate);
    const irbOriginal = number ? originals.get(number) : undefined;
    if (!irbOriginal) continue;
    candidate.irbOriginal = irbOriginal;
    candidate.seriesId = "irb_rir";
  }
  const related = candidates.flatMap(candidate => {
    const report = candidate.verified && relatedUnReportFor(candidate.url);
    return report ? [{ ...candidate, ...report, seriesId: null, targetCovers: null }] : [];
  });
  const guidelines = plan.issues.flatMap(issue => namedUnhcrGuidelines(issue.issueText).map(doc => ({
    ...doc, query: doc.title, issueIds: [issue.issueId], seriesId: "unhcr", targetCovers: null,
    verified: true, priority: 0, namedGuideline: true,
  })));
  return { candidates: mergeCandidates([...candidates, ...related, ...guidelines]), failedBatches };
}

/** 같은 문서(canon URL)는 하나로 합치고 쟁점 목록을 모은다. 근거로 쓰지 않는 도메인은 뺀다. */
export function mergeCandidates(list: readonly Candidate[]): Candidate[] {
  const namedCopies = new Set(list.flatMap(c => {
    const copy = c.namedGuideline && URL.canParse(c.url) && scopedOfficialCopyFor(new URL(c.url));
    return copy ? [copy.id] : [];
  }));
  const map = new Map<string, Candidate>();
  for (const candidate of list) {
    const source = verifiedSource(candidate.url);
    const c = source
      ? { ...candidate, url: source.url, title: source.title, seriesId: source.series ?? null, verified: true }
      : candidate;
    if (isBlocked(c.url)) continue;
    let u: URL;
    try {
      u = new URL(c.url);
    } catch {
      continue;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") continue;
    const refworld = u.hostname.replace(/^www\./, "") === "refworld.org";
    const copy = scopedOfficialCopyFor(u) ?? handbookCopyForTitle(c.url, c.title);
    const key = copy && (refworld || namedCopies.has(copy.id)) ? copy.id : canonUrl(c.url);
    const prev = map.get(key);
    if (prev) {
      prev.issueIds = [...new Set([...prev.issueIds, ...c.issueIds])];
      // EUAA의 공식 www 호스트를 직접 찾았다면 별칭의 robots 리다이렉트 대신 그 주소를 쓴다.
      const officialEuaa = u.hostname === "www.euaa.europa.eu" && u.protocol === "https:";
      if (c.verified && (!prev.verified || officialEuaa)) {
        prev.url = c.url;
        prev.title = c.title || prev.title;
      }
      prev.verified = prev.verified || c.verified;
      if (c.namedGuideline) {
        // 명시된 지침의 별칭은 등록된 공식 대체 경로로 통일한다.
        if (copy && refworld && new URL(prev.url).hostname.replace(/^www\./, "") !== "refworld.org") {
          prev.url = c.url;
          prev.title = c.title;
          prev.seriesId = c.seriesId;
        }
        prev.namedGuideline = true;
      }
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
  canCollect?: (url: string, verified: boolean) => boolean;
}

function matchedIssueTerms(candidate: Candidate, issueId: string, ctx: PriorityContext): number {
  const keywords = ctx.issueKeywords?.get(issueId) ?? [];
  if (!keywords.length) return 0;
  let path = URL.canParse(candidate.url) ? new URL(candidate.url).pathname : "";
  try { path = decodeURIComponent(path); } catch { /* 잘못 인코딩된 검색 결과는 경로를 그대로 비교한다. */ }
  const words = `${candidate.title} ${path}`.toLowerCase().split(/[^a-z]+/);
  return keywords.filter(keyword => words.some(word => word.startsWith(keyword))).length;
}

function collectionPublisher(candidate: Candidate): string {
  return seriesForUrl(candidate.irbOriginal?.url ?? candidate.url)?.publisher ?? domainOf(candidate.url).replace(/^www\./, "");
}

/**
 * 수집 순서 점수 (높을수록 먼저).
 * - 핵심 시리즈 +25, 그중 사건 유형 전용 시리즈 +15, 주제별 COI 질의응답·지침(IRB·CPIN·UNHCR·EUAA 등) +10
 * - 연례 보고서: 요청한 연도판 +30, ±1년 +15, 그 밖의 연도 -30 (판본 불일치(B) 방지)
 * - 출처 등급: 정부·국제기구·심판소 +15, 주요 NGO +12, 국제 언론 +8, 게재본 +5
 * - 제목·문서 경로가 쟁점 핵심어와 겹칠수록 +6씩(최대 +30) — 쟁점에 정확히 맞는 주제 보고서·판례를 놓치지 않게
 * - 검색 출처에서 확인되지 않은 URL -20, 여러 쟁점에 걸친 문서 +5씩(최대 +10)
 */
export function prioritize(c: Candidate, ctx: PriorityContext): number {
  let p = c.namedGuideline ? 50 : 0;
  const now = ctx.now ?? new Date();
  const sourceUrl = c.irbOriginal?.url ?? c.url;
  const series = seriesForUrl(sourceUrl);
  const covered = coveredYearFromUrl(c.url, c.title);
  const [first, last = first] = periodYears(ctx.periodText);
  const latest = now.getUTCFullYear() - 1;
  if (series) {
    p += 25;
    if (series.caseTypes !== "all" && ctx.caseTypes && series.caseTypes.some((t) => ctx.caseTypes!.includes(t))) p += 15;
    if (series.rule === "topical") p += 10;
    else if (covered !== null) {
      if (c.targetCovers !== null && covered === c.targetCovers) p += 30;
      else if ((covered >= first && covered <= last) || covered === latest) p += 30;
      else if ((covered >= first - 1 && covered <= last + 1) || Math.abs(latest - covered) <= 1) p += 15;
      else p -= 30;
    }
  }
  const tier = tierForUrl(sourceUrl);
  if (tier === "gov_io" || tier === "tribunal_coi") p += 15;
  else if (tier === "ngo_major") p += 12;
  else if (tier === "news_international") p += 8;
  if (AGGREGATORS.some((d) => domainMatches(domainOf(c.url), d))) p += 5;
  const bestTermMatch = Math.max(0, ...c.issueIds.map(id => matchedIssueTerms(c, id, ctx)));
  p += Math.min(30, bestTermMatch * 6);
  if (!c.verified) p -= 20;
  if (verifiedSource(c.url)) p += 12;
  p += Math.min(10, (c.issueIds.length - 1) * 5);
  return p;
}

function countryTokens(value: string): string {
  return value.toLowerCase().replace(/[^a-z]+/g, " ").trim();
}

/** 파일명 연도는 수집 순서에만 사용한다. 보고서가 다루는 시기는 원문에서 확인한다. */
function topicalPublicationPriority(path: string, firstYear: number, lastYear: number): number {
  const filename = path.split("/").at(-1) ?? "";
  const year = Number(filename.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/)?.[0]);
  return year >= firstYear && year <= lastYear ? 8 + Math.min(8, (year - firstYear) * 3) : 0;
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
  const [firstYear, lastYear = firstYear] = periodYears(opts.periodText);
  const documents = candidates.map((candidate) => {
    const path = URL.canParse(candidate.url) ? new URL(candidate.url).pathname.replace(/%20/gi, " ") : "";
    const pdf = /\.pdf$/i.test(path);
    const series = seriesForUrl(candidate.url)?.id;
    const covered = coveredYearFromUrl(candidate.url, candidate.title);
    const uscChapter = series === "uscirf" && pdf && (hasCountry(candidate.title) || hasCountry(path));
    const euaa = domainOf(candidate.url).replace(/^www\./, "") === "euaa.europa.eu";
    return { candidate, series, path, pdf, covered, uscChapter, euaa };
  });
  // 공식 보고서 PDF가 보이면 같은 보고서의 소개 페이지에 수집 기회를 쓰지 않는다.
  const euaaReports = new Set(documents
    .filter((d) => d.euaa && d.pdf && d.candidate.verified)
    .map((d) => reportKey(d.candidate.title))
    .filter(Boolean));
  const scored = documents.flatMap(({ candidate, series, path, pdf, covered, uscChapter, euaa }) => {
    const fullAnnualReport = series === "uscirf" && !uscChapter && /annual[-_ ]*report|20\d{2}[_-]ar/i.test(`${candidate.title} ${path}`);
    if (euaa && !pdf && euaaReports.has(reportKey(candidate.title)) && /^\/(?:publications|news-events)\//.test(path)) return [];
    const historicalChapter = uscChapter && covered !== null && covered >= firstYear && covered <= lastYear;
    const topicalPriority = euaa && pdf && candidate.verified && (hasCountry(candidate.title) || hasCountry(path))
      ? topicalPublicationPriority(path, firstYear, lastYear)
      : 0;
    return [{ ...candidate, priority: prioritize(candidate, opts) + (historicalChapter ? 15 : 0) + topicalPriority - (fullAnnualReport ? 20 : 0) }];
  });
  const collectable = (c: Candidate) => opts.canCollect?.(c.irbOriginal?.url ?? c.url, c.verified) ?? true;
  scored.sort((a, b) => Number(collectable(b)) - Number(collectable(a)) || b.priority - a.priority);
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
    if (!prev || (collectable(prev) === collectable(c) && countryEdition(c) &&
      (!countryEdition(prev) || (verifiedSource(c.url) && !verifiedSource(prev.url))))) bestByEdition.set(k, c);
  }
  const pool = scored.filter((c) => {
    const k = editionKey(c);
    return !k || bestByEdition.get(k) === c;
  });
  const issueIds = [...new Set(pool.flatMap((c) => c.issueIds))];
  const chosen = new Set<Candidate>();

  // 공통 보고서만으로 쟁점별 수집 기회가 채워지지 않도록 전용 후보를 먼저 시도한다.
  if (opts.perIssueMin > 0 && opts.max >= issueIds.length) {
    for (const id of issueIds) {
      const candidate = pool.find(c => collectable(c) && c.verified &&
        c.issueIds.length === 1 && c.issueIds[0] === id);
      if (candidate) chosen.add(candidate);
    }
  }
  // 쟁점마다 번갈아 한 건을 더 배정한다. 비슷한 관련성이면 이미 배정한 기관을 반복하지 않는다.
  for (let round = 0; round < opts.perIssueMin && chosen.size < opts.max; round++) {
    for (const id of issueIds) {
      if (chosen.size >= opts.max) break;
      const selected = [...chosen].filter(c => c.issueIds.includes(id));
      if (selected.length >= opts.perIssueMin) continue;
      const available = pool.filter(c => collectable(c) && c.issueIds.includes(id) && !chosen.has(c));
      const best = available[0];
      if (!best) continue;
      const publishers = new Set(selected.map(collectionPublisher));
      const bestMatch = matchedIssueTerms(best, id, opts);
      const differentPublisher = available.find(c => c.verified && !publishers.has(collectionPublisher(c)) &&
        c.priority >= best.priority - 20 &&
        matchedIssueTerms(c, id, opts) >= Math.max(1, bestMatch - 1));
      chosen.add(differentPublisher ?? best);
    }
  }
  // 등록된 경로가 있고 이번 조사에서 요청할 수 있는 문서를 먼저 채운다.
  for (const c of pool) {
    if (chosen.size >= opts.max) break;
    if (collectable(c)) chosen.add(c);
  }
  for (const c of pool) {
    if (chosen.size >= opts.max) break;
    chosen.add(c);
  }
  return [...chosen];
}
