import { DomUtils, parseDocument } from "htmlparser2";
import { courtDate, NAMED_CALENDAR_DATE } from "./courtDate";
import { htmlPublished, htmlTitle } from "./extract";
import { plausiblePublicationYear } from "./sources";
import type { DocKind, Paragraph } from "./types";

// Official Department of State edition release notices, 2016–2024.
const STATE_RELEASES: Record<string, Record<string, string>> = {
  // https://2021-2025.state.gov/reports-bureau-of-democracy-human-rights-and-labor/country-reports-on-human-rights-practices/
  // https://content.govdelivery.com/accounts/USSTATEBPA/bulletins/3ee0319
  "country-reports-on-human-rights-practices": {
    2016: "2017-03-03", 2017: "2018-04-20", 2018: "2019-03-13", 2019: "2020-03-11",
    2020: "2021-03-30", 2021: "2022-04-12", 2022: "2023-03-20", 2023: "2024-04-22", 2024: "2025-08-12",
  },
  // https://2021-2025.state.gov/reports-bureau-of-democracy-human-rights-and-labor/report-to-congress-on-international-religious-freedom/
  "report-on-international-religious-freedom": {
    2016: "2017-08-15", 2017: "2018-05-29", 2018: "2019-06-21", 2019: "2020-06-10",
    2020: "2021-05-12", 2021: "2022-06-02", 2022: "2023-05-15", 2023: "2024-06-26",
  },
};

// Official launch notices for the English report editions and their country chapters.
const WORLD_REPORT_RELEASES: Readonly<Record<string, string>> = {
  2019: "2019-01-17", // https://media.hrw.org/story/en/1481/world-report-2019-reversing-autocrats-attacks-on-rights
  2020: "2020-01-14", // https://www.hrw.org/news/2020/01/14/chinese-government-poses-global-threat-human-rights
  2021: "2021-01-13", // https://www.hrw.org/news/2021/01/13/biden-should-cement-rights-us-policy
  2022: "2022-01-13", // https://www.hrw.org/the-day-in-human-rights/2022/01/13
  2023: "2023-01-12", // https://www.hrw.org/news/2023/01/12/new-model-global-leadership-human-rights
  2024: "2024-01-11", // https://www.hrw.org/tag/world-report-2024-news-releases
  2025: "2025-01-16", // https://www.hrw.org/tag/world-report-2025-news-releases
  2026: "2026-02-04", // https://www.hrw.org/world-report/2026/stream
};

const FREEDOM_REPORT_RELEASES: Readonly<Record<string, string>> = {
  2019: "2019-02-04", // https://freedomhouse.org/article/new-report-freedom-world-2019-featuring-special-release-united-states
  2020: "2020-03-04", // https://freedomhouse.org/id/node/2122
  2021: "2021-03-03", // https://freedomhouse.org/article/new-report-global-decline-democracy-has-accelerated
  2022: "2022-02-24", // https://freedomhouse.org/article/new-report-authoritarian-rule-challenging-democracy-dominant-global-model
  2023: "2023-03-09", // https://freedomhouse.org/sr/node/5945
  2024: "2024-02-29", // https://freedomhouse.org/article/new-report-election-manipulation-and-armed-conflict-drove-18th-consecutive-year-decline
  2025: "2025-02-26", // https://freedomhouse.org/event/launch-event-freedom-world-2025
  2026: "2026-03-19", // https://freedomhouse.org/article/new-report-global-freedom-declined-20th-consecutive-year-2025
};

function annualChapterRelease(url: URL): string | null {
  const host = url.hostname.replace(/^www\./, "");
  if (host === "hrw.org") {
    const edition = url.pathname.match(/^\/world-report\/(\d{4})\/country-chapters\/[a-z0-9-]+\/?$/)?.[1];
    return edition ? WORLD_REPORT_RELEASES[edition] ?? null : null;
  }
  if (host === "freedomhouse.org") {
    const edition = url.pathname.match(/^\/country\/[a-z0-9-]+\/freedom-world\/(\d{4})\/?$/)?.[1];
    return edition ? FREEDOM_REPORT_RELEASES[edition] ?? null : null;
  }
  return null;
}

