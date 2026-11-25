import { expect, it, vi } from "vitest";
import { chooseForCollection, discover, mergeCandidates, verifiedCandidates, type Candidate } from "../discover";
import type { ResearchPlan } from "../plan";
import { coveredYearFromUrl, editionTargets, publisherForUrl, tierForUrl } from "../sources";
import { VERIFIED_SOURCES } from "../verifiedSources";

vi.mock("../openai", () => ({
  structured: vi.fn().mockRejectedValue(new Error("search unavailable")),
}));

const now = new Date("2026-11-25");
const plan: ResearchPlan = {
  countryEn: "Iran",
  regionEn: null,
  period: "2022",
  editions: editionTargets({ country: "Iran", period: "2022", caseTypes: ["religion"], topic: "", now }),
  issues: [
    { issueId: "conversion", issueText: "", englishIssue: "Christian converts face persecution", topic: "Christian conversion", caseTypes: ["religion"], queries: [] },
    { issueId: "protest", issueText: "", englishIssue: "Protest participants face detention", topic: "protest participation", caseTypes: ["political"], queries: [] },
  ],
};
const iranHumanRightsPage = "https://2021-2025.state.gov/reports/2022-country-reports-on-human-rights-practices/iran/";

it("웹 검색 실패에도 해당 국가·연도·쟁점의 등록 문서를 발견한다", async () => {
  const { candidates, failedBatches } = await discover({ apiKey: "test", model: "test", embeddingModel: "test" }, plan);
  expect(failedBatches).toBeGreaterThan(0);
  expect(candidates.map((c) => c.seriesId).sort()).toEqual(["dfat", "usdos_hr", "usdos_irf"]);
  expect(candidates.find((c) => c.seriesId === "usdos_irf")).toMatchObject({ targetCovers: 2022, issueIds: ["conversion"] });
  expect(candidates.every((c) => c.verified && c.url.endsWith(".pdf"))).toBe(true);
});

it("검색에서 나온 HTML 주소와 등록한 PDF가 같은 문서면 한 건으로 수집한다", () => {
  const found: Candidate = {
    url: iranHumanRightsPage, title: "Iran", issueIds: ["other"], query: "Iran 2022",
    seriesId: "usdos_hr", targetCovers: 2022, verified: true, priority: 0,
  };
  const candidates = mergeCandidates([...verifiedCandidates(plan), found]);
  const chosen = chooseForCollection(candidates, { max: 3, perIssueMin: 1, countryEn: "Iran", periodText: "2022", now });
  const reports = chosen.filter((c) => c.seriesId === "usdos_hr");
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({ url: expect.stringContaining("415610_IRAN-2022-HUMAN-RIGHTS-REPORT.pdf"), issueIds: ["conversion", "protest", "other"] });
  expect(coveredYearFromUrl(reports[0].url, reports[0].title)).toBe(2022);
});

it("게재본으로 연결해도 원 발행기관과 원 보고서의 등급을 사용한다", () => {
  const afghan = verifiedCandidates({
    ...plan, countryEn: "Afghanistan", period: "2016",
    issues: [{ ...plan.issues[0], englishIssue: "Return and eligibility for Afghan asylum seekers", caseTypes: ["return"] }],
  });
  const archive = afghan.find((c) => c.title.includes("Eligibility Guidelines (2016)"));
  expect(archive?.url).toBe("https://fln.dk/media/n5ffe1kc/afgh-634.pdf");
  expect(afghan.some((c) => c.title.includes("Eligibility Guidelines (2018)"))).toBe(false);
  expect(publisherForUrl(archive!.url)).toBe("UNHCR");
  expect(tierForUrl(archive!.url)).toBe("gov_io");
  expect(VERIFIED_SOURCES).toHaveLength(21);
});
