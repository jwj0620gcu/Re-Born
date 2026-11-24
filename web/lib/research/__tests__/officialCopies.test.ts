import { expect, it } from "vitest";
import { handbookCopyForTitle, paragraphsInOfficialCopy, relatedUnReportFor, scopedOfficialCopyFor } from "../officialCopies";
import type { Paragraph } from "../types";

const paragraph = (paraId: number, page: number, text: string): Paragraph => ({
  paraId, page, pageEnd: page, text, fragment: false, heading: false, footnote: false,
});

it("UNHCR 제6호로 발견한 합본은 지정된 물리적 PDF 쪽에서만 발췌한다", () => {
  const url = "https://digitallibrary.un.org/nanna/record/752983/files/4f33c8d92.pdf?version=1";
  const copy = handbookCopyForTitle(url, "Guidelines on International Protection No. 6")!;
  const inside = paragraph(2, 133, "Religion-based refugee claims");
  expect(paragraphsInOfficialCopy([paragraph(1, 22, "Handbook"), inside, paragraph(3, 140, "Next guideline")], copy)).toEqual([inside]);
  expect(handbookCopyForTitle(url, "UNHCR Handbook")).toBeUndefined();
});

it("GovInfo에서 가나 장과 인접 국가가 페이지를 공유해도 장 제목 사이만 남긴다", () => {
  const copy = scopedOfficialCopyFor(new URL("https://2009-2017.state.gov/j/drl/rls/hrrpt/2008/af/119004.htm"))!;
  const text = paragraph(3, 302, "Ghana report");
  const data = [
    paragraph(1, 302, "Previous country"),
    paragraph(2, 302, "GHANA"), text, paragraph(4, 318, "GUINEA"),
    paragraph(5, 318, "Next country"),
  ];
  expect(paragraphsInOfficialCopy(data, copy)).toEqual([text]);
  expect(paragraphsInOfficialCopy(data.slice(0, 3), copy)).toEqual([]);
});

it("OHCHR 보도자료에는 독립된 UN 보고서 후보만 제안한다", () => {
  const source = "https://www.ohchr.org/en/press-releases/2024/12/iran-experts-alarmed-systematic-targeting-bahai-women";
  expect(scopedOfficialCopyFor(new URL(source))).toBeUndefined();
  expect(relatedUnReportFor(source)).toMatchObject({
    url: "https://digitallibrary.un.org/record/4081040/files/A_HRC_58_62-EN.pdf",
    title: expect.stringContaining("A/HRC/58/62"),
  });
});

it("웹 검색 후보가 없어도 쟁점에 명시한 UNHCR 지침을 후보에 넣는다", async () => {
  const { discover, chooseForCollection } = await import("../discover");
  const found = await discover({ apiKey: "unused", model: "unused", embeddingModel: "unused" }, {
    countryEn: "Iran",
    regionEn: null,
    editions: [],
    issues: [
      { issueId: "1", issueText: "UNHCR 국제보호 지침 제6호(2004년)를 확인한다.", englishIssue: "Risk after conversion", topic: "conversion", caseTypes: ["religion"], queries: [] },
      { issueId: "2", issueText: "종교 활동을 공개한 개종자의 귀환 위험", englishIssue: "Risk after conversion", topic: "conversion", caseTypes: ["religion"], queries: [] },
    ],
  });
  expect(found.candidates).toHaveLength(1);
  const [chosen] = chooseForCollection(found.candidates, { countryEn: "Iran", periodText: null, max: 1, perIssueMin: 1 });
  expect(chosen.issueIds).toEqual(["1"]);
  expect(scopedOfficialCopyFor(new URL(chosen.url))).toMatchObject({ id: "unhcr-gip-2004-6", range: { from: 130, to: 139 } });
});

it("Refworld의 영문 경로 유무와 상관없이 같은 지침을 한 번만 수집한다", async () => {
  const { mergeCandidates } = await import("../discover");
  const link = "https://www.refworld.org/policy/legalguidance/unhcr/2004";
  const found = { url: link + "/32412", query: "", title: "Religion-Based Refugee Claims", issueIds: ["1"],
    seriesId: "unhcr", targetCovers: null, verified: true, priority: 0 };
  const named = { ...found, url: link + "/en/32412", issueIds: ["2"], namedGuideline: true };
  const different = { ...named, url: link + "/en/32412?lang=fr" };
  expect(mergeCandidates([found, named, different])).toEqual([
    { ...found, issueIds: ["1", "2"], namedGuideline: true },
    different,
  ]);
});

it("명시된 지침은 UNHCR 본사이트와 합본 PDF가 함께 검색돼도 한 번 처리한다", async () => {
  const { mergeCandidates } = await import("../discover");
  const found = {
    url: "https://www.unhcr.org/sites/default/files/legacy-pdf/40d8427a4.pdf",
    query: "religion-based claims", title: "UNHCR Guidelines on International Protection No. 6",
    issueIds: ["1"], seriesId: "unhcr", targetCovers: null, verified: true, priority: 0,
  };
  const archive = { ...found, url: "https://digitallibrary.un.org/record/752983/files/4f33c8d92.pdf" };
  const named = { ...found, url: "https://www.refworld.org/policy/legalguidance/unhcr/2004/en/32412",
    issueIds: ["2"], namedGuideline: true };
  expect(mergeCandidates([found, archive, named])).toEqual([{ ...named, issueIds: ["1", "2"] }]);
  expect(mergeCandidates([found, archive])).toEqual([found, archive]);
});
