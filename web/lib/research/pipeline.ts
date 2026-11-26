/**
 * COI 조사 파이프라인 (2단계 ③~⑪). 진행 상황을 이벤트로 흘려보낸다(2.I5).
 *
 *   계획(③) → 발견(④) → [문서마다: 접근·수집(⑤⑥) → 추출(⑦) → 의미검색(⑧) → 선별·번역(⑨⑩) → 카드 게이트(⑪)]
 *
 * 외부 호출(LLM·웹)은 deps로 주입해 테스트에서 바꿀 수 있게 한다.
 */
import { chooseForCollection, discover as discoverDefault, planQueries, type Candidate } from "./discover";
import { hasCollectorRoute, researchCollector } from "./collector";
import { canonUrl, docIdFor, type FetchResult } from "./fetchDoc";
import { PdfTooLongError, extractParagraphs, htmlTitle, looksLikeErrorPage, pdfCoverDate } from "./extract";
import { handbookCopyForTitle, paragraphsInOfficialCopy } from "./officialCopies";
import { matchesIrbOriginal } from "./irbOriginal";
import { embed as embedDefault, LlmError, type LlmConfig } from "./openai";
import { buildPlan as planDefault, type ResearchPlan } from "./plan";
import { ecoiRecord, publishedMirrorQuery, searchPublicMirrors } from "./publicMirror";
import { archivedPublication, articlePublisher, documentPublication, labelledPublication, normalizePublicationDate } from "./publication";
import { issueSupport } from "./score";
import {
  asksProtectionAfterReporting,
  buildCards,
  dedupeAcrossDocs,
  expandedSelectionBatch,
  LONG_REPORT_PAGES,
  judgeDocument as judgeDefault,
  rankParagraphs as rankDefault,
  repairAnnotations as repairAnnotationsDefault,
  selectionBatches,
  verifyMeta,
  type IssueQuery,
} from "./select";
import { CASE_TYPE_LABEL, issueKeywords, publisherForUrl, seriesForUrl } from "./sources";
import type { CollectedDoc, DocRow, EvidenceCard, ResearchEvent, ResearchInput, Stage } from "./types";
import type { DocVectors } from "./corpus";

export interface PipelineDeps {
  plan: typeof planDefault;
  discover: typeof discoverDefault;
  fetchDocument: (url: string, verified: boolean, originalUrl?: string) => Promise<FetchResult>;
  canCollect?: typeof hasCollectorRoute;
  embed: typeof embedDefault;
  rank: typeof rankDefault;
  judge: typeof judgeDefault;
  repairAnnotations?: typeof repairAnnotationsDefault;
  searchMirrors?: typeof searchPublicMirrors;
}

export const defaultDeps: PipelineDeps = {
  plan: planDefault,
  discover: discoverDefault,
  fetchDocument: (...args) => researchCollector()(...args),
  embed: embedDefault,
  rank: rankDefault,
  judge: judgeDefault,
  repairAnnotations: repairAnnotationsDefault,
  searchMirrors: searchPublicMirrors,
};

export interface PipelineOptions {
  /** 수집해 읽을 문서 수 상한 */
  maxDocs: number;
  /** 쟁점마다 최소 수집 시도 수 */
  perIssueMin: number;
  /** 문서 처리 동시 실행 수 */
  concurrency: number;
  /** 이 시각(ms epoch)이 지나면 새 문서를 시작하지 않는다 */
  deadline: number;
  /** PDF 쪽 수 상한 (넘으면 수집 실패로 기록 — 국가별 장이 아닌 전권일 가능성이 큼) */
  maxPdfPages: number;
  /** 발견(웹 검색) 단계 시간 상한 */
  discoverBudgetMs: number;
  now?: Date;
  preserveOriginal?: (digest: string, bytes: Uint8Array, signal: AbortSignal) => Promise<void>;
  /** 문서 창고에서 쟁점과 가까운 문서를 수집 후보로 더한다 (없으면 웹 검색 후보만 쓴다) */
  corpusCandidates?: (issueVectors: ReadonlyMap<string, readonly number[]>, countryEn: string, targetYears: readonly number[]) => Promise<Candidate[]>;
  publicationForOriginal?: (sha256: string, signal: AbortSignal) => Promise<string | null>;
  /** 근거 카드가 나온 문서를 창고에 넣는다. 기다리지 않는다 — 조사 속도에 영향을 주지 않게 */
  archiveDocument?: (doc: CollectedDoc, vectors: DocVectors, ranked: ReadonlyMap<string, readonly { paraId: number }[]>, countryEn: string) => void;
}

