/**
 * 2.I1 소스 커버리지 · 2.I2 판본·연도 정확도.
 *
 * 실측(PRD §9): 변호사 인용 근거 누락의 대부분은 C 미발견(핵심 기관을 질의가 못 떠올림)과
 * B 판본 불일치(연도판을 안 집음)다. 그래서 "어떤 시리즈의 몇 년판을 찾을지"는 모델에 맡기지 않고
 * 이 파일의 규칙으로 정한다. 출처: .claude/skills/coi-research/SKILL.md 2-A, references/sources.md.
 */
import type { Assessment } from "./types";
import { verifiedSource } from "./verifiedSources";

export type CaseType =
  | "political"
  | "religion"
  | "lgbt"
  | "gender"
  | "journalist"
  | "minority"
  | "conflict"
  | "protection"
  | "return";

export const CASE_TYPE_LABEL: Record<CaseType, string> = {
  political: "정치적 의견",
  religion: "종교·개종",
  lgbt: "성소수자",
  gender: "젠더 박해",
  journalist: "언론인",
  minority: "소수민족·종교",
  conflict: "분쟁·무장세력",
  protection: "국가 보호·국내 피신",
  return: "귀국 시 위험",
};

/** 쟁점 문장에서 사건 유형을 고르는 키워드 (한국어·영어). 결정적 규칙이라 같은 입력이면 같은 결과다. */
const CASE_KEYWORDS: Record<CaseType, RegExp> = {
  political: /정치|야당|여당|정당|당원|시위|집회|반정부|선거|활동가|정권|체포.*활동|political|opposition|protest|activist|party/i,
  religion: /종교|개종|기독교|그리스도|천주교|가톨릭|이슬람|무슬림|교회|배교|신성모독|시아|수니|아흐마디|바하이|힌두|불교|convert|christian|apostasy|blasphemy|religio/i,
  lgbt: /성소수자|동성애|동성|성적\s*지향|성\s*정체성|트랜스|게이|레즈비언|양성애|lgbt|gay|lesbian|bisexual|transgender|sexual orientation/i,
  gender: /여성|강제\s*결혼|조혼|가정\s*폭력|할례|성폭력|성폭행|명예\s*살인|인신매매|gender|domestic violence|forced marriage|fgm|female genital/i,
  journalist: /기자|언론인|블로거|언론\s*활동|journalist|blogger|media worker/i,
  minority: /소수\s*민족|민족|부족|소수\s*집단|무국적|ethnic|minority|tribe|stateless|rohingya|로힝야|쿠르드|kurd/i,
  conflict: /분쟁|무장|반군|내전|테러|국가\s*복무|징집|강제\s*징병|갱|마피아|민병대|conflict|armed|militia|insurgen|gang|conscription|national service|draft evasion|terror/i,
  protection: /국가\s*보호|경찰|사법|불처벌|보호\s*(의사|능력)|국내\s*(피신|이주|이전)|내부\s*(이주|피신)|거주\s*이전|state protection|internal (flight|relocation)|police|impunity/i,
  return: /귀국|귀환|송환|돌아가|공항|해외\s*체류|난민\s*신청\s*이력|return|deport|airport|failed asylum/i,
};

export function classifyCaseTypes(texts: readonly string[]): CaseType[] {
  const joined = texts.join("\n");
  const found = (Object.keys(CASE_KEYWORDS) as CaseType[]).filter((t) => CASE_KEYWORDS[t].test(joined));
  // 어떤 유형도 안 잡히면 일반 인권 상황(정치 소스 묶음)으로 본다
  return found.length > 0 ? found : ["political"];
}

/**
 * 연례 보고서의 "판 연도 ↔ 다루는 연도" 규칙.
 * - covers_same: Y년판이 Y년 사건을 다룸 (미 국무부 인권·종교자유 보고서, Amnesty Report Y/Y+1)
 * - covers_prev: Y년판이 Y-1년 사건을 다룸 (Freedom House FIW, HRW World Report, USCIRF Annual Report)
 * - topical: 연례가 아님(주제 보고서·질의응답). 기준 연도 ±2년 판을 찾는다.
 */
export type EditionRule = "covers_same" | "covers_prev" | "topical";

