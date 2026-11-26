import { describe, expect, it } from "vitest";
import {
  classifyCaseTypes,
  coveredYearFromUrl,
  editionFor,
  editionTargets,
  isBlocked,
  issueKeywords,
  periodYears,
  plausiblePublicationYear,
  seriesForUrl,
  tierForUrl,
} from "../sources";

const NOW = new Date("2026-11-18T00:00:00Z");

describe("사건 유형 분류 (2.I1)", () => {
  it("쟁점 문장에서 유형을 고른다", () => {
    expect(classifyCaseTypes(["야당 지지자로 시위에 참가했다가 구금된 사실"])).toContain("political");
    expect(classifyCaseTypes(["이슬람에서 기독교로 개종한 사람의 귀국 시 위험"])).toEqual(expect.arrayContaining(["religion", "return"]));
    expect(classifyCaseTypes(["동성애자에 대한 경찰의 보호 의사"])).toEqual(expect.arrayContaining(["lgbt", "protection"]));
    expect(classifyCaseTypes(["강제결혼을 피해 출국"])).toContain("gender");
  });
  it("아무 유형도 없으면 일반 인권(정치 소스)", () => {
    expect(classifyCaseTypes(["사건 경위"])).toEqual(["political"]);
  });
});

describe("판본·연도 (2.I2)", () => {
  it("판 연도 규칙: 국무부는 같은 해, FH·HRW는 이듬해 판", () => {
    expect(editionFor("covers_same", 2015)).toBe(2015);
    expect(editionFor("covers_prev", 2015)).toBe(2016);
  });

  it("기간에서 처음·끝 연도를 뽑는다", () => {
    expect(periodYears("2015~2017")).toEqual([2015, 2017]);
    expect(periodYears("2019")).toEqual([2019]);
    expect(periodYears(null)).toEqual([]);
    expect(periodYears("최근")).toEqual([]);
  });

  it("사건 시기 판과 최신판을 모두 만든다 (정치 사건)", () => {
    const t = editionTargets({ caseTypes: ["political"], country: "Sampleland", period: "2015~2017", topic: "opposition", now: NOW });
    const labels = t.map((x) => `${x.seriesId}:${x.edition}:${x.covers}`);
    // 국무부: 2015·2017·2025년판 (2025년 상황 = 최신, 2026년 봄 발간)
    expect(labels).toEqual(expect.arrayContaining(["usdos_hr:2015:2015", "usdos_hr:2017:2017", "usdos_hr:2025:2025"]));
    // FH: 2015년 상황 → 2016년판
    expect(labels).toEqual(expect.arrayContaining(["fh_fiw:2016:2015", "fh_fiw:2018:2017", "fh_fiw:2026:2025"]));
    // 정치 사건에 종교자유보고서는 넣지 않는다
    expect(t.some((x) => x.seriesId === "usdos_irf")).toBe(false);
    // 검색어에 판 연도가 들어간다
    expect(t.find((x) => x.seriesId === "usdos_hr" && x.edition === 2015)?.query).toContain('"2015 Country Reports on Human Rights Practices"');
    expect(t.find((x) => x.seriesId === "fh_fiw" && x.edition === 2016)?.query).toContain('"Freedom in the World 2016"');
  });

  it("종교 쟁점의 짧은 범위는 중간 연도판과 시기가 명시된 주제 질의도 찾는다", () => {
    const targets = editionTargets({ caseTypes: ["religion"], country: "Iran", period: "2017~2019", topic: "Christian converts", now: NOW });
    expect(targets.find(t => t.seriesId === "uscirf" && t.covers === 2018)?.query).toContain("USCIRF 2019 Annual Report Iran country chapter");
    expect(targets.find(t => t.seriesId === "landinfo")?.query).toContain("covering 2017 to 2019");
    expect(targets.some(t => t.seriesId === "usdos_hr" && t.covers === 2018)).toBe(false);
  });

  it("아직 안 나온 판은 만들지 않는다", () => {
    const t = editionTargets({ caseTypes: ["political"], country: "X", period: "2026", topic: "t", now: NOW });
    expect(t.every((x) => x.edition === null || x.edition <= 2026)).toBe(true);
    expect(t.some((x) => x.covers === 2026)).toBe(false);
  });

  it("Amnesty 판 이름: 2015년 이후는 Y/Y+1", () => {
    const t = editionTargets({ caseTypes: ["political"], country: "X", period: "2017", topic: "t", now: NOW });
    expect(t.find((x) => x.seriesId === "amnesty_ar" && x.covers === 2017)?.query).toContain("2017/18");
  });

  it("URL·제목에서 다루는 연도를 계산한다 (아카이브 호스트 연도는 무시)", () => {
    expect(coveredYearFromUrl("https://2021-2025.state.gov/reports/2019-country-reports-on-human-rights-practices/x/", "")).toBe(2019);
    expect(coveredYearFromUrl("https://freedomhouse.org/country/x/freedom-world/2016", "")).toBe(2015);
    expect(coveredYearFromUrl("https://www.uscirf.gov/sites/default/files/2020-01/Tier1_IRAN_2019.pdf", "")).toBe(2018);
    expect(coveredYearFromUrl("https://www.uscirf.gov/sites/default/files/2020-01/Tier1_IRAN.pdf", "Iran Chapter - 2019 Annual Report")).toBe(2018);
    expect(coveredYearFromUrl("https://www.uscirf.gov/sites/default/files/2020-01/Tier1_IRAN.pdf", "Iran Chapter")).toBeNull();
    expect(coveredYearFromUrl("https://example.org/a", "")).toBeNull();
  });
});

