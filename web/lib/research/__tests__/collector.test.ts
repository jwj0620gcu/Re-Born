import { afterEach, expect, it, vi } from "vitest";
import { researchCollector } from "../collector";
import { sha256 } from "../fetchDoc";
import { verifiedSource } from "../verifiedSources";

const endpoint = "https://collector.example/api/collect";
const direct = "https://www.unhcr.org/uk/sites/uk/files/legacy-pdf/3f28d5cd4.pdf";
const archive = "https://digitallibrary.un.org/record/752983/files/4f33c8d92.pdf";
const bytes = new TextEncoder().encode("%PDF-1.4 public fixture");
const uk = "https://www.gov.uk/government/publications/afghanistan-country-policy-and-information-notes/";
const unhcr = "https://www.unhcr.org/media/";
const directAndCopy = [
  [direct, archive],
  [unhcr + "guidelines-international-protection-no-1-gender-related-persecution-within-context-article", archive],
  ["https://www.unhcr.org/uk/media/guidelines-international-protection-no-2-membership-particular-social-group-within-context", archive],
  [unhcr + "guidelines-international-protection-no-4-internal-flight-or-relocation-alternative-within", archive],
  [unhcr + "guidelines-international-protection-no-6-religion-based-refugee-claims-under-article-1a-2", archive],
  [uk + "country-policy-and-information-note-fear-of-the-taliban-afghanistan-february-2026-accessible",
    "https://assets.publishing.service.gov.uk/media/69a0669cc497bac082bc7743/AFG_CPIN_Fear_of_the_Taliban.pdf"],
  [uk + "country-policy-and-information-note-humanitarian-situation-afghanistan-april-2026-accessible",
    "https://assets.publishing.service.gov.uk/media/69df8d9fa68b527bd9408ecc/AFG_CPIN_Humanitarian_situation.pdf"],
] as const;

afterEach(() => vi.unstubAllGlobals());

function pdf(url: string, digest = sha256(bytes)) {
  return new Response(bytes, {
    headers: { "Content-Type": "application/pdf", "X-Coi-Final-Url": url, "X-Coi-Sha256": digest },
  });
}

it.each(directAndCopy)("차단 응답 뒤 등록된 공식 대체본의 해시를 확인한다 (%s)", async (source, copy) => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ reason: "challenge" }, { status: 422 }))
    .mockResolvedValueOnce(pdf(copy));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  const result = await collect(source + "?unverified=value#fragment", false);
  expect(result).toMatchObject({ ok: true, finalUrl: copy, sha256: sha256(bytes), collectionMethod: "scrapling_http", publicCopy: true });
  expect(request.mock.calls.map(([url, opts]) => [url, opts?.body])).toEqual([
    [endpoint, JSON.stringify({ url: source })],
    [endpoint, JSON.stringify({ url: copy })],
  ]);
});

it("Refworld 지침은 검증된 공식 합본을 먼저 사용한다", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(archive));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  const url = "https://www.refworld.org/policy/legalguidance/unhcr/2004/en/32412?order=desc#document";
  expect(await collect(url, true)).toMatchObject({ ok: true, url, finalUrl: archive, publicCopy: true });
  expect(request.mock.calls.map(([, opts]) => opts?.body)).toEqual([JSON.stringify({ url: archive })]);
});

it("공식 원문이 정상 응답하면 등록된 대체본을 추가 요청하지 않는다", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(direct));
  vi.stubGlobal("fetch", request);
  expect(await researchCollector(undefined, endpoint, "test-token")(direct, true)).toMatchObject({ ok: true, publicCopy: false });
  expect(request).toHaveBeenCalledTimes(1);
});

const haiti = "https://www.refworld.org/policy/countrypos/unhcr/2024/en/147710";
const haitiCopy = "https://www.ecoi.net/en/file/local/2106032/ipcs_haiti_20_march_2024_final_0.pdf";
const iranUscirf = "https://www.uscirf.gov/sites/default/files/2025-04/Iran%202025%20USCIRF%20Annual%20Report.pdf";
const iranCrisisGroup = "https://www.crisisgroup.org/sites/default/files/2025-03/oth-iran-march-2025-18iii25.pdf";

