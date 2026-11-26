/**
 * 문서 창고 (지속형 RAG) — 조사 서버 전용.
 *
 * 쌓기: 근거 카드가 나온 공개 COI 문서의 정보와, 쟁점 검색에서 상위에 든 문단·벡터를 Supabase에 넣는다.
 * 찾기: 조사 시작 때 쟁점 벡터로 창고를 검색해 같은 국가의 관련 문서를 수집 후보로 돌려준다.
 *
 * 사건 텍스트·쟁점 문장은 보내지 않는다(쟁점은 벡터로만). 비밀 키가 없으면 아무 일도 하지 않는다.
 */
import policy from "../../collector/policy.json";
import type { Candidate } from "./discover";
import { coveredYearFromUrl, seriesForUrl } from "./sources";
import type { CollectedDoc, Paragraph } from "./types";

export const CORPUS_DIMS = 512;
/** 문서 하나에서 쟁점마다 창고에 넣을 상위 문단 수 */
export const TOP_PER_ISSUE = 60;
/** 한 조사에서 창고가 올릴 수 있는 후보 수. 조사는 이만큼을 수집 상한 안에서 창고 몫으로 둔다 */
export const MAX_CORPUS_CANDIDATES = 10;
/** 이 유사도 미만이면 후보로 올리지 않는다 */
export const MIN_SCORE = 0.45;
/** 쟁점 하나로 창고에서 받아 오는 문서 수(검색 함수의 상한). 같은 보고서의 다른 연도 판을 걸러낼 여유분이다 */
const SEARCH_DEPTH = 20;

export interface StoreConfig {
  url: string;
  key: string;
  model: string;
  search: boolean;
}

