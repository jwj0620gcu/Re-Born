import { expect, it } from "vitest";
import { publishedMirrorQuery, samePublishedAddress, searchedMirrorRecords } from "../publicMirror";

it("실제로 검색된 ecoi 문서 기록만 확인 후보로 쓴다", () => {
  const record = "https://www.ecoi.net/en/document/100.html";
  const attachment = "https://www.ecoi.net/en/file/local/100/report.pdf";
  expect(searchedMirrorRecords([record, attachment, "https://www.ecoi.net/en/document/200.html",
    "https://ecoi.net.other.example/en/document/300.html"], [{ url: attachment, title: "" }])).toEqual([record]);
});

it("공개 문서 주소를 비교할 때 연도·언어·파일 경로의 대소문자는 유지한다", () => {
  const report = "https://www.refworld.org/policy/countrypos/unhcr/2024/en/147710";
  expect(samePublishedAddress(report, report.replace("www.", "").replace("/en/", "/") + "?lang=en")).toBe(true);
  expect(samePublishedAddress(report, report + "?lang=es")).toBe(false);
  expect(samePublishedAddress(report, report.replace("2024", "2025"))).toBe(false);
  expect(samePublishedAddress("https://example.org/Report.pdf", "https://example.org/report.pdf")).toBe(false);
});

it("후속 검색에는 공개 문서 제목·호스트만 사용한다", () => {
  const candidate = {
    title: "A public country report", url: "https://example.org/report.pdf?tracking=hidden",
    query: "original query", issueIds: ["1"], seriesId: null, targetCovers: null, verified: true, priority: 0,
  };
  expect(publishedMirrorQuery(candidate)).toBe('"A public country report" example.org site:ecoi.net');
  expect(publishedMirrorQuery({ ...candidate, verified: false })).toBeUndefined();
  expect(publishedMirrorQuery({ ...candidate, title: "[이름1] 관련 국가 보고서" })).toBeUndefined();
});