it.each([
  [haiti, haitiCopy],
  ["https://www.refworld.org/sites/default/files/2024-03/ipcs_haiti_20_march_2024_final_0.pdf", haitiCopy],
  [iranUscirf, "https://www.ecoi.net/en/file/local/2124278/Iran%202025%20USCIRF%20Annual%20Report.pdf"],
  [iranCrisisGroup, "https://www.ecoi.net/en/file/local/2123177/oth-iran-march-2025-18iii25.pdf"],
])("원문이 403이면 동일 문서의 공개 PDF를 수집한다 (%s)", async (source, copy) => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ reason: "http_403" }, { status: 422 }))
    .mockResolvedValueOnce(pdf(copy));
  vi.stubGlobal("fetch", request);
  expect(await researchCollector(undefined, endpoint, "test-token")(source, true)).toMatchObject({
    ok: true, url: source, finalUrl: copy, publicCopy: true, sha256: sha256(bytes),
  });
  expect(request.mock.calls.map(([, opts]) => opts?.body)).toEqual([source, copy].map(url => JSON.stringify({ url })));
});

it("다른 언어로 지정된 Refworld 문서는 영어 게재본으로 바꾸지 않는다", async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ reason: "http_403" }, { status: 422 }));
  vi.stubGlobal("fetch", request);
  expect(await researchCollector(undefined, endpoint, "test-token")(haiti + "?lang=es", true)).toMatchObject({ ok: false });
  expect(request).toHaveBeenCalledTimes(1);
});

it("OHCHR이 막히면 같은 보도자료의 공개 본문을 발췌한다", async () => {
  const source = "https://www.ohchr.org/en/press-releases/2022/08/iran-un-experts-alarmed-escalating-religious-persecution";
  const copy = "https://www.ecoi.net/en/document/2077818.html";
  const body = "The press release describes reports of persecution and harassment of religious minorities.";
  const html = new TextEncoder().encode(`<div class="document-content"><p>${body}</p></div><aside>Catalog metadata</aside>`);
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ reason: "challenge" }, { status: 422 }))
    .mockResolvedValueOnce(new Response(html, { headers: {
      "Content-Type": "text/html", "X-Coi-Final-Url": copy, "X-Coi-Sha256": sha256(html),
    } }));
  vi.stubGlobal("fetch", request);
  const result = await researchCollector(undefined, endpoint, "test-token")(source, true);
  expect(result).toMatchObject({ ok: true, url: source, finalUrl: copy, publicCopy: true });
  if (!result.ok) throw new Error(result.reason);
  const { extractParagraphs } = await import("../extract");
  const extracted = await extractParagraphs(result.bytes, result.kind, undefined, undefined, result.finalUrl);
  expect(extracted.paragraphs.map(p => p.text)).toEqual([body]);
});

it("한 판본의 접근 실패 뒤에도 같은 출처의 다른 판본을 순차 요청한다", async () => {
  const first = "https://www.uscirf.gov/first.pdf";
  const second = "https://uscirf.gov/second.pdf";
  let finishFirst!: (response: Response) => void;
  const request = vi.fn<typeof fetch>()
    .mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
    .mockResolvedValueOnce(pdf(second));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  expect(await collect("https://portal.refworld.org/document", true)).toMatchObject({ ok: false });
  const results = Promise.all([collect(first, true), collect(second, true)]);
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  finishFirst(Response.json({ reason: "http_403" }, { status: 422 }));
  expect(await results).toMatchObject([{ ok: false, reason: "Scrapling: http_403" }, { ok: true, finalUrl: second }]);
  expect(request.mock.calls.map(([, opts]) => opts?.body)).toEqual(
    [first, second].map(url => JSON.stringify({ url })),
  );
});

