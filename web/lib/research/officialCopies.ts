import type { Paragraph } from "./types";

const handbookUrl = "https://digitallibrary.un.org/record/752983/files/4f33c8d92.pdf";
// The page ranges below refer to this specific English PDF, including its front matter.
const handbookSha256 = "f3dbf8fb6d2a56bde45c6a26f220da40f23813abf25bc0728f1de382c2d6c105";

const guidelines = [
  { number: 1, year: 2002, refworldId: "31754", published: "2002-05-07", from: 86, to: 97,
    paths: ["/media/guidelines-international-protection-no-1-gender-related-persecution-within-context-article"] },
  { number: 2, year: 2002, refworldId: "31818", published: "2002-05-07", from: 98, to: 103,
    paths: ["/media/guidelines-international-protection-no-2-membership-particular-social-group-within-context"] },
  { number: 3, year: 2003, refworldId: "14489", published: "2003-02-10", from: 104, to: 111, paths: [] },
  { number: 4, year: 2003, refworldId: "32047", published: "2003-07-23", from: 112, to: 121,
    paths: ["/media/guidelines-international-protection-no-4-internal-flight-or-relocation-alternative-within",
      "/sites/default/files/legacy-pdf/3f28d5cd4.pdf",
      "/wp-content/uploads/sites/34/2017/07/Guidelines-on-International-Protection-No.4.pdf"] },
  { number: 5, year: 2003, refworldId: "14733", published: "2003-09-04", from: 122, to: 129, paths: [] },
  { number: 6, year: 2004, refworldId: "32412", published: "2004-04-28", from: 130, to: 139,
    paths: ["/media/guidelines-international-protection-no-6-religion-based-refugee-claims-under-article-1a-2",
      "/sites/default/files/legacy-pdf/40d8427a4.pdf"] },
  { number: 7, year: 2006, refworldId: "38446", published: "2006-04-07", from: 140, to: 153, paths: [] },
  { number: 8, year: 2009, refworldId: "71246", published: "2009-09-22", from: 154, to: 177, paths: [] },
];

export interface ScopedOfficialCopy {
  id: string;
  url: string;
  sha256: string;
  published: string | null;
  publisher: string;
  title?: string;
  range: { from: number; to: number };
  headings?: { start: string; end: string };
}

function matchesRefworld(path: string, base: string, id: string) {
  return path === `${base}/en/${id}` || path === `${base}/${id}`;
}

export function scopedOfficialCopyFor(url: URL): ScopedOfficialCopy | undefined {
  if (url.hostname === "2009-2017.state.gov" && url.pathname === "/j/drl/rls/hrrpt/2008/af/119004.htm") {
    return {
      id: "state-gov-ghana-2008",
      url: "https://www.govinfo.gov/content/pkg/CPRT-111JPRT62930/pdf/CPRT-111JPRT62930.pdf",
      sha256: "ef536b7d0d35011366fb0b59334c03915627c1af053bf90cb7824111c0edad5b",
      publisher: "U.S. Department of State",
      published: "2009-02-25",
      title: "2008 Human Rights Report: Ghana",
      range: { from: 302, to: 318 },
      headings: { start: "GHANA", end: "GUINEA" },
    };
  }
  const host = url.hostname.replace(/^www\./, "");
  if (url.searchParams.getAll("lang").some(language => language !== "en")) return undefined;
  const path = url.pathname.replace(/\/$/, "");
  const guideline = guidelines.find(g => {
    if (host === "refworld.org") return matchesRefworld(path, `/policy/legalguidance/unhcr/${g.year}`, g.refworldId);
    if (host !== "unhcr.org") return false;
    const englishPath = path.replace(/^\/(?:us|uk)(?=\/media\/)/, "")
      .replace(/^\/uk\/sites\/uk(?=\/files\/legacy-pdf\/)/, "/sites/default");
    return g.paths.includes(englishPath);
  });
  if (!guideline) return undefined;
  return guidelineCopy(guideline);
}