/**
 * 본문의 명시 발행일과 문서 머리·표지에서 읽은 발행일 중 하나를 고른다.
 * 둘 다 있고 연도가 같으면 머리의 ISO 날짜를 쓴다(본문 표기는 "Monday, 25 Feb 2019 05:15"처럼 제각각이다).
 * 연도가 다르면 본문에 적힌 값을 따른다.
 */
export function preferStated(fromText: string | null, stated: string | null): string | null {
  if (!fromText || !stated) return fromText ?? stated;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(stated);
  const years = fromText.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g) ?? [];
  return iso && years.length === 1 && years[0] === stated.slice(0, 4) ? stated : fromText;
}

export const DEFAULT_OPTIONS: Omit<PipelineOptions, "deadline"> = {
  // 6개 동시·20건이면 찾은 문서의 절반이 남았다. 12개 동시로도 270초 예산에서는 20~30건에서 끊겨, 예산을 720초로 늘렸다(route.ts)
  maxDocs: 45,
  perIssueMin: 4,
  concurrency: 12,
  // Amnesty 연례보고서 전권(400쪽 남짓)은 받고, Freedom House 전권(900~1500쪽)은 거른다
  maxPdfPages: 600,
  discoverBudgetMs: 90_000,
};

async function pool<T>(items: readonly T[], limit: number, fn: (t: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

export async function runResearch(
  baseCfg: LlmConfig,
  input: ResearchInput,
  emit: (e: ResearchEvent) => void,
  opts: PipelineOptions,
  deps: PipelineDeps = defaultDeps,
): Promise<EvidenceCard[]> {
  const started = Date.now();
  // 마감 시각(또는 바깥 취소)에 진행 중인 LLM 호출까지 모두 멈춘다 → 그때까지의 카드로 마무리
  const stop = new AbortController();
  const stopTimer = setTimeout(() => stop.abort(), Math.max(0, opts.deadline - Date.now()));
  const outer = baseCfg.signal;
  if (outer) outer.addEventListener("abort", () => stop.abort(), { once: true });
  const cfg: LlmConfig = { ...baseCfg, signal: stop.signal };
  try {
    const remoteCollector = Boolean(process.env.COI_SCRAPLING_URL && process.env.COI_SCRAPLING_TOKEN);
    const activeDeps = deps === defaultDeps ? {
      ...deps,
      fetchDocument: researchCollector(stop.signal),
      ...(remoteCollector && { canCollect: hasCollectorRoute }),
    } : deps;
    return await runInner(cfg, input, emit, opts, activeDeps, started, stop.signal);
  } finally {
    clearTimeout(stopTimer);
  }
}

/** 문서 하나에 쓸 수 있는 최대 시간 */
// 150초일 때는 큰 보고서가 선별 도중 잘려 문서째 버려졌다(2026-11-24 저장 조사 5건에서 19건)
const PER_DOC_MS = 240_000;

/** 조사 끝에 빈 번역·설명을 다시 채우는 횟수 · 동시 요청 수 · 시작에 필요한 최소 남은 시간 */
const ANNOTATION_ROUNDS = 2;
const ANNOTATION_CONCURRENCY = 6;
const ANNOTATION_MIN_MS = 10_000;

function withTimeout<T>(p: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("doc_timeout")), ms);
    const onAbort = () => reject(new Error("cancelled"));
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        clearTimeout(t);
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

async function readCollectedDocument(got: FetchResult, title: string, maxPdfPages: number) {
  const fail = (stage: Stage, reason: string) => ({ ok: false as const, stage, reason });
  if (!got.ok) return fail("access", got.reason);
  const scopedCopy = got.scopedCopy ?? handbookCopyForTitle(got.finalUrl, title);
  if (scopedCopy && (got.kind !== "pdf" || got.sha256 !== scopedCopy.sha256)) {
    return fail("access", "공식 보관본의 판본을 확인하지 못했어요");
  }
  // ⑦ 추출
  let paragraphs, pages;
  try {
    if (got.kind === "pdf") {
      // 쪽 수를 먼저 보지 않고 추출하면 큰 전권 PDF에서 시간이 오래 걸린다 → 크기로 1차 거름(평균 1쪽 ≈ 100KB 미만 가정)
      if (got.bytes.byteLength > 25 * 1024 * 1024) return fail("extract", "PDF가 너무 큼 — 국가별 장 대신 전권일 수 있음");
    }
    ({ paragraphs, pages } = await extractParagraphs(got.bytes, got.kind, maxPdfPages, scopedCopy?.range, got.finalUrl));
    if (scopedCopy) {
      paragraphs = paragraphsInOfficialCopy(paragraphs, scopedCopy);
      if (!paragraphs.length) return fail("extract", "공식 보관본에서 지정한 원문 범위를 확인하지 못했어요");
    }
  } catch (e) {
    if (e instanceof PdfTooLongError) return fail("extract", `PDF ${e.pages}쪽 — 상한 ${maxPdfPages}쪽 초과(전권일 수 있음)`);
    return fail("extract", got.kind === "pdf" ? "PDF를 읽지 못함(손상·암호화)" : "본문 추출 실패");
  }
  if (paragraphs.length === 0) return fail("extract", got.kind === "pdf" ? "텍스트 없음(스캔본일 수 있음)" : "본문 없음");
  if (looksLikeErrorPage(paragraphs)) return fail("access", "오류·차단 페이지로 보임 — 근거로 쓰지 않음");
  return { ok: true as const, got, scopedCopy, paragraphs, pages };
}

async function runInner(
  cfg: LlmConfig,
  input: ResearchInput,
  emit: (e: ResearchEvent) => void,
  opts: PipelineOptions,
  deps: PipelineDeps,
  started: number,
  stopSignal: AbortSignal,
): Promise<EvidenceCard[]> {
  const now = opts.now ?? new Date();
  const rows = new Map<string, DocRow>();
  const pushRowRaw = (row: DocRow) => {
    const key = canonUrl(row.url);
    const previous = rows.get(key);
    const next = { ...previous, ...row, key, issueIds: [...new Set([...(previous?.issueIds ?? []), ...row.issueIds])] };
    rows.set(key, next);
    emit({ type: "doc", row: next });
  };
  const pushRow = pushRowRaw;

  // ③ 계획
  emit({ type: "stage", stage: "plan", issueId: null, status: "start" });
  const planStarted = Date.now();
  let plan: ResearchPlan;
  try {
    plan = await deps.plan(cfg, input, now);
  } catch (e) {
    emit({ type: "error", code: "plan_failed", message: "검색 계획을 만들지 못했어요. 국가·쟁점을 확인해 주세요." });
    throw e;
  }
  const plannedQueries = new Map(planQueries(plan).map(query => [query.text.toLowerCase(), query]));
  for (const ip of plan.issues) {
    emit({
      type: "plan",
      issueId: ip.issueId,
      caseTypes: ip.caseTypes.map((t) => CASE_TYPE_LABEL[t]),
      queries: ip.queries.map((q) => q.text),
      editions: plan.editions.filter(e => plannedQueries.get(e.query.toLowerCase())?.issueIds.includes(ip.issueId)).map(e => e.label),
    });
  }
  emit({
    type: "stage",
    stage: "plan",
    issueId: null,
    status: "done",
    detail: `검색어 ${plan.editions.length + plan.issues.reduce((s, i) => s + i.queries.length, 0)}개 · ${Math.round((Date.now() - planStarted) / 1000)}초`,
  });

  // ④ 발견 — 웹 검색 지연이 들쭉날쭉하므로 시간 상한을 둔다. 상한이 되면 끝난 묶음의 후보로 진행한다
  emit({ type: "stage", stage: "discover", issueId: null, status: "start" });
  const discoverStarted = Date.now();
  const discoverBudget = Math.max(20_000, Math.min(opts.discoverBudgetMs, opts.deadline - Date.now() - 120_000));
  const discoverCfg: LlmConfig = { ...cfg, signal: AbortSignal.any([stopSignal, AbortSignal.timeout(discoverBudget)]) };
  const { candidates, failedBatches } = await deps.discover(discoverCfg, plan, (found, done, total) => {
    emit({ type: "log", message: `웹 검색 ${done}/${total}묶음 · 후보 ${found.length}건` });
    for (const c of found) {
      const previous = rows.get(canonUrl(c.url));
      if (!previous || c.issueIds.some(id => !previous.issueIds.includes(id))) {
        pushRow({ url: c.url, title: c.title, publisher: publisherForUrl(c.url), issueIds: c.issueIds, seriesId: c.seriesId, docId: null, level: { kind: "found" } });
      }
    }
  }, discoverStarted + discoverBudget);
  if (failedBatches > 0) emit({ type: "log", message: `웹 검색 ${failedBatches}묶음 실패·시간 초과 — 끝난 묶음의 후보로 진행` });
  emit({
    type: "stage",
    stage: "discover",
    issueId: null,
    status: "done",
    detail: `후보 문서 ${candidates.length}건 · ${Math.round((Date.now() - discoverStarted) / 1000)}초`,
  });
  if (candidates.length === 0) {
    emit({ type: "error", code: "no_candidates", message: "후보 문서를 찾지 못했어요." });
    emit({ type: "support", support: plan.issues.map((i) => ({ issueId: i.issueId, supportPct: 0, publishers: 0, counterCards: 0, cards: 0 })) });
    emit({ type: "done", cards: 0, docs: 0, elapsedMs: Date.now() - started, keptIds: [] });
    return [];
  }

  const priorityCtx = {
    periodText: input.period,
    caseTypes: [...new Set(plan.issues.flatMap((i) => i.caseTypes))],
    issueKeywords: new Map(plan.issues.map((i) => [i.issueId, issueKeywords([i.englishIssue, i.topic], plan.countryEn)])),
    countryEn: plan.countryEn,
    canCollect: deps.canCollect,
    now,
  };
  const issues: IssueQuery[] = plan.issues.map((i) => ({ issueId: i.issueId, englishIssue: i.englishIssue }));
  const protectionOutcomeIssues = new Set([
    ...input.issues.filter(issue => asksProtectionAfterReporting(issue.text)).map(issue => issue.id),
    ...issues.filter(issue => asksProtectionAfterReporting(issue.englishIssue)).map(issue => issue.issueId),
  ]);
  const issueVecs = new Map<string, number[]>();
  const vecs = await deps.embed(cfg, issues.map((i) => i.englishIssue));
  issues.forEach((i, k) => issueVecs.set(i.issueId, vecs[k]));

  // 문서 창고: 창고에 있는 문서 중 이번 쟁점과 가까운 것을 후보로 올린다. 평소처럼 원 주소에서 다시 받아 확인한다.
  // 창고 후보는 수집 상한 안에서 자리를 먼저 받는다(읽는 문서 수는 늘지 않는다). 웹 검색도 찾은 문서면 웹 후보의 정보를 쓴다
  // 창고의 연례 보고서는 조사 계획이 고른 연도 판만 후보로 쓴다
  const targetYears = [...new Set(plan.editions.flatMap((e) => e.covers === null ? [] : [e.covers]))];
  const fromCorpus = opts.corpusCandidates
    ? (await opts.corpusCandidates(issueVecs, plan.countryEn, targetYears).catch(() => [])).slice(0, opts.maxDocs)
    : [];
  const corpusUrls = new Set(fromCorpus.map((c) => canonUrl(c.url)));
  const fromSearch = candidates.filter((c) => !corpusUrls.has(canonUrl(c.url)));
  const chosen = [
    ...fromCorpus.map((c) => {
      const found = candidates.find((candidate) => canonUrl(candidate.url) === canonUrl(c.url));
      return found ? { ...found, storedPublication: c.storedPublication } : c;
    }),
    ...chooseForCollection(fromSearch, { ...priorityCtx, max: opts.maxDocs - fromCorpus.length, perIssueMin: opts.perIssueMin }),
  ];
  // 수집 실패 시 대신 시도할 예비 후보 (우선순위 순). chooseForCollection은 복사본을 돌려주므로 URL로 비교한다
  const chosenUrls = new Set(chosen.map((c) => c.url));
  const reserve = chooseForCollection(fromSearch, { ...priorityCtx, max: fromSearch.length, perIssueMin: 0 }).filter(
    (c) => !chosenUrls.has(c.url),
  );
  if (fromCorpus.length > 0) {
    for (const c of fromCorpus) {
      if (!rows.has(c.url)) pushRow({ url: c.url, title: c.title, publisher: publisherForUrl(c.url), issueIds: c.issueIds, seriesId: c.seriesId, docId: null, level: { kind: "found" } });
    }
    emit({ type: "log", message: `문서 창고에서 후보 ${fromCorpus.length}건` });
  }

  const allCards: EvidenceCard[] = [];
  /** 공개 게재본으로 받은 문서(sha256) — 번역·설명을 나중에 채울 때 유의점 문구에 쓴다 */
  const publicCopies = new Set<string>();
  const sentOriginals = new Map<string, Promise<void>>();
  let collected = 0;
  let mirrorAttempts = 0;
  const hints = { countryEn: plan.countryEn, regionEn: plan.regionEn, period: input.period };

  async function readPublicMirror(c: Candidate, documentCfg: LlmConfig, deadline: number) {
    if (!deps.searchMirrors || mirrorAttempts >= 6 || deadline - Date.now() < 45_000 || documentCfg.signal?.aborted) return;
    const query = publishedMirrorQuery(c);
    if (!query) return;
    mirrorAttempts += 1;
    const matches = await deps.searchMirrors(documentCfg, query).catch(() => []);
    for (const record of matches) {
      if (documentCfg.signal?.aborted || deadline - Date.now() < 25_000) return;
      if (ecoiRecord(record) !== record) continue;
      const result = await deps.fetchDocument(record, true, c.url);
      const mirror = await readCollectedDocument(result, c.title, opts.maxPdfPages);
      if (mirror.ok) return mirror;
    }
  }

  type DocumentProgress = { abandoned: boolean; finishPartial?: () => boolean };
  async function processOne(c: Candidate, token: DocumentProgress, documentCfg: LlmConfig, documentDeadline: number): Promise<boolean> {
    // 시간 초과로 포기한 문서는 늦게 끝나도 기록·카드를 내보내지 않는다
    const pushRow = (row: DocRow) => {
      if (!token.abandoned) pushRowRaw(row);
    };
    const fail = (stage: Stage, reason: string) => {
      pushRow({ url: c.url, title: c.title, issueIds: c.issueIds, seriesId: c.seriesId, docId: null, level: { kind: "failed", stage, reason } });
      return false;
    };
    // ⑤⑥ 접근·수집
    const original = c.irbOriginal ? await deps.fetchDocument(c.irbOriginal.url, c.verified) : undefined;
    const direct = original?.ok ? original : await deps.fetchDocument(c.url, c.verified);
    let read = await readCollectedDocument(direct, c.title, opts.maxPdfPages);
    if (!read.ok) {
      const mirror = await readPublicMirror(c, documentCfg, documentDeadline);
      if (!mirror) return fail(read.stage, read.reason);
      read = mirror;
      if (!token.abandoned) emit({ type: "log", message: "원본 주소를 확인한 공개 게재본을 열었어요" });
    }
    const { got, scopedCopy, paragraphs, pages } = read;
    if (c.irbOriginal && got === original && !matchesIrbOriginal(c.irbOriginal, got.finalUrl, paragraphs)) {
      return fail("access", "원 발행기관 문서의 IRB 번호를 확인하지 못했어요");
    }

    // 검색 결과가 한 단어뿐이면(예: "Iran") 페이지가 밝힌 제목으로 보완한다.
    const html = got.kind === "html" ? new TextDecoder().decode(got.bytes) : null;
    const shortTitle = c.title.trim();
    const pageTitle = html && shortTitle && !/\s/.test(shortTitle) ? htmlTitle(html) : null;
    const foundTitle = pageTitle && pageTitle.length > shortTitle.length && pageTitle.toLowerCase().includes(shortTitle.toLowerCase())
      ? pageTitle : c.title;

    let sourcePublication = scopedCopy?.published ?? documentPublication({ ...got, paragraphs, title: foundTitle }) ??
      got.cataloguePublished ?? null;
    let storedPublication = archivedPublication(c.storedPublication, got.sha256);
    const rawCover = got.kind === "pdf" && !sourcePublication && !storedPublication
      ? pdfCoverDate(paragraphs, foundTitle, got.publicCopy) : null;
    const coverPublication = rawCover && normalizePublicationDate(rawCover);
    let sourcePublisher = scopedCopy?.publisher ?? got.cataloguePublisher ?? publisherForUrl(got.finalUrl) ??
      (got.publicCopy ? publisherForUrl(c.url) : html && !ecoiRecord(got.finalUrl) ? articlePublisher(html) : null);
    const metadataSignal = documentCfg.signal ?? stopSignal;
    const catalogue = got.lookupCatalogue?.(metadataSignal).then(meta => {
      if (!meta || token.abandoned) return;
      sourcePublication ??= meta.published;
      sourcePublisher ??= meta.publisher;
    }).catch(() => undefined);
    if (!sourcePublication && !storedPublication && opts.publicationForOriginal) {
      // 발행일 조회 중에도 문단을 선별한다.
      void opts.publicationForOriginal(got.sha256, metadataSignal).then((date) => {
        if (date && !token.abandoned) storedPublication = archivedPublication({ sha256: got.sha256, published: date }, got.sha256);
      }).catch(() => undefined);
    }
    let textPublication: string | null = null;
    const publication = () => sourcePublication ?? storedPublication ?? preferStated(textPublication, coverPublication);
    const doc: CollectedDoc = {
      docId: scopedCopy?.id ?? docIdFor(got.finalUrl),
      url: c.url,
      finalUrl: got.finalUrl,
      kind: got.kind,
      sha256: got.sha256,
      bytes: got.bytes.byteLength,
      accessedAt: got.accessedAt,
      collectionMethod: got.collectionMethod,
      publicCopy: got.publicCopy,
      pages,
      paragraphs,
      meta: {
        publisher: sourcePublisher,
        title: scopedCopy?.title ?? (foundTitle || null), coverage: null,
        published: publication(),
      },
      seriesId: seriesForUrl(got.finalUrl)?.id ?? c.seriesId,
    };
    if (token.abandoned) return false;
    if (doc.publicCopy) publicCopies.add(doc.sha256);
    collected += 1;
    pushRow({ url: c.url, title: doc.meta.title ?? c.title, publisher: sourcePublisher, published: publication(), issueIds: c.issueIds, seriesId: doc.seriesId, docId: doc.docId, level: { kind: "collected" } });

    // ⑧ 의미검색 — 이 문서를 찾은 쟁점뿐 아니라 모든 쟁점에 대해 순위를 매긴다(다른 쟁점 근거도 놓치지 않게)
    let ranked;
    let docVectors: DocVectors | null = null;
    const cardIndexes: number[] = [];
    try {
      ranked = await deps.rank(documentCfg, doc, issues, issueVecs, (paraIds, vectors) => { docVectors = { paraIds, vectors }; });
    } catch (error) {
      const reason = error instanceof LlmError ? `의미검색 실패(${error.code})` : "의미검색 실패";
      return fail("rank", reason);
    }
    const batches = selectionBatches(doc, ranked, issues);
    const longReport = (doc.pages ?? 0) >= LONG_REPORT_PAGES;
    const viewed = new Set<number>();
    const viewedByIssue = new Map<string, Set<number>>();
    const directPagesByIssue = new Map<string, Set<number>>();
    const byId = new Map(paragraphs.map((p) => [p.paraId, p.text]));
    let title = doc.meta.title;
    let publisher = doc.meta.publisher;
    let coverage = doc.meta.coverage;
    const finish = () => {
      const meta = { title, publisher: sourcePublisher ?? publisher, published: publication(), coverage };
      for (const index of cardIndexes) {
        allCards[index] = { ...allCards[index], meta };
      }
      if (cardIndexes.length) emit({ type: "doc_meta", docId: doc.docId, sha256: doc.sha256, meta });
      pushRowRaw({ url: c.url, title: title ?? c.title, publisher: meta.publisher, published: meta.published, coverage,
        issueIds: c.issueIds, seriesId: doc.seriesId, docId: doc.docId,
        level: { kind: "read", pct: Math.round((viewed.size * 100) / paragraphs.length) } });
      return meta;
    };
    token.finishPartial = () => {
      if (!cardIndexes.length) return false;
      finish();
      return true;
    };
    let selectionFailure = "문단 선별 실패";
    const annotationBatches: { cards: EvidenceCard[]; start: number; issues: readonly IssueQuery[] }[] = [];
    const annotate = async ({ cards, start, issues: batchIssues }: (typeof annotationBatches)[number]) => {
      const timeLeft = documentDeadline - Date.now() - 1000;
      if (!deps.repairAnnotations || token.abandoned || timeLeft < 5000 || !cards.some(card => card.annotationReview)) return;
      const signal = AbortSignal.any([documentCfg.signal ?? stopSignal, AbortSignal.timeout(timeLeft)]);
      const repaired = await deps.repairAnnotations({ ...documentCfg, signal }, cards, batchIssues, doc.publicCopy).catch(() => []);
      if (token.abandoned || signal.aborted) return;
      const byId = new Map(repaired.map(card => [card.id, card]));
      cards.forEach((card, index) => {
        const update = byId.get(card.id);
        if (!update) return;
        allCards[start + index] = update;
        const { id, sha256, translation, relevance, limits, purpose, annotationReview, highlight } = update;
        emit({ type: "card_annotations", id, sha256, annotations: { translation, relevance, limits, purpose, annotationReview, highlight } });
      });
    };
    // 쟁점별 완료분은 다음 요청이 중단되더라도 최종 카드 목록에 남긴다.
    const judgeBatch = async ({ shown, issues: batchIssues }: typeof batches[number], batchCfg = documentCfg, followUp = false) => {
      if (token.abandoned || batchCfg.signal?.aborted) return;
      let judgement;
      try {
        judgement = await deps.judge(batchCfg, doc, shown, batchIssues, {
          ...hints, keepFullSelection: longReport && !followUp, deferAnnotations: longReport,
        });
      } catch (error) {
        if (token.abandoned) return;
        selectionFailure = error instanceof LlmError ? `문단 선별 실패(${error.code})` : "문단 선별 실패";
        if (batches.length > 1) {
          emit({ type: "log", message: `${doc.docId}: 쟁점 ${batchIssues.map((i) => i.issueId).join(", ")} ${selectionFailure}` });
        }
        return;
      }
      if (token.abandoned) return;
      const shownText = shown.map((id) => byId.get(id) ?? "").join("\n");
      const verified = verifyMeta(judgement.meta, { shownText, url: doc.finalUrl, searchTitle: doc.meta.title ?? c.title });
      textPublication ??= labelledPublication(shownText);
      publisher ??= verified.publisher;
      title = scopedCopy?.title ?? verified.title ?? title;
      coverage ??= verified.coverage;
      const meta = { title, publisher: sourcePublisher ?? publisher, published: publication(), coverage };
      const { cards, rejected } = buildCards({ ...doc, meta }, shown, judgement, batchIssues.map((i) => i.issueId), {
        period: input.period,
        regionEn: plan.regionEn,
        searchTitle: doc.meta.title ?? c.title,
        now,
        protectionOutcomeIssues,
      });
      if (rejected.length) emit({ type: "log", message: `${meta.title ?? doc.docId}: 게이트에서 ${rejected.length}건 제외 (${rejected.slice(0, 3).join(" / ")})` });
      for (const id of shown) viewed.add(id);
      for (const issue of batchIssues) {
        const seen = viewedByIssue.get(issue.issueId) ?? new Set<number>();
        shown.forEach(id => seen.add(id));
        viewedByIssue.set(issue.issueId, seen);
      }
      if (opts.preserveOriginal && cards.length) {
        let original = sentOriginals.get(doc.sha256);
        if (!original) {
          original = opts.preserveOriginal(doc.sha256, got.bytes, documentCfg.signal ?? stopSignal);
          sentOriginals.set(doc.sha256, original);
        }
        try {
          await original;
        } catch {
          if (sentOriginals.get(doc.sha256) === original) sentOriginals.delete(doc.sha256);
          if (!token.abandoned && !stopSignal.aborted) {
            emit({ type: "log", message: `${doc.docId}: 원본 전송 실패로 근거를 전달하지 못함` });
          }
          return;
        }
        if (token.abandoned || stopSignal.aborted) return;
      }
      const start = allCards.length;
      for (const card of cards) {
        if (card.assessment.issue_fit === "direct") {
          const pages = directPagesByIssue.get(card.issueId) ?? new Set<number>();
          for (const paragraph of card.original) {
            if (paragraph.page !== null) pages.add(paragraph.page);
          }
          directPagesByIssue.set(card.issueId, pages);
        }
        cardIndexes.push(allCards.length);
        allCards.push(card);
        emit({ type: "card", card });
      }
      if (longReport) {
        for (let index = 0; index < cards.length; index += 2) {
          annotationBatches.push({ cards: cards.slice(index, index + 2), start: start + index, issues: batchIssues });
        }
      } else {
        await annotate({ cards, start, issues: batchIssues });
      }
    };
    await pool(batches, 2, batch => judgeBatch(batch));
    // 첫 검토에서 직접 근거가 두 쪽 미만인 쟁점은 긴 PDF의 다음 후보를 한 번 더 본다.
    const followUps = issues.flatMap(issue => {
      const seen = viewedByIssue.get(issue.issueId);
      if (!seen || !c.issueIds.includes(issue.issueId) || (directPagesByIssue.get(issue.issueId)?.size ?? 0) >= 2) return [];
      const next = expandedSelectionBatch(doc, ranked.get(issue.issueId) ?? [], issue, seen);
      return next ? [next] : [];
    });
    await pool(followUps, 2, async batch => {
      if (token.abandoned || documentDeadline - Date.now() < 30_000) return;
      const signal = AbortSignal.any([documentCfg.signal ?? stopSignal, AbortSignal.timeout(25_000)]);
      emit({ type: "log", message: `${doc.docId}: 쟁점 ${batch.issues[0].issueId} · ${batch.shown.length}문단 추가 검토` });
      await judgeBatch(batch, { ...documentCfg, signal }, true);
    });
    // 타당성이 높은 카드부터 채운다 — 문서 시간이 끊겨도 핵심 근거가 빈 채로 남지 않게
    const topPct = (batch: (typeof annotationBatches)[number]) => Math.max(...batch.cards.map(card => card.pct));
    annotationBatches.sort((a, b) => topPct(b) - topPct(a));
    await pool(annotationBatches, 2, annotate);
    if (token.abandoned) return false;
    if (viewed.size === 0) return fail("select", selectionFailure);
    if (catalogue) {
      // Give an already running lookup a short chance to finish without delaying collection.
      await Promise.race([catalogue, new Promise<void>(resolve => setTimeout(resolve, 250))]);
    }
    if (token.abandoned) return false;
    const meta = finish();
    if (opts.archiveDocument && cardIndexes.length && docVectors) {
      opts.archiveDocument({ ...doc, meta }, docVectors, ranked, plan.countryEn);
    }
    return true;
  }

  /** 문서 하나의 예외가 전체 조사를 멈추지 않게: 그 문서만 실패로 기록한다 */
  async function safeProcess(c: Candidate): Promise<boolean> {
    if (stopSignal.aborted) return false;
    const token: DocumentProgress = { abandoned: false };
    const documentStop = new AbortController();
    const documentCfg = { ...cfg, signal: AbortSignal.any([stopSignal, documentStop.signal]) };
    try {
      const now = Date.now();
      const timeout = Math.min(PER_DOC_MS, Math.max(1_000, opts.deadline - now));
      return await withTimeout(processOne(c, token, documentCfg, now + timeout), timeout, stopSignal);
    } catch (e) {
      token.abandoned = true;
      const msg = e instanceof Error ? e.message : "";
      const reason = msg === "doc_timeout" ? "문서 처리 시간 초과" : msg === "cancelled" || stopSignal.aborted ? "시간 예산 종료로 중단" : "처리 중 오류";
      if (!token.finishPartial?.()) {
        pushRow({ url: c.url, title: c.title, issueIds: c.issueIds, seriesId: c.seriesId, docId: null, level: { kind: "failed", stage: "collect", reason } });
      }
      return false;
    } finally {
      documentStop.abort();
    }
  }

  /**
   * 번역·설명이 빈 채 남은 카드를 조사 끝에 한 번 더 채운다.
   * 긴 보고서는 문서 시간(PER_DOC_MS)을 문단 선별에 다 쓰면 번역 요청이 아예 나가지 않고,
   * 한 번 쓴 번역이 검사에서 떨어지기도 한다. 문서별 시간과 무관하게 남은 전체 시간으로 다시 시도한다.
   * 카드마다 따로 요청해 하나가 실패해도 나머지에 영향이 없게 하고, 타당성이 높은 카드부터 채운다.
   */
  async function fillAnnotations(cards: EvidenceCard[]) {
    const repair = deps.repairAnnotations;
    if (!repair) return;
    for (let round = 0; round < ANNOTATION_ROUNDS; round += 1) {
      const pending = cards.flatMap((card, index) => card.annotationReview ? [index] : [])
        .sort((a, b) => cards[b].pct - cards[a].pct);
      if (!pending.length || stopSignal.aborted || opts.deadline - Date.now() < ANNOTATION_MIN_MS) return;
      if (round === 0) emit({ type: "log", message: `번역·설명이 빈 근거 ${pending.length}건을 다시 채우는 중이에요` });
      await pool(pending, ANNOTATION_CONCURRENCY, async (index) => {
        if (stopSignal.aborted || opts.deadline - Date.now() < ANNOTATION_MIN_MS) return;
        const card = cards[index];
        const [update] = await repair(cfg, [card], issues, publicCopies.has(card.sha256)).catch(() => []);
        if (!update || stopSignal.aborted) return;
        cards[index] = update;
        const { id, sha256, translation, relevance, limits, purpose, annotationReview, highlight } = update;
        emit({ type: "card_annotations", id, sha256, annotations: { translation, relevance, limits, purpose, annotationReview, highlight } });
      });
    }
  }

  emit({ type: "stage", stage: "collect", issueId: null, status: "start" });
  const collectStarted = Date.now();
  const queue = [...chosen];
  const timeLeft = () => opts.deadline - Date.now();
  await pool(queue, opts.concurrency, async (c) => {
    if (timeLeft() < 45_000) {
      pushRow({ url: c.url, title: c.title, issueIds: c.issueIds, seriesId: c.seriesId, docId: null, level: { kind: "failed", stage: "collect", reason: "시간 예산 초과로 건너뜀" } });
      return;
    }
    let ok = await safeProcess(c);
    // 실패하면 같은 쟁점의 예비 후보로 대체한다
    while (!ok && timeLeft() > 60_000) {
      const idx = reserve.findIndex((r) => r.issueIds.some((id) => c.issueIds.includes(id)));
      if (idx === -1) break;
      const [alt] = reserve.splice(idx, 1);
      ok = await safeProcess(alt);
    }
  });
  emit({
    type: "stage",
    stage: "collect",
    issueId: null,
    status: "done",
    detail: `수집·선별 ${collected}건 · ${Math.round((Date.now() - collectStarted) / 1000)}초`,
  });

  // 3.I4 중복 제거(게재본) → 쟁점별 뒷받침
  const final = dedupeAcrossDocs(allCards);
  await fillAnnotations(final);
  const support = plan.issues.map((i) => ({
    issueId: i.issueId,
    ...issueSupport(
      i.issueId,
      final.map((c) => ({
        issueId: c.issueId,
        pct: c.pct,
        stance: c.assessment.stance,
        publisherKey: c.meta.publisher ?? c.docId,
      })),
    ),
  }));
  emit({ type: "support", support });
  emit({ type: "done", cards: final.length, docs: collected, elapsedMs: Date.now() - started, keptIds: final.map((c) => c.id) });
  return final;
}
