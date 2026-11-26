import { describe, expect, it } from "vitest";
import { archivedPublication, articlePublisher, documentPublication, labelledPublication, normalizePublicationDate } from "../publication";
import type { Paragraph } from "../types";

const html = (finalUrl: string, body: string) => documentPublication({
  finalUrl, kind: "html", bytes: new TextEncoder().encode(body), paragraphs: [],
});
const pdf = (finalUrl: string, lines: string[], officialAttachmentTitle?: string) => documentPublication({
  finalUrl, kind: "pdf", bytes: new Uint8Array(), officialAttachmentTitle,
  paragraphs: lines.map((text, i): Paragraph => ({
    paraId: i + 1, page: 1, pageEnd: null, text, fragment: false, heading: true, footnote: false,
  })),
});

describe("출처별 발행일 확인", () => {
  it("미 국무부 판본의 대상 연도와 공개일을 구별한다", () => {
    expect(html("https://2021-2025.state.gov/reports/2023-country-reports-on-human-rights-practices/iran/", "")).toBe("2024-04-22");
    expect(html("https://2021-2025.state.gov/reports/2023-report-on-international-religious-freedom/iran/", "")).toBe("2024-06-26");
    expect(html("https://example.com/reports/2023-country-reports-on-human-rights-practices/iran/", "")).toBeNull();
  });

  it("IRB 원문 번호와 머리말의 발행일을 확인한다", () => {
    const url = "https://www.irb-cisr.gc.ca/en/country-information/rir/Pages/index.aspx";
    const body = '<script type="application/ld+json">{"datePublished":"2024-04-01"}</script>' +
      '<div id="test_pnlSingleDocument"><div>14 February 2025</div><br><div><strong>IRN202201.FE</strong></div></div>';
    expect(html(url + "?doc=459015", body)).toBe("2025-02-14");
    expect(html(url, body)).toBeNull();
  });

  it("영국 CPIN 공식 첨부 제목과 PDF 표지에서 확인된 월까지만 기록한다", () => {
    const url = "https://assets.publishing.service.gov.uk/media/abc/iran.pdf";
    expect(pdf(url, [], "Country bulletin, Iran, May 2026")).toBe("2026-05");
    expect(pdf(url, ["Country Policy and Information Note", "Version 2.0", "June 2025"])).toBe("2025-06");
    expect(pdf(url, ["Country Policy and Information Note Iran: Monitoring Version 2.0 June 2025"])).toBe("2025-06");
    expect(pdf("https://reports.example/iran.pdf", ["Country Policy and Information Note", "June 2025"])).toBeNull();
    expect(html("https://www.gov.uk/government/publications/iran-country-policy-and-information-notes/iran-report-accessible",
      '<meta property="article:published_time" content="2025-01-12"><h1>Country policy and information note, Iran, June 2025 (accessible)</h1>')).toBe("2025-06");
  });

  it("일반 원문의 발행일 표시를 읽고 수정일이나 조사기간은 발행일로 쓰지 않는다", () => {
    expect(pdf("https://reports.example/report.pdf", ["Publication date", "December 16, 2025"])).toBe("2025-12-16");
    expect(pdf("https://reports.example/report.pdf", ["Last updated 12 February 2025", "Coverage: June 2024"])).toBeNull();
    expect(html("https://reports.example/article", '<meta property="article:modified_time" content="2025-06-10">')).toBeNull();
    expect(html("https://reports.example/article", '<meta property="article:published_time" content="2025-06-10">')).toBe("2025-06-10");
  });

  it("공식 연례 보고서 발표일을 여러 국가 장에 적용한다", () => {
    const meta = (date: string) => `<meta property="article:published_time" content="${date}">`;
    expect(html("https://freedomhouse.org/country/nigeria/freedom-world/2019", meta("2020-02-28"))).toBe("2019-02-04");
    expect(html("https://www.hrw.org/world-report/2020/country-chapters/ethiopia", meta("2019-12-12"))).toBe("2020-01-14");
    expect(html("https://www.hrw.org/world-report/2023/country-chapters/afghanistan", "")).toBe("2023-01-12");
    expect(html("https://freedomhouse.org/country/pakistan/freedom-world/2025", "")).toBe("2025-02-26");
    expect(html("https://freedomhouse.org/country/ghana/freedom-world/2019", meta("2019-02-05"))).toBe("2019-02-05");
    expect(html("https://freedomhouse.org/country/ghana/freedom-world/2018", "")).toBeNull();
    expect(html("https://example.org/world-report/2020/country-chapters/ethiopia", "")).toBeNull();
    expect(html("https://www.hrw.org/world-report/2020/country-chapters/ethiopia/updates", "")).toBeNull();
  });

  it("보고서 계열과 발표 월이 일치하는 국무부의 공식 PDF 경로만 인정한다", () => {
    const url = "https://2017-2021.state.gov/wp-content/uploads/";
    const hrr = "2020/03/NIGERIA-2019-HUMAN-RIGHTS-REPORT.pdf";
    const irf = "2020/06/PAKISTAN-2019-INTERNATIONAL-RELIGIOUS-FREEDOM-REPORT.pdf";
    expect(pdf(url + hrr, [])).toBe("2020-03-11");
    expect(pdf(url + irf, [])).toBe("2020-06-10");
    expect(pdf(url + hrr.replace("2020/03", "2021/03"), [])).toBeNull();
    expect(pdf("https://example.org/wp-content/uploads/" + hrr, [])).toBeNull();
    expect(html(url + hrr, "")).toBeNull();
  });

  it("시맨틱 게시일을 읽고 수정일이나 표시용 날짜는 쓰지 않는다", () => {
    const url = "https://reports.example/article";
    const time = '<time datetime="2025-06-10" itemprop="datePublished">June 10, 2025</time>';
    expect(html(url, time)).toBe("2025-06-10");
    expect(html(url, time.replace("datePublished", "dateModified"))).toBeNull();
    expect(html(url, time.replace('itemprop="datePublished"', ""))).toBeNull();
  });

  it("게재본의 등록일과 발행일을 구별한다", () => {
    expect(html("https://www.ecoi.net/en/document/2130459.html", `
      <div class="document-metadata" data-ecoi-id="2130459"><dl>
        <dt>Published:</dt><dd>September 2025</dd>
        <dt>Available on ecoi.net since:</dt><dd>26 September 2025</dd>
      </dl></div>`)).toBe("2025-09");
    expect(html("https://data.unhcr.org/en/documents/details/121254", `
      <table><tr><th>Publish Date:</th><td>24 February 2026 (9 months ago)</td></tr>
      <tr><th>Upload Date:</th><td>2 March 2026 (8 months ago)</td></tr></table>`)).toBe("2026-02-24");
  });

  it("표지의 발행 위치를 우선해 다른 날짜와 구별한다", () => {
    expect(pdf("https://coi.euaa.europa.eu/report.pdf", [
      "Date of completion 20 December 2021 Query Code Q45-2021", "Accessed 4 July 2020",
    ])).toBe("2021-12-20");
    expect(pdf("https://digitallibrary.un.org/report.pdf", [
      "Distr.: General and Other Cruel, Inhuman 15 September 2021", "Date of decision: 21 July 2021",
    ])).toBe("2021-09-15");
    expect(pdf("https://www.ecoi.net/en/file/local/1426113/iran.pdf", [
      "Country Policy and Information Note", "Version 4.0 March 2018", "An organisation was formed in March 2009",
    ])).toBe("2018-03");
    expect(pdf("https://example.org/report.pdf", [
      "Date of completion 20 December 2021", "Date of decision: 21 July 2021",
    ])).toBeNull();
  });

  it("여러 언어의 명시 날짜를 같은 정밀도의 ISO 값으로 저장한다", () => {
    expect(labelledPublication("Published Online\n18 January 2019")).toBe("2019-01-18");
    expect(normalizePublicationDate("7 juin 2018")).toBe("2018-06-07");
    expect(normalizePublicationDate("7. Juni 2018")).toBe("2018-06-07");
    expect(normalizePublicationDate("JAN 2020")).toBe("2020-01");
    expect(normalizePublicationDate("24 JULY 2023")).toBe("2023-07-24");
    expect(normalizePublicationDate("31 February 2023")).toBeNull();
  });

  it("HTML 기사에서 명시한 사이트 이름만 발행처 보완에 쓴다", () => {
    const head = '<meta property="og:site_name" content="Example Agency">';
    expect(articlePublisher(`<head>${head}<meta property="og:type" content="article"></head>`)).toBe("Example Agency");
    expect(articlePublisher(`<head>${head}</head>`)).toBeNull();
  });

  it("창고 날짜는 다시 받은 원문의 해시와 일치할 때 사용한다", () => {
    const saved = { sha256: "a".repeat(64), published: "2024-04-22" };
    expect(archivedPublication(saved, saved.sha256)).toBe("2024-04-22");
    expect(archivedPublication(saved, "b".repeat(64))).toBeNull();
    expect(archivedPublication({ ...saved, published: "2025-02-31" }, saved.sha256)).toBeNull();
  });
});