/** 창고 설정. 비밀 키나 주소가 없으면 null(창고 끔). 검색은 COI_CORPUS_SEARCH=1일 때만 켠다 */
export function corpusConfig(env: Record<string, string | undefined> = process.env): StoreConfig | null {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SECRET_KEY;
  if (!url || !key) return null;
  return { url, key, model: env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-large", search: env.COI_CORPUS_SEARCH === "1" };
}

/** 앞 512차원만 남기고 길이를 1로 다시 맞춘다. text-embedding-3 계열만 이렇게 줄여 쓸 수 있다 */
export function reduceVector(vector: readonly number[]): number[] | null {
  if (vector.length < CORPUS_DIMS) return null;
  const head = vector.slice(0, CORPUS_DIMS);
  const norm = Math.sqrt(head.reduce((sum, v) => sum + v * v, 0));
  if (!Number.isFinite(norm) || norm === 0) return null;
  return head.map((v) => v / norm);
}

export const vectorText = (vector: readonly number[]) => `[${vector.map((v) => v.toFixed(5)).join(",")}]`;

const reducible = (model: string) => /^text-embedding-3-/.test(model);

/** 문서 창고와 번역 기록에 적용되는 출처별 저장 조건을 확인한다. */
export function archivable(finalUrl: string, target: "corpus" | "translation" = "corpus"): boolean {
  let host: string;
  try {
    host = new URL(finalUrl).hostname;
  } catch {
    return false;
  }
  const exclusions = target === "translation" ? policy.discoveryOnly : policy.corpusStorageExclusions;
  return !exclusions.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/** 쟁점별 순위에서 상위 문단만 고른다 */
export function pickParagraphs(ranked: ReadonlyMap<string, readonly { paraId: number }[]>, perIssue = TOP_PER_ISSUE): Set<number> {
  const ids = new Set<number>();
  for (const list of ranked.values()) for (const hit of list.slice(0, perIssue)) ids.add(hit.paraId);
  return ids;
}

export async function rpc(cfg: StoreConfig, name: string, body: unknown, signal: AbortSignal): Promise<unknown> {
  const res = await fetch(`${cfg.url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(`corpus_${name}_${res.status}`);
  return res.json();
}

export interface DocVectors {
  paraIds: readonly number[];
  vectors: readonly (readonly number[])[];
}

/** 창고에 한 번에 보내는 문단 수. 문단마다 벡터 글자가 4KB쯤이라 요청이 커지지 않게 나눈다 */
const ARCHIVE_BATCH = 150;

/**
 * 근거가 나온 문서 하나를 창고에 넣는다. 넣은 새 문단 수를 돌려준다(넣지 않았으면 0).
 * 실패해도 조사에는 영향을 주지 않도록 부르는 쪽에서 예외를 삼킨다.
 */
export async function archiveDocument(
  doc: CollectedDoc,
  vectors: DocVectors,
  ranked: ReadonlyMap<string, readonly { paraId: number }[]>,
  countryEn: string,
  cfg: StoreConfig | null = corpusConfig(),
  signal: AbortSignal = AbortSignal.timeout(20_000),
): Promise<number> {
  return archiveParagraphs(doc, vectors, pickParagraphs(ranked), countryEn, cfg, signal);
}

/**
 * 고른 문단(wanted)과 그 벡터를 창고에 넣는다. 미리 채우기는 문서의 모든 검색 대상 문단을 넘긴다.
 * 여러 번에 나눠 보내면 본 횟수(seen_count)는 보낸 횟수만큼 늘어난다.
 */
export async function archiveParagraphs(
  doc: CollectedDoc,
  vectors: DocVectors,
  wanted: ReadonlySet<number>,
  countryEn: string,
  cfg: StoreConfig | null = corpusConfig(),
  signal: AbortSignal = AbortSignal.timeout(20_000),
): Promise<number> {
  if (!cfg || !reducible(cfg.model) || !archivable(doc.finalUrl) || !countryEn) return 0;
  const byId = new Map<number, Paragraph>(doc.paragraphs.map((p) => [p.paraId, p]));
  const paragraphs = vectors.paraIds.flatMap((paraId, k) => {
    const paragraph = byId.get(paraId);
    const reduced = wanted.has(paraId) ? reduceVector(vectors.vectors[k] ?? []) : null;
    if (!paragraph || !reduced) return [];
    return [{ para_id: paraId, page: paragraph.page, page_end: paragraph.pageEnd, text: paragraph.text, embedding: vectorText(reduced) }];
  });
  if (paragraphs.length === 0) return 0;
  const info = {
    sha256: doc.sha256, url: doc.url, final_url: doc.finalUrl, kind: doc.kind, bytes: doc.bytes, pages: doc.pages,
    publisher: doc.meta.publisher, title: doc.meta.title, published: doc.meta.published, coverage: doc.meta.coverage,
    series_id: doc.seriesId, collection_method: doc.collectionMethod ?? null,
    countries: [countryEn], paragraph_count: doc.paragraphs.length, embedding_model: cfg.model,
  };
  let total = 0;
  for (let start = 0; start < paragraphs.length; start += ARCHIVE_BATCH) {
    const added = await rpc(cfg, "archive_coi_document", { doc: info, paragraphs: paragraphs.slice(start, start + ARCHIVE_BATCH) }, signal);
    if (typeof added === "number") total += added;
  }
  return total;
}

/** 창고에 이미 들어 있는 이 문서의 문단 수 (없으면 0) */
export async function storedParagraphs(cfg: StoreConfig, sha256: string, signal: AbortSignal = AbortSignal.timeout(10_000)): Promise<number> {
  const res = await fetch(`${cfg.url}/rest/v1/coi_paragraphs?sha256=eq.${sha256}&select=para_id`, {
    method: "HEAD",
    headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, Prefer: "count=exact" },
    signal,
  });
  if (!res.ok) throw new Error(`corpus_count_${res.status}`);
  const count = Number((res.headers.get("content-range") ?? "").split("/")[1]);
  return Number.isFinite(count) ? count : 0;
}

/** A date for the exact original bytes, independent of corpus candidate search. */
export async function corpusPublication(
  cfg: StoreConfig,
  sha256: string,
  signal: AbortSignal,
): Promise<string | null> {
  if (!/^[a-f0-9]{64}$/.test(sha256)) return null;
  const query = new URLSearchParams({ sha256: `eq.${sha256}`, select: "published", limit: "1" });
  const response = await fetch(`${cfg.url}/rest/v1/coi_documents?${query}`, {
    headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}` },
    signal: AbortSignal.any([signal, AbortSignal.timeout(1_500)]),
  });
  if (!response.ok) return null;
  const rows: unknown = await response.json();
  const row: unknown = Array.isArray(rows) ? rows[0] : null;
  if (!row || typeof row !== "object" || !("published" in row)) return null;
  return typeof row.published === "string" && row.published.trim() ? row.published : null;
}

interface Match {
  final_url: string;
  title: string | null;
  series_id: string | null;
  score: number;
  storedPublication?: Candidate["storedPublication"];
}

function parseMatches(v: unknown): Match[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((row) => {
    if (typeof row !== "object" || row === null) return [];
    const r = row as Record<string, unknown>;
    if (typeof r.final_url !== "string" || typeof r.score !== "number") return [];
    const storedPublication = typeof r.sha256 === "string" && typeof r.published === "string"
      ? { sha256: r.sha256, published: r.published } : undefined;
    return [{
      final_url: r.final_url, title: typeof r.title === "string" ? r.title : null,
      series_id: typeof r.series_id === "string" ? r.series_id : null, score: r.score, storedPublication,
    }];
  });
}