export interface SourceSeries {
  id: string;
  name: string;
  publisher: string;
  /** 이 시리즈 문서로 인정하는 도메인 (게재본은 aggregators로 따로 본다) */
  domains: string[];
  /** 같은 도메인에 여러 시리즈가 있을 때 URL 경로로 구분한다 (예: state.gov 인권보고서 vs 종교자유보고서) */
  pathPattern?: RegExp;
  tier: Assessment["source_tier"];
  rule: EditionRule;
  /** 연도판 검색어 — {country}·{edition}을 채운다 */
  template: string;
  caseTypes: CaseType[] | "all";
}

export const SERIES: SourceSeries[] = [
  {
    id: "usdos_hr",
    name: "미 국무부 국가별 인권보고서",
    publisher: "U.S. Department of State",
    domains: ["state.gov", "2009-2017.state.gov", "2017-2021.state.gov", "2021-2025.state.gov"],
    pathPattern: /human-rights-practices|hrrpt/i,
    tier: "gov_io",
    rule: "covers_same",
    template: '"{edition} Country Reports on Human Rights Practices" {country} state.gov',
    caseTypes: "all",
  },
  {
    id: "usdos_irf",
    name: "미 국무부 국제종교자유보고서",
    publisher: "U.S. Department of State",
    domains: ["state.gov", "2009-2017.state.gov", "2017-2021.state.gov", "2021-2025.state.gov"],
    pathPattern: /religious-freedom|irf/i,
    tier: "gov_io",
    rule: "covers_same",
    template: '"{edition} Report on International Religious Freedom" {country} state.gov',
    caseTypes: ["religion", "minority"],
  },
  {
    id: "fh_fiw",
    name: "Freedom House Freedom in the World",
    publisher: "Freedom House",
    domains: ["freedomhouse.org"],
    // 같은 사이트의 다른 글(성명·특별 보고서)에 연례 보고서 판 규칙을 붙이지 않는다
    pathPattern: /\/freedom-world(?:\/|$)/i,
    tier: "ngo_major",
    rule: "covers_prev",
    template: 'Freedom House "Freedom in the World {edition}" {country}',
    caseTypes: ["political", "journalist", "minority", "religion", "protection", "return"],
  },
  {
    id: "hrw_wr",
    name: "HRW World Report",
    publisher: "Human Rights Watch",
    domains: ["hrw.org"],
    pathPattern: /\/world-report(?:\/|$)/i,
    tier: "ngo_major",
    rule: "covers_prev",
    template: 'Human Rights Watch "World Report {edition}" {country}',
    caseTypes: "all",
  },
  {
    id: "amnesty_ar",
    name: "Amnesty International 연례보고서",
    publisher: "Amnesty International",
    domains: ["amnesty.org"],
    // 연례 보고서는 POL 10 색인 문서와 국가별 보고서 쪽이다. 긴급행동·성명 같은 개별 문서는 아니다
    pathPattern: /\/pol10\/|\/report-[a-z-]+\/?$|annual-report/i,
    tier: "ngo_major",
    rule: "covers_same",
    template: 'Amnesty International Report {edition} {country}',
    caseTypes: "all",
  },
  {
    id: "uk_cpin",
    name: "영국 내무부 CPIN",
    publisher: "UK Home Office",
    domains: ["gov.uk", "assets.publishing.service.gov.uk", "webarchive.nationalarchives.gov.uk"],
    tier: "gov_io",
    rule: "topical",
    template: 'Home Office "Country Policy and Information Note" {country} {topic}',
    caseTypes: "all",
  },
  {
    id: "irb_rir",
    name: "캐나다 IRB 질의응답(RIR)",
    publisher: "Immigration and Refugee Board of Canada",
    domains: ["irb-cisr.gc.ca", "irb.gc.ca"],
    tier: "tribunal_coi",
    rule: "topical",
    template: 'Immigration and Refugee Board of Canada "Responses to Information Requests" {country} {topic}',
    caseTypes: "all",
  },
  {
    id: "unhcr",
    name: "UNHCR 적격성 지침·입장문",
    publisher: "UNHCR",
    domains: ["unhcr.org", "refworld.org"],
    tier: "gov_io",
    rule: "topical",
    template: 'UNHCR eligibility guidelines international protection needs {country} {topic}',
    caseTypes: ["conflict", "minority", "religion", "gender", "lgbt", "return", "protection"],
  },
  {
    id: "euaa",
    name: "EUAA 국가 보고서·지침",
    publisher: "European Union Agency for Asylum",
    domains: ["euaa.europa.eu", "coi.euaa.europa.eu"],
    tier: "gov_io",
    rule: "topical",
    template: '(EUAA OR EASO) "country of origin information" {country} {topic}',
    caseTypes: ["conflict", "political", "religion", "minority", "gender", "lgbt", "protection", "return"],
  },
  {
    id: "landinfo",
    name: "노르웨이 Landinfo 국가정보보고서",
    publisher: "Norwegian Country of Origin Information Centre (Landinfo)",
    domains: ["landinfo.no"],
    tier: "gov_io",
    rule: "topical",
    template: 'Landinfo {country} {topic} report English',
    caseTypes: ["conflict", "return", "religion"],
  },
  {
    id: "dfat",
    name: "호주 DFAT 국가정보보고서",
    publisher: "Australian Department of Foreign Affairs and Trade",
    domains: ["dfat.gov.au"],
    tier: "gov_io",
    rule: "topical",
    template: 'DFAT Country Information Report {country}',
    caseTypes: "all",
  },
  {
    id: "uscirf",
    name: "USCIRF 연례보고서",
    publisher: "U.S. Commission on International Religious Freedom",
    domains: ["uscirf.gov"],
    tier: "gov_io",
    rule: "covers_prev",
    template: 'USCIRF {edition} Annual Report {country} country chapter',
    caseTypes: ["religion"],
  },
  {
    id: "ilga",
    name: "ILGA World 보고서",
    publisher: "ILGA World",
    domains: ["ilga.org", "database.ilga.org"],
    tier: "ngo_major",
    rule: "topical",
    template: 'ILGA World {country} criminalisation same-sex enforcement',
    caseTypes: ["lgbt"],
  },
  {
    id: "cpj",
    name: "CPJ·RSF 언론 자유",
    publisher: "Committee to Protect Journalists",
    domains: ["cpj.org", "rsf.org"],
    tier: "ngo_major",
    rule: "topical",
    template: 'Committee to Protect Journalists {country} journalists arrested attacked',
    caseTypes: ["journalist"],
  },
  {
    id: "mrg",
    name: "Minority Rights Group",
    publisher: "Minority Rights Group International",
    domains: ["minorityrights.org"],
    tier: "ngo_major",
    rule: "topical",
    template: 'Minority Rights Group {country} {topic}',
    caseTypes: ["minority"],
  },
  {
    id: "crisisgroup",
    name: "International Crisis Group",
    publisher: "International Crisis Group",
    domains: ["crisisgroup.org"],
    tier: "research",
    rule: "topical",
    template: 'International Crisis Group {country} {topic}',
    caseTypes: ["conflict", "political"],
  },
];