describe("쟁점 핵심어", () => {
  it("국가명·불용어를 빼고 복수형을 정리한다", () => {
    expect(issueKeywords(["Christian converts in Sampleland face arrest on return", "house churches"], "Sampleland")).toEqual(
      expect.arrayContaining(["christian", "convert", "arrest", "return", "house", "church"]),
    );
    expect(issueKeywords(["Sampleland situation"], "Sampleland")).toEqual([]);
  });
});

describe("소스 판별", () => {
  it("도메인으로 시리즈·출처 등급을 정한다", () => {
    expect(seriesForUrl("https://www.state.gov/reports/2019-country-reports-on-human-rights-practices/x/")?.id).toBe("usdos_hr");
    expect(seriesForUrl("https://www.state.gov/reports/2019-report-on-international-religious-freedom/x/")?.id).toBe("usdos_irf");
    // 경로로 시리즈를 알 수 없는 state.gov 페이지: 판본 판별은 안 하지만 발행기관·등급은 안다
    expect(seriesForUrl("https://www.state.gov/press/x")).toBeNull();
    expect(tierForUrl("https://www.state.gov/press/x")).toBe("gov_io");
    expect(tierForUrl("https://www.hrw.org/world-report/2020")).toBe("ngo_major");
    expect(tierForUrl("https://www.reuters.com/world/x")).toBe("news_international");
    expect(tierForUrl("https://www.ecoi.net/en/document/1")).toBeNull();
    expect(tierForUrl("https://www.gov.uk/government/publications/x")).toBe("gov_io");
  });
  it("검색엔진·SNS·위키는 근거로 쓰지 않는다", () => {
    expect(isBlocked("https://en.wikipedia.org/wiki/X")).toBe(true);
    expect(isBlocked("https://m.facebook.com/x")).toBe(true);
    expect(isBlocked("https://www.hrw.org/x")).toBe(false);
  });
});

it("Refworld의 판례·타 기관 보고서는 UNHCR 자료로 잡지 않는다", () => {
  expect(seriesForUrl("https://www.refworld.org/jurisprudence/caselaw/gbrutiac/2020/123137")).toBeNull();
  expect(seriesForUrl("https://www.refworld.org/reference/annualreport/amnesty/2018/120523")).toBeNull();
  expect(seriesForUrl("https://www.refworld.org/policy/legalguidance/unhcr/2004/en/32412")?.id).toBe("unhcr");
});

describe("연례 보고서 판 규칙의 적용 범위", () => {
  it("같은 사이트의 개별 문서에는 판 규칙을 붙이지 않는다", () => {
    expect(coveredYearFromUrl("https://www.amnesty.org/en/documents/mde13/8981/2018/en/", "Iran: Christians sentenced")).toBeNull();
    expect(coveredYearFromUrl("https://www.hrw.org/news/2019/05/01/iran-arrests", "Iran arrests")).toBeNull();
    expect(coveredYearFromUrl("https://www.hrw.org/world-report/2020/country-chapters/iran", "World Report 2020: Iran")).toBe(2019);
    expect(coveredYearFromUrl("https://freedomhouse.org/country/iran/freedom-world/2020", "Freedom in the World 2020")).toBe(2019);
  });

  it("판과 맞지 않는 발행 연도를 걸러 낸다", () => {
    const fh = "https://freedomhouse.org/country/iran/freedom-world/2019";
    // 2019년판은 2019년에 나온다 — 페이지를 옮긴 2020년 날짜는 발행일이 아니다
    expect(plausiblePublicationYear(fh, "Freedom in the World 2019", 2020)).toBe(false);
    expect(plausiblePublicationYear(fh, "Freedom in the World 2019", 2019)).toBe(true);
    // 판 규칙을 모르는 문서는 따지지 않는다
    expect(plausiblePublicationYear("https://example.org/news/1", "News", 2020)).toBe(true);
  });
});
