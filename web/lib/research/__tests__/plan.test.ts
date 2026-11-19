import { describe, expect, it } from "vitest";
import { chooseForCollection, mergeCandidates, planQueries, prioritize, type Candidate } from "../discover";
import { parsePlan, safeQuery, type ResearchPlan } from "../plan";

const NOW = new Date("2026-11-18T00:00:00Z");
const cand = (url: string, o: Partial<Candidate> = {}): Candidate => ({
  url, title: "", query: "q", issueIds: ["1"], seriesId: null, targetCovers: null, verified: true, priority: 0, ...o,
});

describe("검색어 비식별 검사", () => {
  it("자리표시자·한글·정확한 날짜·개인정보 후보가 있으면 내보내지 않는다", () => {
    expect(safeQuery("Sampleland opposition supporters detention 2019")).toBe(true);
    expect(safeQuery("[이름1] arrested Sampleland")).toBe(false);
    expect(safeQuery("Sampleland 야당 구금")).toBe(false);
    expect(safeQuery("arrest 2019-03-14 Sampleland")).toBe(false);
    expect(safeQuery("arrest 14 March 2019 Sampleland")).toBe(false);
    expect(safeQuery("arrest March 14, 2019 Sampleland")).toBe(false);
    expect(safeQuery("contact 010-1234-5678")).toBe(false);
    expect(safeQuery("ab")).toBe(false);
  });
});

describe("계획 파싱", () => {
  it("형식이 틀리면 null", () => {
    expect(parsePlan({})).toBeNull();
    expect(parsePlan({ country_en: "X", region_en: null, issues: [{ id: "1" }] })).toBeNull();
    const ok = parsePlan({ country_en: " X ", region_en: "", issues: [{ id: "1", english_issue: "e", topic: "t", queries: [{ text: "q", kind: "news" }, { bad: 1 }] }] });
    expect(ok?.country_en).toBe("X");
    expect(ok?.region_en).toBeNull();
    expect(ok?.issues[0].queries).toHaveLength(1);
  });
});