export function seriesAppliesTo(series: SourceSeries, caseTypes: readonly CaseType[]): boolean {
  return series.caseTypes === "all" || series.caseTypes.some(type => caseTypes.includes(type));
}

/** 게재본(발견·대체 수집용) — 원 발행처를 못 받을 때 쓴다 */
export const AGGREGATORS = ["ecoi.net", "refworld.org", "reliefweb.int"];

/** 근거로 쓰지 않는 도메인: 검색엔진·SNS·위키·개인 블로그 플랫폼 등 */
export const BLOCKED_DOMAINS = [
  "google.com",
  "bing.com",
  "duckduckgo.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "instagram.com",
  "tiktok.com",
  "youtube.com",
  "reddit.com",
  "quora.com",
  "wikipedia.org",
  "medium.com",
  "pinterest.com",
  "linkedin.com",
  "scribd.com",
  "academia.edu",
];

/** 주요 언론 도메인 → 국제/현지 구분 (source_tier 기본값) */
const INTERNATIONAL_NEWS = [
  "reuters.com",
  "apnews.com",
  "afp.com",
  "bbc.com",
  "bbc.co.uk",
  "aljazeera.com",
  "theguardian.com",
  "nytimes.com",
  "washingtonpost.com",
  "france24.com",
  "dw.com",
  "rfa.org",
  "voanews.com",
  "thenewhumanitarian.org",
  "economist.com",
  "ft.com",
];

export function domainOf(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.startsWith("www.") ? host.slice(4) : host;
  } catch {
    return "";
  }
}

export function domainMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith("." + domain);
}

