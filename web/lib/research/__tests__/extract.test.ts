import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractParagraphs, htmlParagraphs, looksLikeErrorPage, pdfParagraphs } from "../extract";

const fixture = (name: string) => new Uint8Array(readFileSync(path.join(__dirname, "fixtures", name)));

describe("PDF 추출 (2.I3)", () => {
  it("머리말·꼬리말·쪽 번호를 버리고 쪽 걸침 문단을 한 문단으로 잇는다", async () => {
    const { paragraphs, pages } = await extractParagraphs(fixture("layout.pdf"), "pdf");
    expect(pages).toBe(2);
    const texts = paragraphs.map((p) => p.text);
    // 머리말·쪽 번호 없음
    expect(texts.some((t) => t.includes("Synthetic Fixture"))).toBe(false);
    expect(texts.some((t) => /^\d+$/.test(t))).toBe(false);
    // 쪽 걸침: 1쪽 끝 "transported to" + 2쪽 첫 "unofficial detention facilities"
    const crossing = paragraphs.find((p) => p.text.includes("transported to unofficial detention facilities"));
    expect(crossing).toBeDefined();
    expect(crossing!.page).toBe(1);
    expect(crossing!.pageEnd).toBe(2);
    expect(crossing!.fragment).toBe(false);
  });

  it("본문 문단은 원문 문장을 그대로 담고 서로 섞이지 않는다", async () => {
    const { paragraphs } = await extractParagraphs(fixture("layout.pdf"), "pdf");
    const first = paragraphs.find((p) => p.text.startsWith("Authorities arrested"));
    expect(first?.text).toBe(
      "Authorities arrested members of the opposition party during the period under review. Observers reported that detainees were held without charge for several weeks and that families were not informed of their whereabouts.",
    );
    expect(first?.page).toBe(1);
    const second = paragraphs.find((p) => p.text.startsWith("Human rights organizations"));
    expect(second?.text.endsWith("politically motivated.")).toBe(true);
  });

  it("각주는 표시하고, 하이픈 분철은 붙이고, 소제목은 따로 둔다", async () => {
    const { paragraphs } = await extractParagraphs(fixture("layout.pdf"), "pdf");
    const fn = paragraphs.find((p) => p.text.includes("Synthetic footnote"));
    expect(fn?.footnote).toBe(true);
    const hy = paragraphs.find((p) => p.text.includes("summoned again"));
    expect(hy).toBeDefined();
    const h = paragraphs.find((p) => p.text === "Section 2. Freedom of Movement");
    expect(h?.heading).toBe(true);
    expect(h?.page).toBe(2);
  });

  it("같은 바이트면 같은 결과 (게이트 재추출 대조의 전제)", async () => {
    const a = await extractParagraphs(fixture("layout.pdf"), "pdf");
    const b = await extractParagraphs(fixture("layout.pdf"), "pdf");
    expect(a).toEqual(b);
  });
});

describe("HTML 추출", () => {
  const html = `<!doctype html><html><head><title>t</title><style>p{}</style></head><body>
    <header><nav><a>Home</a><a>Reports</a></nav></header>
    <div class="cookie-banner">We use cookies</div>
    <main><h1>2019 Country Reports on Human Rights Practices: Sampleland</h1>
    <h2>Section 1. Respect for the Integrity of the Person</h2>
    <p>There were numerous reports that the government or its agents committed arbitrary or unlawful killings.&nbsp;Observers attributed them to security forces.</p>
    <p>The constitution prohibits such practices, <b>but</b> there were credible reports<br>that officials employed them.</p>
    <ul><li>Detention without charge was common.</li><li>Lawyers were denied access.</li></ul>
    <table><tr><td>Year</td><td>Cases</td></tr></table>
    <script>var x = "do not include";</script>
    </main><footer><p>Copyright notice</p></footer></body></html>`;

  it("본문 블록만 남기고 내비·쿠키·스크립트·꼬리말은 버린다", () => {
    const ps = htmlParagraphs(html);
    const texts = ps.map((p) => p.text);
    expect(texts).toContain(
      "There were numerous reports that the government or its agents committed arbitrary or unlawful killings. Observers attributed them to security forces.",
    );
    expect(texts).toContain("Detention without charge was common.");
    expect(texts.join(" ")).not.toMatch(/Home|cookies|do not include|Copyright/);
    expect(ps.every((p) => p.page === null)).toBe(true);
    expect(ps.map((p) => p.paraId)).toEqual(ps.map((_, i) => i + 1));
  });

  it("br은 문단을 나눈다(coi.py v2와 같은 블록 경계)", () => {
    const texts = htmlParagraphs(html).map((p) => p.text);
    expect(texts).toContain("The constitution prohibits such practices, but there were credible reports");
    expect(texts).toContain("that officials employed them.");
  });

  it("h 태그는 소제목으로 표시한다", () => {
    const ps = htmlParagraphs(html);
    expect(ps.find((p) => p.text.startsWith("Section 1."))?.heading).toBe(true);
  });

  it("오류·차단 페이지를 알아본다", () => {
    expect(looksLikeErrorPage(htmlParagraphs("<p>Access Denied</p><p>You don't have permission.</p>"))).toBe(true);
    expect(looksLikeErrorPage(htmlParagraphs(html))).toBe(false);
  });
});