const DATE_VALUE = `(?:\\d{4}(?:-\\d{2}(?:-\\d{2})?)?|${NAMED_CALENDAR_DATE})`;

function isoDate(year: string, month?: string | number, day?: string): string | null {
  const now = new Date();
  if (Number(year) < 1900 || Number(year) > now.getUTCFullYear()) return null;
  if (month === undefined) return year;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, day ? Number(day) : 1));
  if (date.getUTCMonth() + 1 !== Number(month) || (day && date.getUTCDate() !== Number(day)) || date > now) return null;
  return date.toISOString().slice(0, day ? 10 : 7);
}

export function normalizePublicationDate(value: string): string | null {
  const date = courtDate(value.replace(/\s+/g, " ").trim());
  const parts = date.match(/^(\d{4})\.(?: (\d{1,2})\.(?: (\d{1,2})\.)?)?$/);
  return parts ? isoDate(parts[1], parts[2], parts[3]) : null;
}

function uniqueDate(values: readonly (string | null)[]): string | null {
  const dates = [...new Set(values.filter((value): value is string => !!value))];
  return dates.length === 1 ? dates[0] : null;
}

function stateRelease(url: URL, kind: DocKind): string | null {
  if (!/^(?:www|\d{4}-\d{4})\.state\.gov$/.test(url.hostname)) return null;
  const chapter = url.pathname.match(/^\/reports\/(\d{4})-(country-reports-on-human-rights-practices|report-on-international-religious-freedom)(?:\/[^/]+)?\/?$/);
  if (chapter) return STATE_RELEASES[chapter[2]]?.[chapter[1]] ?? null;
  if (kind !== "pdf") return null;

  const attachment = url.pathname.match(/^\/wp-content\/uploads\/(\d{4}\/\d{2})\/[a-z0-9-]+-(\d{4})-(human-rights-report|international-religious-freedom-report)\.pdf$/i);
  if (!attachment) return null;
  const [, uploadMonth, edition, reportKind] = attachment;
  const series = reportKind.toLowerCase() === "human-rights-report"
    ? "country-reports-on-human-rights-practices" : "report-on-international-religious-freedom";
  const date = STATE_RELEASES[series]?.[edition];
  return date && date.slice(0, 7).replace("-", "/") === uploadMonth ? date : null;
}

function irbRelease(url: URL, html: string): string | null {
  if (url.searchParams.getAll("doc").length !== 1 || !/^\d+$/.test(url.searchParams.get("doc") ?? "")) return null;
  const page = parseDocument(html);
  const source = DomUtils.findOne((el) => el.attribs.id?.endsWith("_pnlSingleDocument") === true, page.children);
  const header = source?.children.filter(DomUtils.isTag).filter((el) => el.name === "div").slice(0, 2);
  if (header?.length !== 2 || !/^[A-Z]{3}\d{5,9}\.(?:E|F|EF|FE)$/i.test(DomUtils.textContent(header[1]).trim())) return null;
  return normalizePublicationDate(DomUtils.textContent(header[0]));
}

export interface CatalogueMetadata {
  published: string | null;
  publisher: string | null;
}

