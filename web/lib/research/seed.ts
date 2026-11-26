/**
 * 문서 창고 미리 채우기 — 로컬 전용.
 *
 * 조사 없이 핵심 기관의 공개 COI 문서를 받아 창고에 넣는다. 문서 목록은 기관의 공개 목록에서 가져오고(AI·웹 검색 없음),
 * 문단 추출과 검색 대상 문단은 조사와 같은 코드를 쓴다. 외부 AI 호출은 문단 임베딩뿐이다.
 */
import { setTimeout as delay } from "node:timers/promises";
import { DomUtils, parseDocument } from "htmlparser2";
import robotsParser from "robots-parser";
import { archiveParagraphs, storedParagraphs, type StoreConfig } from "./corpus";
import { extractParagraphs, looksLikeErrorPage, PdfTooLongError } from "./extract";
import { docIdFor, readCapped, type FetchResult } from "./fetchDoc";
import type { LlmConfig } from "./openai";
import { documentPublication } from "./publication";
import { rankableParagraphs } from "./select";
import { publisherForUrl, seriesForUrl } from "./sources";
import type { CollectedDoc } from "./types";

export interface SeedItem {
  url: string;
  title: string;
  seriesId: string;
  /** 받은 문서에 이 문구가 있어야 한다. 주소를 규칙으로 만든 문서가 맞는 판인지 확인하는 데 쓴다 */
  mustContain?: string;
  /** 같은 문서의 다른 공식 주소. 앞 주소에서 받지 못했거나 맞는 판이 아니면 차례로 시도한다 */
  alternates?: string[];
}

type JsonFetcher = (url: string) => Promise<unknown>;

const GOV_UK = "https://www.gov.uk/api/content";
const CPIN_COLLECTION = `${GOV_UK}/government/collections/country-policy-and-information-notes`;
const GOV_UK_FILES = "assets.publishing.service.gov.uk";

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`list_http_${res.status}`);
  return res.json();
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function records(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter(isRecord) : [];
}

/** 영국 내무부가 국가별 CPIN을 내는 국가 이름 목록 */
export async function cpinCountries(getJson: JsonFetcher = fetchJson): Promise<string[]> {
  return (await cpinPages(getJson)).map((page) => page.country);
}

async function cpinPages(getJson: JsonFetcher): Promise<{ country: string; path: string }[]> {
  const collection = await getJson(CPIN_COLLECTION);
  const links = isRecord(collection) && isRecord(collection.links) ? collection.links : {};
  return records(links.documents).flatMap((doc) => {
    const title = typeof doc.title === "string" ? doc.title : "";
    const path = typeof doc.base_path === "string" ? doc.base_path : "";
    const country = title.split(":", 1)[0].trim();
    return country && title.includes(":") && path.startsWith("/government/publications/") ? [{ country, path }] : [];
  });
}

/** 한 국가의 현행 CPIN PDF 목록. gov.uk 공개 목록에 있는 것만 돌려준다(과거 판은 목록에 없다) */
export async function cpinDocuments(country: string, getJson: JsonFetcher = fetchJson): Promise<SeedItem[]> {
  const wanted = country.trim().toLowerCase();
  const page = (await cpinPages(getJson)).find((p) => p.country.toLowerCase() === wanted);
  if (!page) return [];
  const publication = await getJson(`${GOV_UK}${page.path}`);
  const details = isRecord(publication) && isRecord(publication.details) ? publication.details : {};
  return records(details.attachments).flatMap((file) => {
    const url = typeof file.url === "string" ? file.url : "";
    const title = typeof file.title === "string" ? file.title.trim() : "";
    const pdf = file.content_type === "application/pdf" && URL.canParse(url) && new URL(url).hostname === GOV_UK_FILES;
    return pdf && title ? [{ url, title, seriesId: "uk_cpin" }] : [];
  });
}

const IRB_RIR_URL = "https://www.irb-cisr.gc.ca/en/country-information/rir/Pages/index.aspx";
const IRB_ROBOTS_URL = new URL("/robots.txt", IRB_RIR_URL).href;
const IRB_USER_AGENT = "ReBorn-COI/1.0";
type IrbRequest = (url: string, init?: RequestInit) => Promise<Response>;