/** 도메인이 맞는 시리즈들 (발행기관·출처 등급 판별용) */
function domainSeries(url: string): SourceSeries[] {
  const host = domainOf(url);
  // Refworld는 여러 기관의 문서를 싣는다. 경로에 발행기관이 명시된 UNHCR 문서만 해당 시리즈로 본다.
  if (domainMatches(host, "refworld.org") &&
      !/^\/(?:policy|reference)\/[^/]+\/unhcr\//i.test(URL.canParse(url) ? new URL(url).pathname : "")) return [];
  return SERIES.filter((s) => s.domains.some((d) => domainMatches(host, d)));
}

/**
 * URL이 어느 시리즈 문서인가 (판본 판별용).
 * 같은 도메인에 시리즈가 여럿이면 경로 패턴이 맞는 것만 인정한다 — 다른 시리즈로 잘못 묶이면 판본 중복 제거에서 빠진다.
 */
export function seriesForUrl(url: string): SourceSeries | null {
  const source = verifiedSource(url);
  if (source) return SERIES.find((series) => series.id === source.series) ?? null;
  const list = domainSeries(url);
  let path = "";
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  return list.find((s) => s.pathPattern?.test(path)) ?? list.find((s) => !s.pathPattern) ?? null;
}

export function isBlocked(url: string): boolean {
  const host = domainOf(url);
  return BLOCKED_DOMAINS.some((d) => domainMatches(host, d));
}

/** 도메인으로 정할 수 있는 출처 등급 기본값. 모델 판정이 이보다 높으면 이 값으로 낮춘다(과대평가 방지). */
export function tierForUrl(url: string): Assessment["source_tier"] | null {
  const source = verifiedSource(url);
  if (source) return source.tier;
  const series = domainSeries(url)[0];
  if (series) return series.tier;
  const host = domainOf(url);
  if (AGGREGATORS.some((d) => domainMatches(host, d))) return null; // 게재본은 원 발행처에 따른다
  if (INTERNATIONAL_NEWS.some((d) => domainMatches(host, d))) return "news_international";
  if (/\.gov(\.[a-z]{2})?$|\.gouv\.|\.gc\.ca$|\.europa\.eu$|\.un\.org$|^un\.org$|ohchr\.org$|unhcr\.org$/.test(host)) return "gov_io";
  return null;
}

export function publisherForUrl(url: string): string | null {
  return verifiedSource(url)?.publisher ?? domainSeries(url)[0]?.publisher ?? null;
}

const STOPWORDS = new Set(
  "that this with from were have been their there which what when where whether about into such than they them would could should being does also more most other some only very after before during under over between against among within without upon including reported reports report situation treatment risk risks country government authorities people person persons individuals members".split(
    " ",
  ),
);

/** 쟁점(영문 명제·주제어)에서 후보 문서 제목과 대조할 핵심어를 뽑는다 (국가명·불용어 제외) */
export function issueKeywords(texts: readonly string[], countryEn: string): string[] {
  const country = countryEn.toLowerCase();
  const words = texts.join(" ").toLowerCase().match(/[a-z]{4,}/g) ?? [];
  return [...new Set(words.filter((w) => !STOPWORDS.has(w) && !country.includes(w)).map((w) => w.replace(/(ies|es|s)$/, "")))];
}

/** "2015" · "2015~2017" · "2015-2017" → [2015, 2017]. 연도가 없으면 [] */
export function periodYears(period: string | null): number[] {
  if (!period) return [];
  const ys = (period.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g) ?? []).map(Number);
  if (ys.length === 0) return [];
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  return lo === hi ? [lo] : [lo, hi];
}

/** 사건 연도 Y를 다루는 판의 연도 */
export function editionFor(rule: EditionRule, eventYear: number): number {
  return rule === "covers_prev" ? eventYear + 1 : eventYear;
}

/** Amnesty는 2015/16판부터 "Report Y/Y+1"(Y년 사건), 그 전에는 "Annual Report Y+1"(Y년 사건) */
function amnestyLabel(eventYear: number): string {
  return eventYear >= 2015 ? `${eventYear}/${String(eventYear + 1).slice(2)}` : `${eventYear + 1}`;
}

export interface EditionTarget {
  seriesId: string;
  seriesName: string;
  /** 판 연도 (topical이면 null) */
  edition: number | null;
  /** 이 판이 다루는 연도 (topical이면 기준 연도) */
  covers: number | null;
  /** 사람이 읽는 판 이름 */
  label: string;
  query: string;
}

/**
 * 판본 매트릭스: 기준 연도(진술 사건 당시 · 최신 확인 가능 연도)마다 시리즈의 연도판을 정한다.
 * 기준 연도 = 사건 시기의 처음·끝 + 최신(올해-1: 연례 보고서는 이듬해 봄에 나오므로).
 * 출간 전 판(미래 연도)은 만들지 않는다.
 */