/** 발행일과 발행처를 개별 기록의 메타데이터에서만 읽는다. */
export function catalogueMetadata(url: URL, html: string): CatalogueMetadata | null {
  const ecoiId = url.hostname === "www.ecoi.net"
    ? url.pathname.match(/^\/(?:en\/document|de\/dokument)\/(\d+)\.html$/)?.[1] : null;
  const unhcr = url.hostname === "data.unhcr.org" && /^\/en\/documents\/details\/\d+$/.test(url.pathname);
  if (!ecoiId && !unhcr) return null;
  const page = parseDocument(html);
  const record = ecoiId && DomUtils.findOne(el => el.attribs["data-ecoi-id"] === ecoiId &&
    el.attribs.class?.split(/\s+/).includes("document-metadata"), page.children);
  if (ecoiId && !record) return null;
  const fields = DomUtils.findAll(el => el.name === (unhcr ? "th" : "dt"), record ? record.children : page.children);
  const values = (label: RegExp) => fields.flatMap(field => {
    if (!label.test(DomUtils.textContent(field).trim().replace(/:$/, ""))) return [];
    const value = DomUtils.nextElementSibling(field);
    if (value?.name !== (unhcr ? "td" : "dd")) return [];
    // Older ecoi records can leave definition elements unclosed.
    const parts = value.children.filter(part => DomUtils.isText(part) || (DomUtils.isTag(part) && ["a", "span", "small"].includes(part.name)));
    return [parts.map(DomUtils.textContent).join(" ").replace(/\s+/g, " ").trim()];
  });
  const published = uniqueDate(values(unhcr ? /^Publish Date$/i : /^(?:Published|Veröffentlicht)$/i)
    .map(text => normalizePublicationDate(text.replace(/\s+\([^)]* ago\)$/, ""))));
  const authors = ecoiId ? [...new Set(values(/^(?:Source|Quelle)$/i)
    .map(text => text.replace(/\s*\(Author\)$/i, "").trim()).filter(Boolean))] : [];
  const publisher = authors.length === 1 ? authors[0] : null;
  return published || publisher ? { published, publisher } : null;
}

export function cataloguePublication(url: URL, html: string): string | null {
  return catalogueMetadata(url, html)?.published ?? null;
}

export function articlePublisher(html: string): string | null {
  const page = parseDocument(html);
  const head = DomUtils.findOne(tag => tag.name === "head", page.children);
  if (!head) return null;
  const fields = DomUtils.findAll(tag => tag.name === "meta" && !!tag.attribs.content, head.children);
  if (!fields.some(tag => tag.attribs.property === "og:type" && tag.attribs.content.toLowerCase() === "article")) return null;
  const names = [...new Set(fields.filter(tag => tag.attribs.property === "og:site_name")
    .map(tag => tag.attribs.content.replace(/\s+/g, " ").trim()).filter(Boolean))];
  return names.length === 1 && names[0].length <= 200 ? names[0] : null;
}

const PUBLICATION_LABEL = "(?:date of publication|publication date|first published|published(?: online)?)(?: on| in)?";
const LABELLED_DATE = new RegExp(`^${PUBLICATION_LABEL}[ :]*\\s*(${DATE_VALUE})$`, "gim");

export function labelledPublication(text: string): string | null {
  return uniqueDate([...text.matchAll(LABELLED_DATE)].map((match) => normalizePublicationDate(match[1])));
}

function headingText(paragraphs: readonly Paragraph[]): string {
  return paragraphs.map((p) => p.text.trim().replace(/\s+/g, " ")).join("\n");
}

function officialTitleDate(title?: string): string | null {
  const match = title?.match(new RegExp(`,\\s*(${NAMED_CALENDAR_DATE})\\s*(?:\\(accessible\\))?$`, "i"));
  return match ? normalizePublicationDate(match[1]) : null;
}

function govUkPublication(url: URL, html: string): string | null {
  if (url.hostname !== "www.gov.uk" || !/^\/government\/publications\/[^/]+-country-policy-and-information-notes\/[^/]+/.test(url.pathname)) return null;
  const page = parseDocument(html);
  const heading = DomUtils.findOne((el) => el.name === "h1", page.children);
  return heading ? officialTitleDate(DomUtils.textContent(heading).trim()) : null;
}

function pdfPublication(url: URL, paragraphs: readonly Paragraph[], title?: string | null): string | null {
  const front = paragraphs.filter(p => p.page === 1);
  const cover = headingText(front);
  const dates: (string | null)[] = [];
  const following = (prefix: string) => [...cover.matchAll(new RegExp(`${prefix}(?:[ \t]*:[ \t]*|\\s+)(${DATE_VALUE})(?![\\d-])`, "gi"))]
    .map(match => normalizePublicationDate(match[1]));
  if (url.hostname === "coi.euaa.europa.eu") dates.push(...following("\\bDate of completion"));
  if (url.hostname === "digitallibrary.un.org") dates.push(...following("\\bDistr\\.: General[^\\n]{0,90}?"));
  if (/\bcountry (?:policy and information note|information note|medical note|bulletin)\b/i.test(cover)) {
    dates.push(...following("\\bVersion \\d+(?:\\.\\d+)*"));
  }
  if (url.hostname === "www.amnesty.org" && title) {
    const titleKey = title.trim().replace(/\s+/g, " ").toLowerCase();
    const index = front.findIndex(p => p.text.trim().replace(/\s+/g, " ").toLowerCase() === titleKey);
    const next = index >= 0 ? front[index + 1]?.text.trim() : undefined;
    const date = next?.match(new RegExp(`^(${NAMED_CALENDAR_DATE})(?=$|\\s+Index:)`, "i"));
    if (date) dates.push(normalizePublicationDate(date[1]));
  }
  return uniqueDate(dates);
}