/** 목록과 문서가 같은 robots 규칙과 요청 간격을 사용한다. */
export function irbRequest(doFetch: IrbRequest = fetch, wait: (ms: number) => Promise<void> = delay): IrbRequest {
  let rulesPromise: Promise<ReturnType<typeof robotsParser>> | undefined;
  let previous = Promise.resolve();
  async function readRules() {
    const res = await doFetch(IRB_ROBOTS_URL, {
      redirect: "error", headers: { "User-Agent": IRB_USER_AGENT }, signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 404 || res.status === 410) return robotsParser(IRB_ROBOTS_URL, "");
    if (!res.ok) throw new Error(`irb_robots_http_${res.status}`);
    const bytes = await readCapped(res, 512_000);
    const text = bytes && new TextDecoder().decode(bytes);
    if (!/^text\/plain(?:;|$)/i.test(res.headers.get("content-type") ?? "") || text === null || /^\s*</.test(text)) {
      throw new Error("irb_robots_invalid");
    }
    return robotsParser(IRB_ROBOTS_URL, text);
  }
  return (url, init) => {
    const request = previous.then(async () => {
      if (!url.startsWith(IRB_RIR_URL) || !/^(?:\?doc=\d+)?$/.test(url.slice(IRB_RIR_URL.length))) {
        throw new Error("irb_unexpected_url");
      }
      const rules = await (rulesPromise ??= readRules());
      if (rules.isAllowed(url, IRB_USER_AGENT) !== true) throw new Error("irb_robots_denied");
      await wait(Math.max(2, rules.getCrawlDelay(IRB_USER_AGENT) ?? 0) * 1000);
      const headers = new Headers(init?.headers);
      headers.set("User-Agent", IRB_USER_AGENT);
      return doFetch(url, { ...init, headers, redirect: "error", signal: init?.signal ?? AbortSignal.timeout(30_000) });
    });
    previous = request.then(() => undefined, () => undefined);
    return request;
  };
}

/** 현재 IRB 폼이 제공하는 연도 범위 안에서 국가별 영문 RIR을 열거한다. */
export async function irbDocuments(country: string, request: IrbRequest = irbRequest()): Promise<SeedItem[]> {
  async function getPage(body?: URLSearchParams) {
    const response = await request(IRB_RIR_URL, body ? { method: "POST", body } : undefined);
    if (!response.ok) throw new Error(`irb_list_http_${response.status}`);
    const bytes = await readCapped(response, 5_000_000);
    if (!bytes) throw new Error("irb_list_too_large");
    return parseDocument(new TextDecoder().decode(bytes));
  }

  let page = await getPage();
  const formOf = () => DomUtils.findOne((el) => el.name === "form" && el.attribs.id === "aspnetForm", page.children, true);
  const form = formOf();
  const selects = form ? DomUtils.findAll((el) => el.name === "select" && !!el.attribs.name, form.children) : [];
  const countries = selects.find((el) => el.attribs.title === "select country");
  const submit = form && DomUtils.findOne((el) => el.name === "input" && el.attribs.name?.endsWith("$btnSubmit"), form.children, true);
  if (!countries || !submit) throw new Error("irb_list_form_missing");

  const options = (select: typeof countries) => DomUtils.findAll((el) => el.name === "option", select.children);
  const label = (el: typeof countries) => DomUtils.textContent(el).replace(/\s+/g, " ").trim();
  const wanted = country.trim().toLowerCase();
  const selected = options(countries).find((el) => label(el).toLowerCase() === wanted);
  if (!selected?.attribs.value) throw new Error("irb_country_not_found");

  const filters = new URLSearchParams();
  for (const select of selects) {
    const choices = options(select);
    const preferred = select === countries ? selected
      : select.attribs.name.endsWith("$ddlResultsperpage") ? choices.find((el) => el.attribs.value === "100")
      : undefined;
    const option = preferred ?? choices.find((el) => Object.hasOwn(el.attribs, "selected")) ?? choices[0];
    if (option) filters.set(select.attribs.name, option.attribs.value ?? label(option));
  }

  const items = new Map<string, SeedItem>();
  let target: string | undefined;
  for (;;) {
    const currentForm = formOf();
    if (!currentForm) throw new Error("irb_list_form_missing");
    const body = new URLSearchParams(filters);
    for (const el of DomUtils.findAll((el) => el.name === "input" && el.attribs.type === "hidden", currentForm.children)) {
      if (el.attribs.name) body.set(el.attribs.name, el.attribs.value ?? "");
    }
    if (!body.has("__VIEWSTATE")) throw new Error("irb_list_viewstate_missing");
    if (target) {
      body.set("__EVENTTARGET", target);
      body.set("__EVENTARGUMENT", "");
    } else {
      body.set(submit.attribs.name, submit.attribs.value ?? "Submit");
    }
    page = await getPage(body);

    const results = DomUtils.findOne((el) => el.attribs.id === "resultsdiv", page.children, true);
    if (!results) throw new Error("irb_list_results_missing");
    const resultText = label(results);
    if (items.size === 0 && /\b(?:no|0) (?:documents?|results?) (?:were )?found\b/i.test(resultText)) return [];
    const range = resultText.match(/Displaying (\d+)\s*[-–]\s*(\d+) of (\d+) documents? found/i);
    if (!range) throw new Error("irb_list_result_count_missing");
    const [, start, end, total] = range.map(Number);
    if (start !== items.size + 1 || end < start || end > total) throw new Error("irb_list_pagination_invalid");

    for (const row of DomUtils.findAll((el) => el.name === "p", results.children)) {
      const anchor = DomUtils.findOne((el) => el.name === "a" && !!el.attribs.href, row.children, true);
      if (!anchor || !URL.canParse(anchor.attribs.href, IRB_RIR_URL)) continue;
      const link = new URL(anchor.attribs.href, IRB_RIR_URL);
      if (link.origin + link.pathname !== IRB_RIR_URL) continue;
      const ids = link.searchParams.getAll("doc");
      if (ids.length !== 1 || !/^\d+$/.test(ids[0])) continue;
      const heading = DomUtils.findOne((el) => el.name === "span", row.children, true);
      const title = heading && label(heading);
      const code = label(anchor);
      if (!title || !code) throw new Error("irb_list_document_metadata_missing");
      const url = `${IRB_RIR_URL}?doc=${ids[0]}`;
      items.set(url, { url, title, seriesId: "irb_rir", mustContain: code });
    }
    if (items.size !== end) throw new Error("irb_list_result_count_mismatch");
    if (end === total) return [...items.values()];
    const next = DomUtils.findOne((el) => el.name === "a" && /^Next\s*>/i.test(label(el)), results.children, true);
    target = next?.attribs.href?.match(/WebForm_PostBackOptions\(["']([^"']+)["']/)?.[1];
    if (!target) throw new Error("irb_list_next_page_missing");
  }
}

const USDOS_REPORTS = [
  { seriesId: "usdos_hr", name: "Country Reports on Human Rights Practices", path: "country-reports-on-human-rights-practices" },
  { seriesId: "usdos_irf", name: "Report on International Religious Freedom", path: "report-on-international-religious-freedom" },
] as const;

/**
 * 미 국무부 인권보고서·종교자유보고서의 국가별 쪽 주소를 연도마다 만든다. 주소는 규칙으로 만든 것이라
 * 그 판이 없을 수 있다 — 받은 쪽에 보고서 이름과 연도가 없으면 넣지 않는다(mustContain).
 */
export function usdosDocuments(country: string, years: readonly number[], pathName = country): SeedItem[] {
  // state.gov 주소의 국가 이름이 조사가 쓰는 국가명과 다르면 pathName으로 따로 준다(예: Myanmar → burma)
  const slug = pathName.trim().toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
  if (!slug) return [];
  // 일부 판은 www에서 내려가고 이전 행정부 보관 주소에만 남아 있다
  return years.flatMap((year) => USDOS_REPORTS.map((report) => ({
    url: `https://www.state.gov/reports/${year}-${report.path}/${slug}/`,
    alternates: ["2021-2025", "2017-2021"].map((host) => `https://${host}.state.gov/reports/${year}-${report.path}/${slug}/`),
    title: `${year} ${report.name}: ${country.trim()}`,
    seriesId: report.seriesId,
    mustContain: `${year} ${report.name}`,
  })));
}

export type SeedResult =
  | { ok: true; url: string; title: string; paragraphs: number; searchable: number; added: number; skipped: boolean }
  | { ok: false; url: string; title: string; reason: string };

export interface SeedDeps {
  fetchDocument: (url: string, verified: boolean) => Promise<FetchResult>;
  embed: (cfg: LlmConfig, texts: readonly string[]) => Promise<number[][]>;
  stored: typeof storedParagraphs;
  archive: typeof archiveParagraphs;
}

export interface SeedOptions {
  country: string;
  /** true면 받아서 문단만 세고, 임베딩·저장은 하지 않는다 */
  dryRun: boolean;
  maxPdfPages: number;
}

/** 문서 하나를 받아 검색 대상 문단 전부를 창고에 넣는다. 이미 다 들어 있으면 임베딩 없이 건너뛴다 */
export async function seedDocument(
  item: SeedItem,
  llm: LlmConfig | null,
  store: StoreConfig | null,
  opts: SeedOptions,
  deps: SeedDeps,
): Promise<SeedResult> {
  const fail = (reason: string): SeedResult => ({ ok: false, url: item.url, title: item.title, reason });
  const [next, ...rest] = [item.url, ...(item.alternates ?? [])];
  const retry = (reason: string) => rest.length > 0
    ? seedDocument({ ...item, url: rest[0], alternates: rest.slice(1) }, llm, store, opts, deps)
    : fail(reason);
  const got = await deps.fetchDocument(next, true);
  if (!got.ok) return retry(got.reason);
  let extracted;
  try {
    extracted = await extractParagraphs(got.bytes, got.kind, opts.maxPdfPages, undefined, got.finalUrl);
  } catch (e) {
    return fail(e instanceof PdfTooLongError ? `PDF ${e.pages}쪽 — 상한 ${opts.maxPdfPages}쪽 초과` : "본문 추출 실패");
  }
  const { paragraphs, pages } = extracted;
  if (item.mustContain && !new TextDecoder("utf-8", { fatal: false }).decode(got.bytes).includes(item.mustContain)) {
    return retry(`이 판이 아님 — "${item.mustContain}" 문구 없음`);
  }
  if (paragraphs.length === 0) return fail("본문 없음");
  if (looksLikeErrorPage(paragraphs)) return fail("오류·차단 페이지로 보임");

  const doc: CollectedDoc = {
    docId: docIdFor(got.finalUrl),
    url: next,
    finalUrl: got.finalUrl,
    kind: got.kind,
    sha256: got.sha256,
    bytes: got.bytes.byteLength,
    accessedAt: got.accessedAt,
    collectionMethod: got.collectionMethod,
    pages,
    paragraphs,
    meta: {
      publisher: got.cataloguePublisher ?? publisherForUrl(got.finalUrl), title: item.title, coverage: null,
      published: documentPublication({
        ...got, paragraphs, title: item.title,
        officialAttachmentTitle: item.seriesId === "uk_cpin" && got.finalUrl === next ? item.title : undefined,
      }) ?? got.cataloguePublished ?? null,
    },
    seriesId: seriesForUrl(got.finalUrl)?.id ?? item.seriesId,
  };
  const searchable = rankableParagraphs(doc);
  const done = (added: number, skipped: boolean): SeedResult => ({
    ok: true, url: item.url, title: item.title, paragraphs: paragraphs.length, searchable: searchable.length, added, skipped,
  });
  if (searchable.length === 0) return fail("검색 대상 문단 없음");
  if (opts.dryRun) return done(0, true);
  if (!llm || !store) return fail("OpenAI 키 또는 창고 설정 없음");

  if ((await deps.stored(store, doc.sha256)) >= searchable.length) return done(0, true);
  const vectors = await deps.embed(llm, searchable.map((p) => p.text));
  const paraIds = searchable.map((p) => p.paraId);
  const added = await deps.archive(doc, { paraIds, vectors }, new Set(paraIds), opts.country, store, AbortSignal.timeout(120_000));
  return done(added, false);
}