describe("PDF 같은 쪽 끊김", () => {
  it("좁은 문단 여백은 살리고 같은 간격의 문장 중간과 일반 줄바꿈은 잇는다", () => {
    const lines = [
      [740, "This is the first line of an extract from a public report."],
      [726.6, "The same paragraph ends on this normally spaced line."],
      [707.2, "The next paragraph begins after a small increase in spacing."],
      [693.8, "It describes information collected by several organisations"],
      [674.4, "Including interviews with observers throughout the region."],
      [661, "These ordinary lines are kept in the same paragraph."],
    ] as const;
    const paragraphs = pdfParagraphs([{
      number: 1, width: 595, height: 842,
      items: lines.map(([y, str]) => ({ str, transform: [11, 0, 0, 11, 72, y], width: 300, height: 11 })),
    }]);
    expect(paragraphs.map(p => p.text)).toEqual([
      lines.slice(0, 2).map(([, text]) => text).join(" "),
      lines.slice(2).map(([, text]) => text).join(" "),
    ]);
  });

  it("문장 중간에 끊긴 블록은 잇고, 대문자로 시작하는 새 문단은 나눈다", async () => {
    const { paragraphs } = await extractParagraphs(fixture("split.pdf"), "pdf");
    expect(paragraphs.map((p) => p.text)).toEqual([
      "A 2018 report noted that converts who publicly disclose their conversion may face serious problems.",
      "Separate paragraph that starts with a capital letter.",
    ]);
  });
});

describe("PDF 위첨자 각주 번호", () => {
  it("한 줄에 위첨자 각주가 여러 개 있어도 이어지는 본문을 나누지 않는다", () => {
    const items = [
      [72, 740, 11, "A number of people interviewed for the report had completed"],
      [72, 726.6, 11, "a residence period."],
      [181, 730.6, 7, "465"],
      [201, 726.6, 11, "Some travelled elsewhere for work."],
      [395, 730.6, 7, "466"],
      [72, 707.2, 11, "The next paragraph describes an unrelated situation."],
      [72, 693.8, 11, "It continues with additional context from the same report."],
    ] as const;
    const paragraphs = pdfParagraphs([{
      number: 1, width: 595, height: 842,
      items: items.map(([x, y, size, str]) => ({ str, transform: [size, 0, 0, size, x, y], width: str.length * 4, height: size })),
    }]);
    expect(paragraphs.map(p => p.text)).toEqual([
      "A number of people interviewed for the report had completed a residence period.[465] Some travelled elsewhere for work.[466]",
      "The next paragraph describes an unrelated situation. It continues with additional context from the same report.",
    ]);
  });

  it("단어에 붙지 않게 [번호]로 적는다", async () => {
    const { paragraphs } = await extractParagraphs(fixture("superscript.pdf"), "pdf");
    expect(paragraphs.map((p) => p.text)).toEqual(["Most converts meet in house-churches in Iran[830] including ethnic Armenian Christians."]);
  });
});