function articleBodyPublication(url: URL, html: string, paragraphs: readonly Paragraph[]): string | null {
  // Keep the fallback scoped to a date line immediately following the article title.
  const title = htmlTitle(html)?.replace(/\s+/g, " ").trim().toLowerCase();
  if (!title) return null;
  const head = paragraphs.slice(0, 6);
  const index = head.findIndex(p => p.heading && p.text.replace(/\s+/g, " ").trim().toLowerCase() === title);
  const next = head[index + 1]?.text.trim();
  if (index < 0 || !next || !new RegExp(`^${DATE_VALUE}$`, "i").test(next)) return null;
  const date = normalizePublicationDate(next);
  const pathDate = url.pathname.match(/^\/(\d{4})\/(\d{2})\/(\d{2})(?:\/|$)/);
  return pathDate && date === pathDate.slice(1).join("-") ? date : null;
}

export function documentPublication(doc: {
  finalUrl: string;
  kind: DocKind;
  bytes: Uint8Array;
  paragraphs: readonly Paragraph[];
  title?: string | null;
  /** Title tied to this exact PDF directly by the publisher’s official list. */
  officialAttachmentTitle?: string;
}): string | null {
  if (!URL.canParse(doc.finalUrl)) return null;
  const url = new URL(doc.finalUrl);
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const annual = stateRelease(url, doc.kind);
  if (annual) return annual;
  if (doc.kind === "html") {
    const html = new TextDecoder().decode(doc.bytes);
    if (/^(?:www\.)?irb(?:-cisr)?\.gc\.ca$/.test(url.hostname) &&
      /^\/en\/country-information\/rir\/Pages\/index\.aspx$/i.test(url.pathname)) return irbRelease(url, html);
    const published = cataloguePublication(url, html);
    if (url.hostname.endsWith(".ecoi.net") || url.hostname === "ecoi.net") return published;
    const explicit = published ?? govUkPublication(url, html);
    if (explicit) return explicit;
    const metadata = htmlPublished(html, doc.title);
    if (metadata && plausiblePublicationYear(doc.finalUrl, doc.title ?? "", Number(metadata.slice(0, 4)))) return metadata;
    return labelledPublication(headingText(doc.paragraphs.slice(0, 8))) ??
      articleBodyPublication(url, html, doc.paragraphs) ?? annualChapterRelease(url);
  }

  const frontMatter = doc.paragraphs.filter((p) => p.page === 1 || p.page === 2).slice(0, 50);
  const labelled = labelledPublication(headingText(frontMatter));
  if (labelled) return labelled;
  const coverPublication = pdfPublication(url, frontMatter, doc.title);
  if (coverPublication) return coverPublication;
  if (url.hostname !== "assets.publishing.service.gov.uk") return null;
  const official = officialTitleDate(doc.officialAttachmentTitle);
  if (official) return official;
  const cover = headingText(frontMatter.filter((p) => p.page === 1));
  if (!/\bcountry (?:policy and information note|information note|medical note|bulletin)\b/i.test(cover)) return null;
  const coverDate = new RegExp(`(?:^|\\bversion \\d+(?:\\.\\d+)* +)(${NAMED_CALENDAR_DATE})$`, "gim");
  return uniqueDate([...cover.matchAll(coverDate)].map((m) => normalizePublicationDate(m[1])));
}

export function archivedPublication(
  saved: { sha256: string; published: string } | undefined,
  actualSha256: string,
): string | null {
  return saved?.sha256 === actualSha256 ? normalizePublicationDate(saved.published) : null;
}