it("응답의 해시 또는 최종 호스트가 다르면 추출로 넘기지 않는다", async () => {
  const target = "https://www.gov.uk/public-report";
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(target, "wrong")).mockResolvedValueOnce(pdf(archive));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  expect(await collect(target, true)).toMatchObject({ ok: false, reason: expect.stringContaining("해시") });
  expect(await collect(target, true)).toMatchObject({ ok: false, reason: expect.stringContaining("최종 URL") });
});

it("공식 EUAA www 주소의 원문을 수집 경로로 전달한다", async () => {
  const target = "https://www.euaa.europa.eu/sites/default/files/publications/report.pdf";
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(target));
  vi.stubGlobal("fetch", request);
  expect(await researchCollector(undefined, endpoint, "test-token")(target, true)).toMatchObject({ ok: true, finalUrl: target });
  expect(request).toHaveBeenCalledTimes(1);
});

it("4 MiB를 넘는 스트림도 원본 해시를 대조한 뒤 넘긴다", async () => {
  const target = "https://www.euaa.europa.eu/sites/default/files/publications/report.pdf";
  const body = new Uint8Array(5 * 1024 * 1024);
  body.set(bytes);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(body.subarray(0, 3 * 1024 * 1024));
      controller.enqueue(body.subarray(3 * 1024 * 1024));
      controller.close();
    },
  });
  const headers = { "Content-Type": "application/pdf", "X-Coi-Final-Url": target, "X-Coi-Sha256": sha256(body) };
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(stream, { headers })));
  const result = await researchCollector(undefined, endpoint, "test-token")(target, true);
  expect(result).toMatchObject({ ok: true, sha256: sha256(body) });
  if (result.ok) expect(result.bytes.byteLength).toBe(body.byteLength);
});

it("검색에서 확인된 새 공개 출처는 주소의 쿼리를 떼고 수집기로 넘긴다", async () => {
  const target = "https://reports.example.org/election/report.pdf";
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(target));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  expect(await collect(target + "?tracking=value#page=7", false)).toMatchObject({ ok: false });
  expect(await collect(target + "?tracking=value#page=7", true)).toMatchObject({
    ok: true, finalUrl: target, collectionMethod: "public_http", sha256: sha256(bytes),
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][1]?.body).toBe(JSON.stringify({ url: target }));
});

it("새 수집 경로에서도 발견 전용 출처에 요청하지 않는다", async () => {
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  for (const host of ["other.ecoi.net", "amnesty.org", "other.amnesty.org", "other.refworld.org", "api.reliefweb.int"]) {
    expect(await collect(`https://${host}/public-document`, true)).toMatchObject({ ok: false });
  }
  expect(request).not.toHaveBeenCalled();
});

it("허락받은 Amnesty 공개 호스트는 확인된 문서만 요청한다", async () => {
  const document = "https://www.amnesty.org/en/documents/pol10/0320/2026/en/";
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(document));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  expect(await collect(document, false)).toMatchObject({ ok: false });
  expect(await collect(document + "?tracking=1", true)).toMatchObject({
    ok: true, finalUrl: document, collectionMethod: "public_http",
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][1]?.body).toBe(JSON.stringify({ url: document }));
});

it("UNHCR 합본을 한 번 수집하고 지침마다 다른 쪽 범위를 사용한다", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(archive));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  const results = await Promise.all([
    collect("https://www.refworld.org/policy/legalguidance/unhcr/2004/en/32412", true),
    collect("https://www.refworld.org/policy/legalguidance/unhcr/2006/en/38446", true),
  ]);
  expect(results).toMatchObject([
    { ok: true, scopedCopy: { id: "unhcr-gip-2004-6", range: { from: 130, to: 139 } } },
    { ok: true, scopedCopy: { id: "unhcr-gip-2006-7", range: { from: 140, to: 153 } } },
  ]);
  expect(request).toHaveBeenCalledTimes(1);
});