describe("HTML 추출 회귀 (실제 사이트 구조)", () => {
  it("페이지 전체를 감싼 <form>(SharePoint·ASP.NET) 안의 본문을 버리지 않는다", () => {
    const html = `<html><body><form id="aspnetForm"><input type="hidden" name="__VIEWSTATE" value="x">
      <header role="banner"><nav role="navigation"><ul role="menubar"><li>Menu</li></ul></nav></header>
      <main><h1>Iran: Treatment of failed refugee claimants</h1>
      <p>Sources indicate that failed asylum seekers returning to Iran may be questioned at the airport by security officials.</p>
      <p>According to a professor, returnees who converted abroad could face prosecution if their activities became known.</p>
      <p>This Response was prepared after researching publicly accessible information currently available within time constraints.</p></main>
      </form></body></html>`;
    const texts = htmlParagraphs(html).map((p) => p.text);
    expect(texts).toContain("Sources indicate that failed asylum seekers returning to Iran may be questioned at the airport by security officials.");
    expect(texts.join(" ")).not.toContain("Menu");
  });

  it("body·main의 class에 header 같은 단어가 섞여 있어도 본문을 버리지 않는다 (Divi 테마)", () => {
    const html = `<html><body class="single et-tb-has-header et-tb-has-footer">
      <header class="et-l et-l--header"><div class="et_pb_menu"><a>Home</a></div></header>
      <div id="main-content" class="content-with-sidebar">
      <p>In 2018, at least 171 Christians were arrested in Iran, according to the annual report on violations.</p>
      <p>Most of those arrested were converts from Islam who attended house churches in several cities.</p>
      <p>Many were released on heavy bail and later summoned to court on national-security charges.</p>
      <p>The report documents raids on private homes, confiscation of Bibles and personal devices, and pressure on detainees to sign commitments to stop attending gatherings.</p></div>
      <div class="share-buttons et_pb_social"><a>Twitter</a></div>
      <footer>Footer text</footer></body></html>`;
    const texts = htmlParagraphs(html).map((p) => p.text);
    expect(texts).toContain("In 2018, at least 171 Christians were arrested in Iran, according to the annual report on violations.");
    expect(texts.join(" ")).not.toMatch(/Home|Twitter|Footer text/);
  });

  it("본문이 너무 적게 남으면 class 판별 없이 다시 뽑는다", () => {
    const html = `<body><div class="nav-wrapper menu"><p>Only the real content lives here inside an oddly named container, and it is long enough to matter for the reader of this report.</p><p>Second paragraph of real content describing detentions and court summons in detail for the period.</p><p>Third paragraph.</p></div></body>`;
    expect(htmlParagraphs(html).length).toBe(3);
  });

  it("봇 확인 화면(Anubis 등)을 차단 화면으로 알아본다", () => {
    expect(looksLikeErrorPage(htmlParagraphs("<title>Making sure you're not a bot!</title><p>Making sure you're not a bot!</p><p>Loading...</p>"))).toBe(true);
  });
});

describe("보이지 않는 문자", () => {
  it("폭 없는 공백·소프트 하이픈을 지운다", () => {
    expect(htmlParagraphs("<p>​​Responses to Infor­mation Requests are research reports on country conditions requested by decision-makers.</p>".repeat(1))[0].text).toBe(
      "Responses to Information Requests are research reports on country conditions requested by decision-makers.",
    );
  });
});

describe("PDF 반복 머리말", () => {
  it("7% 띠 밖의 반복 머리말을 버리고 쪽 걸침 문단을 깨끗이 잇는다", async () => {
    const { paragraphs } = await extractParagraphs(fixture("running_header.pdf"), "pdf");
    const texts = paragraphs.map((p) => p.text);
    expect(texts.some((t) => t.includes("ANNUAL HUMAN RIGHTS REPORT"))).toBe(false);
    const joined = paragraphs.find((p) => p.text.startsWith("The main opposition alliance"));
    expect(joined?.text).toBe("The main opposition alliance led by the party boycotted the parliamentary elections, and violence was reported in many districts.");
    expect(joined?.page).toBe(1);
    expect(joined?.pageEnd).toBe(2);
  });
});

