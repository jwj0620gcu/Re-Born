import type { Candidate } from "./discover";
import { structured, type LlmConfig } from "./openai";
import type { Paragraph } from "./types";

const IRB = new Set(["irb-cisr.gc.ca", "irb.gc.ca", "www.irb-cisr.gc.ca", "www.irb.gc.ca"]);
const ECOI = new Set(["ecoi.net", "www.ecoi.net"]);
// 공개 IRB 원문에서 확인한 주소. 매 수집 때 실제 문서번호를 다시 대조한다.
const KNOWN_ORIGINALS = new Map([
  ["GHA104685.E", "https://www.irb-cisr.gc.ca/en/country-information/rir/Pages/index.aspx?doc=454978&pls=1&wbdisable=true"],
  ["GHA105550.E", "https://www.irb-cisr.gc.ca/en/country-information/rir/Pages/index.aspx?doc=456543&pls=1"],
]);
const documentNumbers = (text: string) => [...text.toUpperCase().matchAll(/\b[A-Z]{3}\d{3,9}\.[EF]\b/g)].map(m => m[0]);

export interface IrbOriginal {
  url: string;
  number: string;
}

function officialIrbUrl(raw: string): URL | null {
  if (!URL.canParse(raw)) return null;
  const url = new URL(raw);
  return url.protocol === "https:" && !url.port && !url.username && !url.password && IRB.has(url.hostname) ? url : null;
}

function officialPage(raw: string): URL | null {
  const url = officialIrbUrl(raw);
  if (!url || !/^\/(?:en\/country-information|fr\/renseignements-pays)\/rir\/pages\/index\.aspx$/i.test(url.pathname) ||
      !/^\d{1,12}$/.test(url.searchParams.get("doc") ?? "") || url.searchParams.getAll("doc").length !== 1) return null;
  for (const name of [...url.searchParams.keys()]) {
    const values = url.searchParams.getAll(name);
    const supported = (name === "doc") || (values.length === 1 &&
      ((name === "pls" && /^[01]$/.test(values[0])) || (name === "wbdisable" && /^(true|false)$/.test(values[0]))));
    if (!supported) url.searchParams.delete(name);
  }
  url.hash = "";
  return url;
}

export function ecoiIrbNumber(candidate: Candidate): string | null {
  if (!candidate.verified || !URL.canParse(candidate.url)) return null;
  const url = new URL(candidate.url);
  if (!ECOI.has(url.hostname) || !/^\/(?:en\/document|de\/dokument)\/\d+\.html$/.test(url.pathname)) return null;
  const ids = [...new Set(documentNumbers(candidate.title))];
  return ids.length === 1 ? ids[0] : null;
}

export function matchesIrbOriginal(original: IrbOriginal, finalUrl: string, paragraphs: readonly Paragraph[]): boolean {
  const expected = officialPage(original.url);
  const actual = officialPage(finalUrl);
  if (!expected || !actual || actual.searchParams.get("doc") !== expected.searchParams.get("doc")) return false;
  return paragraphs.slice(0, 20).some(paragraph => documentNumbers(paragraph.text).includes(original.number));
}

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["documents"],
  properties: { documents: { type: "array", items: { type: "object", additionalProperties: false,
    required: ["number", "url"], properties: { number: { type: "string" }, url: { type: "string" } },
  } } },
};

export async function findIrbOriginals(cfg: LlmConfig, candidates: readonly Candidate[], deadline: number) {
  const originals = new Map<string, IrbOriginal>();
  const numbers = [...new Set(candidates.flatMap(c => ecoiIrbNumber(c) ?? []))].filter(number => {
    const url = KNOWN_ORIGINALS.get(number);
    if (url) originals.set(number, { url, number });
    return !url;
  }).slice(0, 4);
  const timeoutMs = Math.min(20_000, deadline - Date.now());
  if (!numbers.length || timeoutMs < 4_000 || cfg.signal?.aborted) return originals;
  try {
    const result = await structured(cfg, {
      name: "irb_originals", schema: SCHEMA, webSearch: true, effort: "low", timeoutMs,
      instructions: `Find the original Canadian Immigration and Refugee Board Response to Information Request for each exact document number.
Use web search over irb-cisr.gc.ca and irb.gc.ca, including alternate host names.
Return the original response page (/rir/Pages/index.aspx?doc=...), with the matching reference appearing on that page.
If the search results show only the official National Documentation Package, follow its entry to the linked response. Skip listings themselves, reprints, pages with a different number, and missing results.`,
      input: JSON.stringify(numbers.map(number => ({ number, search: `"${number}" (site:irb-cisr.gc.ca OR site:irb.gc.ca)` }))),
      parse: value => {
        if (!value || typeof value !== "object" || !("documents" in value) || !Array.isArray(value.documents)) return null;
        return value.documents.filter((row): row is IrbOriginal => row && typeof row === "object" &&
          typeof row.url === "string" && typeof row.number === "string");
      },
    });
    const observed = new Set(result.sources.flatMap(source => officialPage(source.url)?.href ?? []));
    const foundCatalog = result.sources.some(source => {
      const url = officialIrbUrl(source.url);
      return !!url && /\/(?:ndp|cnd)\/pages\/index\.aspx$/i.test(url.pathname);
    });
    for (const match of result.value) {
      const number = match.number.toUpperCase().trim();
      const url = officialPage(match.url)?.href;
      if (!numbers.includes(number) || !url || (!foundCatalog && !observed.has(url))) continue;
      const previous = originals.get(number);
      if (!previous || (!observed.has(previous.url) && observed.has(url))) originals.set(number, { url, number });
    }
  } catch {
    // 원 발행처를 확인하지 못하면 기존 게재본 후보를 그대로 둔다.
  }
  return originals;
}