/** Find explicitly named guidelines in the verified catalog, independently of web results. */
export function namedUnhcrGuidelines(text: string): { url: string; title: string }[] {
  const numbers = new Set([
    ...Array.from(text.matchAll(/\bguidelines? on international protection\s+no\.?\s*(\d+)\b/gi), m => Number(m[1])),
    ...Array.from(text.matchAll(/국제\s*보호\s*지침\s*제?\s*(\d+)\s*호/g), m => Number(m[1])),
    ...guidelines.filter(g => new RegExp(`\\bHCR/GIP/${String(g.year).slice(-2)}/${String(g.number).padStart(2, "0")}\\b`, "i").test(text)).map(g => g.number),
  ]);
  return guidelines.filter(g => numbers.has(g.number)).map(g => ({
    url: `https://www.refworld.org/policy/legalguidance/unhcr/${g.year}/en/${g.refworldId}`,
    title: `UNHCR Guidelines on International Protection No. ${g.number}`,
  }));
}

function guidelineCopy({ year, number, from, to, published }: (typeof guidelines)[number]): ScopedOfficialCopy {
  return { id: `unhcr-gip-${year}-${number}`, url: handbookUrl, sha256: handbookSha256, publisher: "UNHCR", published, range: { from, to } };
}

/** 합본 PDF 주소가 검색 결과로 직접 나오더라도 특정 지침 제목으로 발견했으면 그 지침만 읽는다. */
export function handbookCopyForTitle(finalUrl: string, title: string): ScopedOfficialCopy | undefined {
  if (!URL.canParse(finalUrl)) return undefined;
  const url = new URL(finalUrl);
  if (url.hostname !== "digitallibrary.un.org" || !/^\/(?:nanna\/)?record\/752983\/files\/4f33c8d92\.pdf$/.test(url.pathname)) return undefined;
  const number = Number(title.match(/guidelines on international protection\s+no\.?\s*(\d+)\b/i)?.[1]);
  const guideline = guidelines.find(g => g.number === number);
  return guideline && guidelineCopy(guideline);
}

export function paragraphsInOfficialCopy(paragraphs: Paragraph[], copy: ScopedOfficialCopy): Paragraph[] {
  const { from, to } = copy.range;
  const scoped = paragraphs.filter(p => p.page !== null && p.page >= from && (p.pageEnd ?? p.page) <= to);
  if (!copy.headings) return scoped;
  const { start, end } = copy.headings;
  const first = scoped.findIndex(p => p.page === from && p.text.trim() === start);
  const last = scoped.findIndex(p => p.page === to && p.text.trim() === end);
  return first >= 0 && last > first ? scoped.slice(first + 1, last) : [];
}

/** 같은 보도자료로 표시하지 않고, 해당 쟁점을 다루는 UN 보고서를 별도 후보로 추가한다. */
export function relatedUnReportFor(rawUrl: string): { url: string; title: string } | undefined {
  if (!URL.canParse(rawUrl)) return undefined;
  const url = new URL(rawUrl);
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname.replace(/\/$/, "");
  if ((host === "ohchr.org" && path === "/en/press-releases/2022/08/iran-un-experts-alarmed-escalating-religious-persecution") ||
      (host === "ecoi.net" && ["/en/document/2077818.html", "/de/dokument/2077818.html"].includes(path))) {
    return {
      url: "https://digitallibrary.un.org/record/4031245/files/A_HRC_53_23-EN.pdf",
      title: "Situation of human rights in the Islamic Republic of Iran, including religious minorities — Report of the Secretary-General (A/HRC/53/23)",
    };
  }
  if ((host === "ohchr.org" && path === "/en/press-releases/2024/12/iran-experts-alarmed-systematic-targeting-bahai-women") ||
      (host === "ecoi.net" && ["/en/document/2120526.html", "/de/dokument/2120526.html"].includes(path))) {
    return {
      url: "https://digitallibrary.un.org/record/4081040/files/A_HRC_58_62-EN.pdf",
      title: "Situation of human rights in the Islamic Republic of Iran, including Baha’i women — Report of the Special Rapporteur (A/HRC/58/62)",
    };
  }
}
