import { describe, expect, it, vi } from "vitest";
import { chooseForCollection, discover, mergeCandidates, planQueries, prioritize, type Candidate } from "../discover";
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

  it("EUAA PDF 별칭을 합쳐도 검색에서 확인한 공식 호스트와 쟁점 양쪽을 보존한다", () => {
    const alias = cand("https://euaa.europa.eu/sites/default/files/report.pdf", { issueIds: ["1"] });
    const official = cand("https://www.euaa.europa.eu/sites/default/files/report.pdf", { issueIds: ["2"] });
    for (const order of [[alias, official], [official, alias]]) {
      const [result] = mergeCandidates(order);
      expect(result.url).toBe(official.url);
      expect(result.issueIds.slice().sort()).toEqual(["1", "2"]);
    }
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
    expect(chooseForCollection([full, recent, chapter], { ...ctx, max: 3 }).map(c => c.url)).toContain(full.url);
    const sameEdition = { ...full, title: "2019 Annual Report Full Version", targetCovers: 2018 };
    expect(chooseForCollection([sameEdition, recent, chapter], { ...ctx, max: 3 }).map(c => c.url)).toEqual([chapter.url, recent.url]);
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

  it("요청 시기에 든 EASO PDF 중 마감 시기에 가까운 자료를 먼저 시도한다", () => {
    const older = cand("https://www.euaa.europa.eu/sites/default/files/publications/COI-%20Eritrea-Dec2016_LR.pdf",
      { title: "Eritrea: National Service and Illegal Exit", seriesId: "euaa" });
    const later = cand("https://www.euaa.europa.eu/sites/default/files/publications/2019_EASO_COI_Eritrea_National_service_exit_and_return.pdf",
      { title: "Eritrea: National Service, Exit, and Return", seriesId: "euaa" });
    const ctx = { max: 1, perIssueMin: 1, periodText: "2016~2019", countryEn: "Eritrea", now: NOW };
    expect(chooseForCollection([older, later], ctx).map(c => c.url)).toEqual([later.url]);
    expect(chooseForCollection([later, older], { ...ctx, periodText: "2016" }).map(c => c.url)).toEqual([older.url]);
  });

  it("국무부 종교자유보고서와 인권보고서를 다른 시리즈로 본다 (같은 해 판끼리 중복 제거되지 않게)", () => {
    const hr = cand("https://2017-2021.state.gov/reports/2018-country-reports-on-human-rights-practices/sampleland/", { seriesId: "usdos_hr" });
    const irf = cand("https://2021-2025.state.gov/reports/2018-report-on-international-religious-freedom/sampleland/", { seriesId: "usdos_irf" });
    const chosen = chooseForCollection([hr, irf], { max: 5, perIssueMin: 0, periodText: "2018", countryEn: "Sampleland", now: NOW });
    expect(chosen.map((c) => c.url).sort()).toEqual([hr.url, irf.url].sort());
  });

  it("공통 보고서가 상위여도 쟁점 전용 문서는 초기 수집 순서에 한 건씩 배정한다", () => {
    const general = cand("https://www.state.gov/reports/2019-country-reports-on-human-rights-practices/sampleland/",
      { title: "2019 Country Reports on Human Rights Practices: Sampleland", issueIds: ["1", "2"] });
    const religion = cand("https://landinfo.no/asset/1/1/religion.pdf",
      { title: "Sampleland religious practice", issueIds: ["1"] });
    const protests = cand("https://irb-cisr.gc.ca/en/country-information/rir/Pages/index.aspx?doc=1",
      { title: "Sampleland arrests at protests", issueIds: ["2"] });
    const ctx = { max: 3, perIssueMin: 1, periodText: "2019", countryEn: "Sampleland", now: NOW };
    expect(chooseForCollection([general, religion, protests], ctx).slice(0, 2).map(doc => doc.url))
      .toEqual([religion.url, protests.url]);
    expect(chooseForCollection([general, religion, protests], { ...ctx, perIssueMin: 0 })[0].url).toBe(general.url);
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


it("앞쪽 검색 묶음에서 쟁점별 전문 기관을 번갈아 다루고 연도판을 맞는 쟁점에만 붙인다", () => {
  const plan: ResearchPlan = {
    countryEn: "Iran", regionEn: null,
    editions: [
      { seriesId: "usdos_hr", seriesName: "Human Rights", edition: 2018, covers: 2018, label: "HR", query: "2018 Human Rights Annual Report Iran" },
      { seriesId: "uscirf", seriesName: "USCIRF", edition: 2019, covers: 2018, label: "USCIRF", query: "USCIRF 2019 Iran" },
    ],
    issues: [
      { issueId: "1", issueText: "x", englishIssue: "x", topic: "religion", caseTypes: ["religion"],
        queries: [{ text: "Landinfo religion Iran", kind: "edition", seriesId: "landinfo" }] },
      { issueId: "2", issueText: "y", englishIssue: "y", topic: "protests", caseTypes: ["political"],
        queries: [{ text: "EUAA protests Iran", kind: "edition", seriesId: "euaa" }] },
    ],
  };
  const queries = planQueries(plan);
  expect(queries.map(q => [q.seriesId, q.issueIds])).toEqual([
    ["landinfo", ["1"]], ["euaa", ["2"]], ["uscirf", ["1"]], ["usdos_hr", ["1", "2"]],
  ]);
});

it("전문 연례보고서 검색에서 확인된 다른 판을 해당 연도판으로 수집하지 않는다", async () => {
  const right = "https://www.uscirf.gov/sites/default/files/2020-01/Tier1_IRAN_2019.pdf";
  const wrong = "https://www.uscirf.gov/sites/default/files/2021-04/Iran_AR2021.pdf";
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    output: [
      { type: "web_search_call", action: { sources: [{ url: right }, { url: wrong }] } },
      { type: "message", content: [{ type: "output_text", text: JSON.stringify({ docs: [
        { url: wrong, title: "2021 Annual Report Iran", query_no: 1 },
        { url: right, title: "2019 Annual Report Iran", query_no: 1 },
      ] }) }] },
    ],
  }));
  vi.stubGlobal("fetch", fetchMock);
  try {
    const plan: ResearchPlan = {
      countryEn: "Iran", regionEn: null,
      editions: [{ seriesId: "uscirf", seriesName: "USCIRF", edition: 2019, covers: 2018, label: "USCIRF", query: "USCIRF 2019 Iran" }],
      issues: [{ issueId: "1", issueText: "x", englishIssue: "x", topic: "religion", caseTypes: ["religion"], queries: [] }],
    };
    const result = await discover({ apiKey: "mock", model: "mock", embeddingModel: "mock" }, plan);
    const uscirf = result.candidates.filter(c => c.seriesId === "uscirf");
    expect(uscirf.map(c => [c.url, c.targetCovers, c.verified])).toEqual([[right, 2018, true]]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("쟁점별 UK CPIN·캐나다 IRB·EUAA 질의를 연례보고서보다 먼저 배치한다", () => {
  const ids = ["landinfo", "euaa", "irb_rir", "uk_cpin"];
  const plan: ResearchPlan = {
    countryEn: "Iran", regionEn: null,
    editions: [{ seriesId: "uscirf", seriesName: "USCIRF", edition: 2020, covers: 2019, label: "USCIRF", query: "USCIRF Iran 2020" }],
    issues: ["Christian converts", "Baha'i arrests"].map((topic, i) => ({
      issueId: String(i + 1), issueText: topic, englishIssue: topic, topic, caseTypes: ["religion"],
      queries: ids.map(seriesId => ({ text: `${seriesId} Iran ${topic}`, kind: "edition", seriesId })),
    })),
  };
  expect(planQueries(plan).slice(0, 6).map(q => [q.seriesId, q.issueIds[0]])).toEqual([
    ["uk_cpin", "1"], ["uk_cpin", "2"], ["irb_rir", "1"], ["irb_rir", "2"], ["euaa", "1"], ["euaa", "2"],
  ]);
});

it("좁은 수집 예산에서 쟁점이 비슷한 후보라면 같은 기관 문서보다 독립된 기관을 먼저 읽는다", () => {
  const first = cand("https://www.irb-cisr.gc.ca/en/country-information/rir/Pages/index.aspx?doc=1",
    { title: "Eritrea: detention of draft evaders on return" });
  const second = cand("https://irb.gc.ca/en/country-information/rir/Pages/index.aspx?doc=2",
    { title: "Eritrea: draft evaders detention and treatment on return" });
  const another = cand("https://www.gov.uk/government/publications/eritrea-country-policy-and-information-notes/draft-evaders",
    { title: "Eritrea: detention and treatment of draft evaders on return" });
  const unrelated = cand("https://www.euaa.europa.eu/sites/default/files/eritrea-housing.pdf",
    { title: "Eritrea: housing market" });
  const ctx = { max: 2, perIssueMin: 2, countryEn: "Eritrea", periodText: "2019", now: NOW,
    caseTypes: ["conflict" as const, "return" as const],
    issueKeywords: new Map([["1", ["detention", "draft", "evader", "return"]]]) };
  expect(chooseForCollection([first, second, another, unrelated], ctx).map(c => c.url)).toEqual([first.url, another.url]);
  expect(chooseForCollection([first, second, unrelated], ctx).map(c => c.url)).toEqual([first.url, second.url]);
});

it("운영 수집기로 원문을 받을 수 있는 경로를 발견 전용 주소보다 우선한다", () => {
  const state = cand("https://2021-2025.state.gov/reports/2023-report-on-international-religious-freedom/iran/", {
    title: "2023 Report on International Religious Freedom: Iran", seriesId: "usdos_irf", targetCovers: 2023,
  });
  const cpin = cand("https://www.gov.uk/government/publications/iran-country-policy-and-information-notes/christian-converts", {
    title: "Iran: Christian converts and house churches", seriesId: "uk_cpin",
  });
  const ctx = { max: 2, perIssueMin: 1, countryEn: "Iran", periodText: "2023", now: NOW, caseTypes: ["religion" as const],
    canCollect: (url: string) => url === cpin.url };
  expect(chooseForCollection([state, cpin], ctx).map(c => c.url)).toEqual([cpin.url, state.url]);
});

it("쟁점 시기를 다루는 같은 출처의 여러 연도판을 수집 후보에 남긴다", () => {
  const reports = [2023, 2024, 2025].map(year => cand(`https://freedomhouse.org/country/iran/freedom-world/${year}`, {
    seriesId: "fh_fiw", title: `Freedom in the World ${year} Iran`,
  }));
  const ctx = { max: 3, perIssueMin: 2, countryEn: "Iran", periodText: "2022~2024", now: NOW };
  expect(chooseForCollection(reports, ctx).map(c => c.url)).toEqual(reports.map(c => c.url));
});