it("미 국무부 구판 수집이 실패하면 GovInfo의 가나 장을 사용한다", async () => {
  const state = "https://2009-2017.state.gov/j/drl/rls/hrrpt/2008/af/119004.htm";
  const govinfo = "https://www.govinfo.gov/content/pkg/CPRT-111JPRT62930/pdf/CPRT-111JPRT62930.pdf";
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ reason: "robots_invalid" }, { status: 422 }))
    .mockResolvedValueOnce(pdf(govinfo));
  vi.stubGlobal("fetch", request);
  expect(await researchCollector(undefined, endpoint, "test-token")(state, true)).toMatchObject({
    ok: true, finalUrl: govinfo, publicCopy: true, scopedCopy: { range: { from: 302, to: 318 }, headings: { start: "GHANA", end: "GUINEA" } },
  });
});


it.each([
  ["https://ecoi.net/en/document/123.html?tracking=1", "https://www.ecoi.net/en/document/123.html",
    '<div class="document-content"><a href="/en/file/local/456/unrelated.pdf">Other</a><a href="/en/file/local/123/report.pdf">PDF</a></div>',
    "https://www.ecoi.net/en/file/local/123/report.pdf"],
  ["https://reliefweb.int/report/example/report", "https://reliefweb.int/report/example/report",
    '<section class="rw-attachment--report"><a href="/attachments/12345678-abcd-1234-abcd-123456789abc/report.pdf">Download Report</a></section>',
    "https://reliefweb.int/attachments/12345678-abcd-1234-abcd-123456789abc/report.pdf"],
  ["https://refworld.org/reference/countryrep/org/2025/123", "https://www.refworld.org/reference/countryrep/org/2025/123",
    '<main><a href="/sites/default/files/2025-01/report.pdf">Download</a></main>',
    "https://www.refworld.org/sites/default/files/2025-01/report.pdf"],
])("공개 문서 소개에서 원문 첨부를 받아 같은 출처의 두 번째 문서도 읽는다 (%s)", async (alias, landing, markup, attachment) => {
  const html = new TextEncoder().encode(markup);
  const second = new URL("/another.pdf", landing).href;
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(html, { headers: {
      "Content-Type": "text/html", "X-Coi-Final-Url": landing, "X-Coi-Sha256": sha256(html),
    } }))
    .mockResolvedValueOnce(pdf(attachment))
    .mockResolvedValueOnce(pdf(second));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  expect(await collect(new URL("/not-a-document", alias).href, false)).toMatchObject({ ok: false });
  expect(await collect(alias, false)).toMatchObject({ ok: true, url: alias, finalUrl: attachment, kind: "pdf", sha256: sha256(bytes) });
  expect(await collect(second, true)).toMatchObject({ ok: true });
  expect(request.mock.calls.map(([, opts]) => opts?.body)).toEqual(
    [landing, attachment, second].map(url => JSON.stringify({ url })),
  );
});

it("ecoi.net의 본문에서만 발췌하고 문서 소개·메뉴는 제외한다", async () => {
  const { extractParagraphs } = await import("../extract");
  const source = "https://www.ecoi.net/en/document/123.html";
  const body = "The document body contains a paragraph of country information that can be quoted.";
  const html = new TextEncoder().encode(`<main><div class="document-content"><p>${body}</p></div><aside>Catalog only.</aside></main>`);
  const result = await extractParagraphs(html, "html", undefined, undefined, source);
  expect(result.paragraphs.map(p => p.text)).toEqual([body]);
});

it("검색 주소 대조를 통과하지 못한 EUAA PDF도 확인하고 Q54의 같은 게재본으로 대체한다", async () => {
  const filename = "2024_08_EUAA_COI_Query_Response_Q54_Iran_Situation_of_Christian_Returnees.pdf";
  const official = "https://coi.euaa.europa.eu/administration/easo/PLib/" + filename;
  const copy = "https://www.ecoi.net/en/file/local/2113439/" + filename;
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ reason: "connection_failed" }, { status: 422 }))
    .mockResolvedValueOnce(pdf(copy));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  expect(await collect("https://coi.euaa.europa.eu/other/public.pdf", false)).toMatchObject({ ok: false });
  expect(await collect(official + "?tracking=1", false)).toMatchObject({
    ok: true, finalUrl: copy, publicCopy: true, sha256: sha256(bytes),
  });
  expect(request.mock.calls.map(([, opts]) => JSON.parse(String(opts?.body)).url)).toEqual([official, copy]);
});