/**
 * 한 쟁점의 검색 결과(점수 높은 순)에서 겹치는 것을 걷어낸다.
 * - 연례 보고서는 해마다 내용이 비슷해 여러 연도 판이 한꺼번에 걸린다. 조사 계획이 고른 연도(targetYears)를
 *   다루는 판만 남기고, 그 연도 판이 창고에 없으면 가장 가까운 연도 판으로 대신한다.
 * - 같은 문서가 다른 주소로 여러 번 들어 있으면 하나만 남긴다.
 */
export function dropOverlaps<T extends { final_url: string; title: string | null; series_id: string | null }>(
  rows: readonly T[],
  targetYears: readonly number[],
): T[] {
  const yearOf = (row: T) => coveredYearFromUrl(row.final_url, row.title ?? "");
  const seriesOf = (row: T) => seriesForUrl(row.final_url)?.id ?? row.series_id ?? "";
  // 시리즈마다 있는 연도를 모으고, 기준 연도 하나에 가장 가까운 판(같은 거리면 최신) 하나씩을 고른다. 기준 연도가 없으면 최신 판
  const available = new Map<string, number[]>();
  for (const row of rows) {
    const year = yearOf(row);
    if (year !== null) available.set(seriesOf(row), [...(available.get(seriesOf(row)) ?? []), year]);
  }
  const wanted = new Map([...available].map(([series, years]) => {
    const closest = (target: number) => years.reduce((best, y) => Math.abs(y - target) < Math.abs(best - target) || (Math.abs(y - target) === Math.abs(best - target) && y > best) ? y : best);
    return [series, new Set(targetYears.length > 0 ? targetYears.map(closest) : [Math.max(...years)])] as const;
  }));
  const seen = new Set<string>();
  return rows.filter((row) => {
    const year = yearOf(row);
    if (year !== null && !wanted.get(seriesOf(row))?.has(year)) return false;
    const key = row.title ? `${seriesOf(row)}|${year ?? ""}|${row.title.trim().toLowerCase()}` : row.final_url;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * 쟁점 벡터로 창고를 검색해 수집 후보를 만든다. 후보는 평소처럼 원 주소에서 다시 받아 확인한다 —
 * 창고의 문단을 근거로 바로 쓰지 않는다.
 */
export async function corpusCandidates(
  issueVectors: ReadonlyMap<string, readonly number[]>,
  countryEn: string,
  cfg: StoreConfig | null = corpusConfig(),
  signal: AbortSignal = AbortSignal.timeout(8_000),
  targetYears: readonly number[] = [],
): Promise<Candidate[]> {
  if (!cfg || !cfg.search || !reducible(cfg.model) || !countryEn) return [];
  const byUrl = new Map<string, Candidate & { score: number }>();
  await Promise.all([...issueVectors].map(async ([issueId, vector]) => {
    const reduced = reduceVector(vector);
    if (!reduced) return;
    const rows = dropOverlaps(parseMatches(await rpc(cfg, "match_coi_documents", {
      query: vectorText(reduced), country: countryEn, match_count: SEARCH_DEPTH, min_score: MIN_SCORE,
    }, signal)), targetYears).slice(0, MAX_CORPUS_CANDIDATES);
    for (const row of rows) {
      if (!archivable(row.final_url)) continue;
      const found = byUrl.get(row.final_url);
      if (found) {
        if (!found.issueIds.includes(issueId)) found.issueIds.push(issueId);
        found.score = Math.max(found.score, row.score);
      } else {
        byUrl.set(row.final_url, {
          url: row.final_url, title: row.title ?? row.final_url, query: "문서 창고", issueIds: [issueId],
          seriesId: row.series_id, targetCovers: null, verified: true, priority: 0, score: row.score, storedPublication: row.storedPublication,
        });
      }
    }
  }));
  // 쟁점마다 돌아가며 뽑아 한 쟁점이 창고 몫을 다 쓰지 않게 한다
  const all = [...byUrl.values()].sort((a, b) => b.score - a.score);
  const perIssue = [...issueVectors.keys()].map((issueId) => all.filter((c) => c.issueIds.includes(issueId)));
  const picked: (Candidate & { score: number })[] = [];
  for (let rank = 0; picked.length < Math.min(MAX_CORPUS_CANDIDATES, all.length); rank++) {
    for (const list of perIssue) {
      const next = list[rank];
      if (next && !picked.includes(next) && picked.length < MAX_CORPUS_CANDIDATES) picked.push(next);
    }
  }
  return picked.map((candidate) => ({
    url: candidate.url, title: candidate.title, query: candidate.query, issueIds: candidate.issueIds,
    seriesId: candidate.seriesId, targetCovers: candidate.targetCovers, verified: candidate.verified, priority: candidate.priority,
    ...(candidate.storedPublication ? { storedPublication: candidate.storedPublication } : {}),
  }));
}