export function editionTargets(opts: {
  caseTypes: readonly CaseType[];
  country: string;
  period: string | null;
  topic: string;
  now?: Date;
}): EditionTarget[] {
  const thisYear = (opts.now ?? new Date()).getUTCFullYear();
  const latestCovered = thisYear - 1;
  const historical = periodYears(opts.period);
  const [first, last = first] = historical;
  const baseYears = [...new Set([...historical, latestCovered])].filter(y => y <= latestCovered).sort();
  const wanted = SERIES.filter(series => seriesAppliesTo(series, opts.caseTypes));
  const out: EditionTarget[] = [];
  for (const s of wanted) {
    if (s.rule === "topical") {
      const label = `${s.name} (${opts.topic})`;
      out.push({
        seriesId: s.id,
        seriesName: s.name,
        edition: null,
        covers: baseYears[0] ?? null,
        label,
        query: fill(s.template, opts.country, "", opts.topic)
          + (first ? ` covering ${first === last ? first : `${first} to ${last}`}` : ""),
      });
      continue;
    }
    // 전문 연례보고서는 짧은 사건 기간의 중간 연도도 찾는다.
    const years = s.caseTypes !== "all" && last > first && last - first <= 4
      ? [...new Set([...baseYears, ...Array.from({ length: last - first - 1 }, (_, i) => first + i + 1)])].filter(y => y <= latestCovered).sort()
      : baseYears;
    for (const y of years) {
      const edition = editionFor(s.rule, y);
      // 최신판이 아직 안 나왔을 수 있다: 판 연도가 올해를 넘으면 건너뛴다
      if (edition > thisYear) continue;
      const editionText = s.id === "amnesty_ar" ? amnestyLabel(y) : String(edition);
      out.push({
        seriesId: s.id,
        seriesName: s.name,
        edition,
        covers: y,
        label: `${s.name} ${editionText}년판 (${y}년 상황)`,
        query: fill(s.template, opts.country, editionText, opts.topic),
      });
    }
  }
  return out;
}

function fill(template: string, country: string, edition: string, topic: string): string {
  return template
    .replace("{country}", country)
    .replace("{edition}", edition)
    .replace("{topic}", topic)
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 연례 보고서의 발행 연도로 말이 되는가. 판 규칙으로 다루는 연도(Y)를 아는 문서만 따진다:
 * 전년도를 다루는 판(FH·HRW)은 Y+1년에, 같은 해를 다루는 판(미 국무부)은 Y년이나 Y+1년에 나온다.
 * 사이트가 페이지를 옮긴 날을 발행일로 적어 둔 경우(Freedom House 2019년판 → 2020-02-28)를 걸러 낸다.
 */
export function plausiblePublicationYear(url: string, title: string, year: number): boolean {
  const covered = coveredYearFromUrl(url, title);
  if (covered === null) return true;
  return year === covered + 1 || (seriesForUrl(url)?.rule === "covers_same" && year === covered);
}

/** 문서가 어느 연도를 다루는지: URL·제목에 박힌 연도와 시리즈 규칙으로 계산. 모르면 null */
export function coveredYearFromUrl(url: string, title: string): number | null {
  const series = seriesForUrl(url);
  if (!series || series.rule === "topical") return null;
  const registeredYear = verifiedSource(url)?.year;
  if (registeredYear !== undefined) return registeredYear;
  // 호스트(2017-2021.state.gov 같은 아카이브 이름)의 연도는 판 연도가 아니므로 경로·제목만 본다
  let path = "";
  try {
    path = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  // 파일 저장 폴더의 업로드 월보다 판을 명시한 제목과 경로가 우선한다.
  const editionInTitle = title.match(/\b((?:19|20)\d{2})\s+(?:annual report|country reports on human rights practices|report on international religious freedom)\b/i)
    ?? title.match(/\b(?:annual report|world report|freedom in the world)\s+((?:19|20)\d{2})\b/i);
  const reportPath = path.replace(/\/(?:19|20)\d{2}-\d{2}(?=\/)/g, "");
  const m = editionInTitle ?? `${reportPath} ${title}`.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/);
  if (!m) return null;
  const y = Number(m[1] ?? m[0]);
  return series.rule === "covers_prev" ? y - 1 : y;
}
