import { DomUtils, parseDocument } from "htmlparser2";
import { htmlPublished } from "./extract";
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

const MONTHS = "January February March April May June July August September October November December".split(" ");
const MONTH = `(?:${MONTHS.join("|")})`;
const WRITTEN_DATE = `(?:\\d{1,2} )?${MONTH} \\d{4}`;
const DATE_VALUE = `(?:\\d{4}(?:-\\d{2}(?:-\\d{2})?)?|${WRITTEN_DATE}|${MONTH} \\d{1,2},? \\d{4})`;

function isoDate(year: string, month?: string | number, day?: string): string | null {
  const now = new Date();
  if (Number(year) < 1900 || Number(year) > now.getUTCFullYear()) return null;
  if (month === undefined) return year;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, day ? Number(day) : 1));
  if (date.getUTCMonth() + 1 !== Number(month) || (day && date.getUTCDate() !== Number(day)) || date > now) return null;
  return date.toISOString().slice(0, day ? 10 : 7);
}

function normalizeDate(value: string): string | null {
  const raw = value.replace(/\s+/g, " ").trim();
  const iso = raw.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/);
  if (iso) return isoDate(iso[1], iso[2], iso[3]);
  const monthNumber = (name: string) => MONTHS.findIndex((month) => month.toLowerCase() === name.toLowerCase()) + 1;
  const written = raw.match(new RegExp(`^(?:(\\d{1,2}) )?(${MONTH}) (\\d{4})$`, "i"));
  if (written) return isoDate(written[3], monthNumber(written[2]), written[1]);
  const us = raw.match(new RegExp(`^(${MONTH}) (\\d{1,2}),? (\\d{4})$`, "i"));
  return us ? isoDate(us[3], monthNumber(us[1]), us[2]) : null;
}

function uniqueDate(values: readonly (string | null)[]): string | null {
  const dates = [...new Set(values.filter((value): value is string => !!value))];
  return dates.length === 1 ? dates[0] : null;
}

function stateRelease(url: URL): string | null {
  if (!/^(?:www|\d{4}-\d{4})\.state\.gov$/.test(url.hostname)) return null;
  const match = url.pathname.match(/^\/reports\/(\d{4})-(country-reports-on-human-rights-practices|report-on-international-religious-freedom)(?:\/[^/]+)?\/?$/);
  return match ? STATE_RELEASES[match[2]]?.[match[1]] ?? null : null;
}

function irbRelease(url: URL, html: string): string | null {
  if (url.searchParams.getAll("doc").length !== 1 || !/^\d+$/.test(url.searchParams.get("doc") ?? "")) return null;
  const page = parseDocument(html);
  const source = DomUtils.findOne((el) => el.attribs.id?.endsWith("_pnlSingleDocument") === true, page.children);
  const header = source?.children.filter(DomUtils.isTag).filter((el) => el.name === "div").slice(0, 2);
  if (header?.length !== 2 || !/^[A-Z]{3}\d{5,9}\.(?:E|F|EF|FE)$/i.test(DomUtils.textContent(header[1]).trim())) return null;
  return normalizeDate(DomUtils.textContent(header[0]));
}

/** Published dates attached to a specific record, including original publication dates at ecoi.net. */
export function cataloguePublication(url: URL, html: string): string | null {
  const ecoiId = url.hostname === "www.ecoi.net" ? url.pathname.match(/^\/en\/document\/(\d+)\.html$/)?.[1] : null;
  const unhcr = url.hostname === "data.unhcr.org" && /^\/en\/documents\/details\/\d+$/.test(url.pathname);
  if (!ecoiId && !unhcr) return null;
  const page = parseDocument(html);
  const record = ecoiId && DomUtils.findOne((el) => el.attribs["data-ecoi-id"] === ecoiId &&
    el.attribs.class?.split(/\s+/).includes("document-metadata"), page.children);
  if (ecoiId && !record) return null;
  const fields = DomUtils.findAll((el) => el.name === (unhcr ? "th" : "dt") &&
    DomUtils.textContent(el).trim().replace(/:$/, "") === (unhcr ? "Publish Date" : "Published"), record ? record.children : page.children);
  return uniqueDate(fields.map((field) => {
    const value = DomUtils.nextElementSibling(field);
    if (value?.name !== (unhcr ? "td" : "dd")) return null;
    // Older ecoi records leave definition elements unclosed.
    const text = value.children.filter(DomUtils.isText).map((part) => part.data).join(" ").trim();
    return normalizeDate(text.replace(/\s+\([^)]* ago\)$/, ""));
  }));
}

export function labelledPublication(text: string): string | null {
  const explicit = new RegExp(
    `^(?:date of publication|publication date|first published|published)(?: on| in)?[ :]*\\s*(${DATE_VALUE})$`,
    "gim",
  );
  return uniqueDate([...text.matchAll(explicit)].map((match) => normalizeDate(match[1])));
}

function headingText(paragraphs: readonly Paragraph[]): string {
  return paragraphs.map((p) => p.text.trim().replace(/\s+/g, " ")).join("\n");
}

function officialTitleDate(title?: string): string | null {
  const match = title?.match(new RegExp(`,\\s*(${WRITTEN_DATE})\\s*(?:\\(accessible\\))?$`, "i"));
  return match ? normalizeDate(match[1]) : null;
}

function govUkPublication(url: URL, html: string): string | null {
  if (url.hostname !== "www.gov.uk" || !/^\/government\/publications\/[^/]+-country-policy-and-information-notes\/[^/]+/.test(url.pathname)) return null;
  const page = parseDocument(html);
  const heading = DomUtils.findOne((el) => el.name === "h1", page.children);
  return heading ? officialTitleDate(DomUtils.textContent(heading).trim()) : null;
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
  const annual = stateRelease(url);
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
    return labelledPublication(headingText(doc.paragraphs.slice(0, 8)));
  }

  const frontMatter = doc.paragraphs.filter((p) => p.page === 1 || p.page === 2).slice(0, 50);
  const labelled = labelledPublication(headingText(frontMatter));
  if (labelled) return labelled;
  if (url.hostname !== "assets.publishing.service.gov.uk") return null;
  const official = officialTitleDate(doc.officialAttachmentTitle);
  if (official) return official;
  const cover = headingText(frontMatter.filter((p) => p.page === 1));
  if (!/\bcountry (?:policy and information note|information note|medical note|bulletin)\b/i.test(cover)) return null;
  const coverDate = new RegExp(`(?:^|\\bversion \\d+(?:\\.\\d+)* +)(${WRITTEN_DATE})$`, "gim");
  return uniqueDate([...cover.matchAll(coverDate)].map((m) => normalizeDate(m[1])));
}

export function archivedPublication(
  saved: { sha256: string; published: string } | undefined,
  actualSha256: string,
): string | null {
  return saved?.sha256 === actualSha256 ? normalizeDate(saved.published) : null;
}