describe("웹페이지 발행일 (문서 머리 메타데이터)", () => {
  it("JSON-LD·article:published_time·미국식 날짜를 YYYY-MM-DD로 읽는다", async () => {
    const { htmlPublished } = await import("../extract");
    expect(htmlPublished('<script type="application/ld+json">{"datePublished":"2023-03-03T17:08:35+00:00"}</script>')).toBe("2023-03-03");
    expect(htmlPublished('<meta property="article:published_time" content="2023-01-12T12:00:00-0500" />')).toBe("2023-01-12");
    expect(htmlPublished('{"datePublished": "Wed, 03/08/2023 - 18:17"}')).toBe("2023-03-08");
  });

  it("수정일만 있거나 날짜가 말이 안 되면 미상(null)으로 둔다", async () => {
    const { htmlPublished } = await import("../extract");
    expect(htmlPublished('<meta property="article:modified_time" content="2023-12-07T21:32:21+00:00" />')).toBeNull();
    expect(htmlPublished('{"datePublished":"2023-13-40"}')).toBeNull();
    expect(htmlPublished('{"datePublished":"2999-01-01"}')).toBeNull();
    expect(htmlPublished("<p>Published in 2023</p>")).toBeNull();
    // 페이지 틀의 생성일일 수 있는 더블린코어 날짜는 발행일로 쓰지 않는다
    expect(htmlPublished('<meta name="dcterms.issued" title="W3CDTF" content="2018-06-05" />')).toBeNull();
    // 제목이 더 나중 판을 가리키면 첫 게시일을 그 판의 발행일로 쓰지 않는다
    const firstPublished = '{"datePublished":"2022-02-11T09:00:00+00:00"}';
    expect(htmlPublished(firstPublished, "Country policy and information note: Sampleland, March 2025")).toBeNull();
    expect(htmlPublished(firstPublished, "2021 Country Reports on Human Rights Practices: Sampleland")).toBe("2022-02-11");
  });
});

it("반복되는 중앙 여백이 있으면 두 단의 원문을 섞지 않는다", () => {
  const line = (x: number, y: number, str: string, width: number) =>
    ({ str, transform: [11, 0, 0, 11, x, y], width, height: 11 });
  const first = Array.from({ length: 8 }, (_, i) =>
    line(50, 735 - i * 14, `Left section line ${i + 1} is about medical access.`, 222));
  const second = Array.from({ length: 8 }, (_, i) =>
    line(315, 735 - i * 14, `Right section line ${i + 1} describes land disputes.`, 222));
  const heading = line(50, 765, "Heading across both columns of the document", 485);
  const paragraphs = pdfParagraphs([{ number: 9, width: 595, height: 842, items: [heading, ...first, ...second] }]);
  expect(paragraphs.map(p => p.text)).toEqual([
    heading.str,
    first.map(p => p.str).join(" "),
    second.map(p => p.str).join(" "),
  ]);
  expect(paragraphs.every(p => p.page === 9 && p.pageEnd === 9)).toBe(true);
});

describe("표지 발행일과 페이지 제목", () => {
  const para = (page: number, text: string) => ({ page, text });

  it("첫 두 쪽에 날짜가 하나뿐이면 표기 그대로 돌려준다", async () => {
    const { pdfCoverDate } = await import("../extract");
    expect(pdfCoverDate([para(1, "Report"), para(2, "29 NOVEMBER 2017"), para(5, "On 3 May 2016 police arrested")], "Report")).toBe("29 NOVEMBER 2017");
    // 같은 날짜를 덜 자세히 적은 표기는 하나로 본다
    expect(pdfCoverDate([para(1, "14 April 2020"), para(2, "Published April 2020")], null)).toBe("14 April 2020");
  });

  it("날짜가 여럿이면 제목에 적힌 날짜만 인정하고, 정해지지 않으면 미상이다", async () => {
    const { pdfCoverDate } = await import("../extract");
    const cover = [para(1, "Received 18. september 2023"), para(2, "DFAT COUNTRY INFORMATION REPORT 24 JULY 2023")];
    expect(pdfCoverDate(cover, "DFAT Country Information Report: Iran (24 July 2023)", true)).toBe("24 JULY 2023");
    expect(pdfCoverDate(cover, "DFAT Country Information Report")).toBeNull();
    expect(pdfCoverDate([para(1, "No date here")], "Report 2019")).toBeNull();
  });

  it("게재본은 표지 날짜만으로 발행일을 정하지 않는다", async () => {
    const { pdfCoverDate } = await import("../extract");
    expect(pdfCoverDate([para(1, "Uploaded 5 March 2021")], "Report", true)).toBeNull();
  });

  it("페이지 제목에서 사이트 이름을 뗀다", async () => {
    const { htmlTitle } = await import("../extract");
    expect(htmlTitle("<title>World Report 2020: Iran | Human Rights Watch</title>")).toBe("World Report 2020: Iran");
    expect(htmlTitle("<title>A &amp; B - Site</title>")).toBe("A & B");
    expect(htmlTitle("<p>no title</p>")).toBeNull();
  });
});