describe("발견 후보 정리·우선순위", () => {
  it("같은 URL은 합치고 근거로 쓰지 않는 도메인은 뺀다", () => {
    const m = mergeCandidates([
      cand("https://www.hrw.org/a/", { issueIds: ["1"] }),
      cand("https://hrw.org/a", { issueIds: ["2"], verified: false }),
      cand("https://en.wikipedia.org/wiki/X"),
      cand("javascript:alert(1)"),
    ]);
    expect(m).toHaveLength(1);
    expect(m[0].issueIds).toEqual(["1", "2"]);
  });

  it("요청한 연도판이 다른 연도판보다 앞선다 (판본 불일치 방지)", () => {
    const right = cand("https://www.state.gov/reports/2015-country-reports-on-human-rights-practices/sampleland/", { targetCovers: 2015 });
    const wrong = cand("https://www.state.gov/reports/2021-country-reports-on-human-rights-practices/sampleland/", { targetCovers: 2015 });
    expect(prioritize(right, { periodText: "2015", now: NOW })).toBeGreaterThan(prioritize(wrong, { periodText: "2015", now: NOW }));
  });

  it("검색 출처에서 확인되지 않은 URL은 뒤로", () => {
    expect(prioritize(cand("https://www.hrw.org/a"), { periodText: null, now: NOW })).toBeGreaterThan(prioritize(cand("https://www.hrw.org/b", { verified: false }), { periodText: null, now: NOW }));
  });

  it("같은 판은 국가별 장 하나만, 쟁점마다 최소 수만큼 고른다", () => {
    const list = [
      cand("https://freedomhouse.org/sites/default/files/FIW2016_book.pdf", { seriesId: "fh_fiw", targetCovers: 2015 }),
      cand("https://freedomhouse.org/country/sampleland/freedom-world/2016", { seriesId: "fh_fiw", targetCovers: 2015 }),
      cand("https://www.reuters.com/x", { issueIds: ["2"] }),
      cand("https://www.irb-cisr.gc.ca/rir?doc=1"),
    ];
    const chosen = chooseForCollection(list, { max: 3, perIssueMin: 1, periodText: "2015", countryEn: "Sampleland", now: NOW });
    const urls = chosen.map((c) => c.url);
    expect(urls).toContain("https://freedomhouse.org/country/sampleland/freedom-world/2016");
    expect(urls).not.toContain("https://freedomhouse.org/sites/default/files/FIW2016_book.pdf");
    expect(urls).toContain("https://www.reuters.com/x"); // 쟁점 2 최소 1건
  });

  it("USCIRF 국가별 장이 발견되면 높은 점수의 전권이 수집 기회를 차지하지 않는다", () => {
    const full = cand("https://www.uscirf.gov/sites/default/files/USCIRF%202020%20Annual%20Report.pdf", {
      title: "2020 Annual Report Full Version", seriesId: "uscirf", targetCovers: 2019,
    });
    const chapter = cand("https://www.uscirf.gov/sites/default/files/Tier1_IRAN_2019.pdf", {
      title: "Iran Chapter - 2019 Annual Report", seriesId: "uscirf",
    });
    const recent = cand("https://www.uscirf.gov/sites/default/files/USCIRF_2026_IRAN.pdf", {
      title: "2026 Annual Report - Iran Chapter", seriesId: "uscirf",
    });
    const ctx = { max: 2, perIssueMin: 1, periodText: "2018~2019", countryEn: "Iran", now: NOW };
    expect(chooseForCollection([full, recent, chapter], ctx).map((c) => c.url)).toEqual([chapter.url, recent.url]);
    expect(chooseForCollection([full], ctx).map((c) => c.url)).toEqual([full.url]);
  });

  it("EUAA 보고서 PDF를 같은 보고서 소개 페이지보다 먼저 수집한다", () => {
    const page = cand("https://www.euaa.europa.eu/publications/coi-report-eritrea-national-service-exit-and-return", {
      title: "COI Report - Eritrea: National Service, Exit, and Return", seriesId: "euaa",
    });
    const pdf = cand("https://www.euaa.europa.eu/sites/default/files/publications/2019_EASO_COI_Eritrea_National_service_exit_and_return.pdf", {
      title: "EASO Country of Origin Information Report – Eritrea: National Service, Exit, and Return", seriesId: "euaa",
    });
    const ctx = { max: 2, perIssueMin: 1, periodText: "2016~2019", countryEn: "Eritrea", now: NOW };
    expect(chooseForCollection([page, pdf], ctx).map((c) => c.url)).toEqual([pdf.url]);
    expect(chooseForCollection([page], ctx).map((c) => c.url)).toEqual([page.url]);
  });

  it("국무부 종교자유보고서와 인권보고서를 다른 시리즈로 본다 (같은 해 판끼리 중복 제거되지 않게)", () => {
    const hr = cand("https://2017-2021.state.gov/reports/2018-country-reports-on-human-rights-practices/sampleland/", { seriesId: "usdos_hr" });
    const irf = cand("https://2021-2025.state.gov/reports/2018-report-on-international-religious-freedom/sampleland/", { seriesId: "usdos_irf" });
    const chosen = chooseForCollection([hr, irf], { max: 5, perIssueMin: 0, periodText: "2018", countryEn: "Sampleland", now: NOW });
    expect(chosen.map((c) => c.url).sort()).toEqual([hr.url, irf.url].sort());
  });

  it("종교 사건이면 종교자유보고서가, 제목이 쟁점 핵심어와 맞는 문서가 앞선다", () => {
    const ctx = { periodText: "2018", caseTypes: ["religion" as const], now: NOW, issueKeywords: new Map([["1", ["christian", "convert", "return"]]]) };
    const hr = cand("https://2017-2021.state.gov/reports/2018-country-reports-on-human-rights-practices/sampleland/");
    const irf = cand("https://2021-2025.state.gov/reports/2018-report-on-international-religious-freedom/sampleland/");
    expect(prioritize(irf, ctx)).toBeGreaterThan(prioritize(hr, ctx));
    const onTopic = cand("https://www.bailii.org/uk/cases/UKUT/IAC/2020/46.html", { title: "PS (Christianity - risk) Sampleland CG: converts on return" });
    const offTopic = cand("https://www.bailii.org/uk/cases/UKUT/IAC/2020/47.html", { title: "Unrelated tax appeal" });
    expect(prioritize(onTopic, ctx)).toBeGreaterThan(prioritize(offTopic, ctx));
  });

  it("판본 질의는 모든 쟁점에 공유하고 같은 질의는 합친다", () => {
    const plan: ResearchPlan = {
      countryEn: "X", regionEn: null,
      editions: [{ seriesId: "usdos_hr", seriesName: "s", edition: 2015, covers: 2015, label: "l", query: "Q1" }],
      issues: [
        { issueId: "1", issueText: "a", englishIssue: "a", topic: "t", caseTypes: ["political"], queries: [{ text: "q2", kind: "news", seriesId: null }] },
        { issueId: "2", issueText: "b", englishIssue: "b", topic: "t", caseTypes: ["political"], queries: [{ text: "Q2", kind: "news", seriesId: null }] },
      ],
    };
    const qs = planQueries(plan);
    expect(qs).toHaveLength(2);
    expect(qs[0].issueIds).toEqual(["1", "2"]);
    expect(qs[1].issueIds).toEqual(["1", "2"]);
  });
});