it.each([
  ["https://reports.example/public/2024.pdf", true],
  ["https://reports.example/public/2023.pdf", false],
])("게재본 원본 링크로 판본을 대조한 뒤 같은 기록의 PDF만 요청한다 (%s)", async (linked, matches) => {
  const original = "https://reports.example/public/2024.pdf";
  const record = "https://www.ecoi.net/en/document/4321.html";
  const attachment = "https://www.ecoi.net/en/file/local/4321/report.pdf";
  const html = new TextEncoder().encode(`
    <div class="document-content">
      <a href="${attachment}">PDF</a>
      <h3>Associated documents</h3>
      <div class="doc-list"><p>This is a long description of an associated summary and cannot serve as the original.</p></div>
      <a href="${original}">An arbitrary link outside the catalogue metadata</a>
    </div>
    <div class="document-metadata" data-ecoi-id="4321"><dl><dt>Original link:</dt><dd><a href="${linked}">Original</a></dd></dl></div>
  `);
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(html, {
    headers: { "Content-Type": "text/html", "X-Coi-Final-Url": record, "X-Coi-Sha256": sha256(html) },
  })).mockResolvedValueOnce(pdf(attachment));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  const result = await collect(record, true, original);
  if (matches) {
    expect(result).toMatchObject({ ok: true, finalUrl: attachment, kind: "pdf", publicCopy: true });
    expect(request).toHaveBeenCalledTimes(2);
  } else {
    expect(result).toMatchObject({ ok: false, reason: "게재본의 원본 주소가 일치하지 않아요" });
    expect(request).toHaveBeenCalledTimes(1);
  }
});

it("등록된 대체 PDF 응답이 확인한 게재본과 다르면 근거로 넘기지 않는다", async () => {
  const report = "https://2021-2025.state.gov/reports/2022-country-reports-on-human-rights-practices/nigeria/";
  const source = verifiedSource(report)!;
  const copy = source.copy!;
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ reason: "robots_http_200" }, { status: 422 }))
    .mockResolvedValueOnce(pdf(copy.url));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  expect(await collect(report, true)).toMatchObject({ ok: false, reason: expect.stringContaining("등록된 게재본의 SHA-256 불일치") });
  expect(request.mock.calls.map(([, opts]) => opts?.body))
    .toEqual([JSON.stringify({ url: source.url }), JSON.stringify({ url: copy.url })]);
});


it.each([true, false])("ecoi PDF 직링크는 같은 첨부를 가리키는 기록만 참조한다 (%s)", async sameFile => {
  const source = "https://www.ecoi.net/en/file/local/2018176/original.pdf";
  const record = "https://www.ecoi.net/en/document/2018176.html";
  const linked = sameFile ? source : source.replace("original.pdf", "other-edition.pdf");
  const html = new TextEncoder().encode(`
    <div class="document-content"><a href="${linked}">PDF</a></div>
    <div class="document-metadata" data-ecoi-id="2018176"><dl>
      <dt>Published:</dt><dd>7 juin 2018</dd>
      <dt>Source:</dt><dd><span class="doc-sources"><a href="/en/source/example">Swiss Refugee Council</a> <small>(Author)</small></span></dd>
    </dl></div>
  `);
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(pdf(source))
    .mockResolvedValueOnce(new Response(html, { headers: {
      "Content-Type": "text/html", "X-Coi-Final-Url": record, "X-Coi-Sha256": sha256(html),
    } }));
  vi.stubGlobal("fetch", request);
  const collected = await researchCollector(undefined, endpoint, "test-token")(source, false);
  expect(collected).toMatchObject({ ok: true, finalUrl: source, sha256: sha256(bytes) });
  expect(request).toHaveBeenCalledTimes(1);
  expect(collected.ok && await collected.lookupCatalogue?.(new AbortController().signal))
    .toEqual(sameFile ? { published: "2018-06-07", publisher: "Swiss Refugee Council" } : null);
  expect(request.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ url: record }));
});
