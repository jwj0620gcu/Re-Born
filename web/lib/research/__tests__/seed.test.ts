import { describe, expect, it, vi } from "vitest";
import { cpinCountries, cpinDocuments, irbDocuments, irbRequest, seedDocument, usdosDocuments, type SeedDeps, type SeedItem } from "../seed";
import { fetchDocument, type FetchResult } from "../fetchDoc";

const collection = {
  links: {
    documents: [
      { title: "Iran: country policy and information notes", base_path: "/government/publications/iran-country-policy-and-information-notes" },
      { title: "Ghana: country policy and information notes", base_path: "/government/publications/ghana-country-policy-and-information-notes" },
      { title: "About these notes", base_path: "/government/publications/about" },
      { title: "Other: elsewhere", base_path: "/guidance/other" },
    ],
  },
};
const publication = {
  details: {
    attachments: [
      { attachment_type: "html", title: "Military service (accessible)", url: "/government/publications/iran/military-service-accessible" },
      { content_type: "application/pdf", title: " Military service, Iran ", url: "https://assets.publishing.service.gov.uk/media/1/IRN_military.pdf" },
      { content_type: "application/pdf", title: "Elsewhere", url: "https://example.test/x.pdf" },
      { content_type: "application/vnd.ms-excel", title: "Data", url: "https://assets.publishing.service.gov.uk/media/1/data.xls" },
    ],
  },
};
const getJson = async (url: string) => (url.includes("/collections/") ? collection : publication);

describe("CPIN 목록", () => {
  it("국가별 발행 페이지만 국가로 본다", async () => {
    expect(await cpinCountries(getJson)).toEqual(["Iran", "Ghana"]);
  });

  it("gov.uk 파일 서버의 PDF만 돌려준다", async () => {
    const asked: string[] = [];
    const items = await cpinDocuments(" iran ", async (url) => {
      asked.push(url);
      return getJson(url);
    });
    expect(items).toEqual([{ url: "https://assets.publishing.service.gov.uk/media/1/IRN_military.pdf", title: "Military service, Iran", seriesId: "uk_cpin" }]);
    expect(asked[1]).toBe("https://www.gov.uk/api/content/government/publications/iran-country-policy-and-information-notes");
  });

  it("목록에 없는 국가는 빈 목록", async () => {
    expect(await cpinDocuments("Atlantis", getJson)).toEqual([]);
  });
});

describe("캐나다 IRB RIR", () => {
  const base = "https://www.irb-cisr.gc.ca/en/country-information/rir/Pages/index.aspx";
  const robots = "https://www.irb-cisr.gc.ca/robots.txt";
  const form = (viewstate: string, results = "") => `
    <form id="aspnetForm">
      <input type="hidden" name="__VIEWSTATE" value="${viewstate}">
      <input type="hidden" name="__EVENTVALIDATION" value="valid">
      <select name="rir$ListBox1" title="select country"><option value="1">Ghana</option><option value="110">Iran</option></select>
      <select name="rir$ddlLanguage"><option value="1" selected>English</option></select>
      <select name="rir$ddlResultsperpage"><option value="20" selected>20</option><option value="100">100</option></select>
      <input type="submit" name="rir$btnSubmit" value="Submit">
      ${results}
    </form>`;
  const results = (index: number, rows: string) => `
    <div id="resultsdiv"><p>Displaying <strong>${index} - ${index}</strong> of 2 documents found.</p>${rows}</div>`;

  it("국가 필터와 새 페이지의 폼 상태를 보내고, 제목과 공식 문서 주소를 얻는다", async () => {
    const request = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(new Response(form("start")))
      .mockResolvedValueOnce(new Response(form("next", results(1, `
        <p><a href="index.aspx?doc=123&amp;pls=1">IRN201001.E</a><br><span>Returnees &amp; <em>documents</em></span></p>
        <p><a href="https://example.test/en/country-information/rir/Pages/index.aspx?doc=999">other host</a></p>
        <a href='javascript:WebForm_DoPostBackWithOptions(new WebForm_PostBackOptions("rir$Next", "", true))'>Next&gt;</a>`))))
      .mockResolvedValueOnce(new Response(form("end", results(2, `
        <p><a href="index.aspx?doc=234">IRN201002.E</a><br><span>Military service</span></p>`))));

    expect(await irbDocuments(" iran ", request)).toEqual([
      { url: `${base}?doc=123`, title: "Returnees & documents", seriesId: "irb_rir", mustContain: "IRN201001.E" },
      { url: `${base}?doc=234`, title: "Military service", seriesId: "irb_rir", mustContain: "IRN201002.E" },
    ]);
    expect(request.mock.calls.map(([url, init]) => [url, init?.method ?? "GET"])).toEqual([
      [base, "GET"], [base, "POST"], [base, "POST"],
    ]);
    expect(Object.fromEntries(request.mock.calls[1][1]?.body as URLSearchParams)).toMatchObject({
      __VIEWSTATE: "start", __EVENTVALIDATION: "valid", "rir$ListBox1": "110", "rir$ddlLanguage": "1",
      "rir$ddlResultsperpage": "100", "rir$btnSubmit": "Submit",
    });
    const next = request.mock.calls[2][1]?.body as URLSearchParams;
    expect(Object.fromEntries(next)).toMatchObject({ __VIEWSTATE: "next", __EVENTTARGET: "rir$Next", "rir$ListBox1": "110" });
    expect(next.has("rir$btnSubmit")).toBe(false);
  });

  it("목록에 없는 국가는 제출하지 않는다", async () => {
    const request = vi.fn(async () => new Response(form("start")));
    await expect(irbDocuments("Atlantis", request)).rejects.toThrow("irb_country_not_found");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("유효한 국가의 빈 검색 결과는 문서 목록 0건으로 처리한다", async () => {
    const request = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(new Response(form("start")))
      .mockResolvedValueOnce(new Response(form("end", '<div id="resultsdiv"><p>No documents were found to match your query.</p></div>')));
    expect(await irbDocuments("Iran", request)).toEqual([]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("목록과 원문 요청 사이에 robots 간격을 적용하고 문서 쿼리를 보존한다", async () => {
    const events: string[] = [];
    const request = irbRequest(async (url) => {
      events.push(url);
      return url === robots
        ? new Response("User-agent: *\nCrawl-delay: 7")
        : new Response("<html>RIR</html>", { headers: { "content-type": "text/html" } });
    }, async (ms) => { events.push(`wait ${ms}`); });
    await request(base);
    const url = `${base}?doc=123`;
    const fetched = await fetchDocument(url, {
      verified: true,
      resolve: async () => ["8.8.8.8"],
      fetchImpl: (address, init) => request(String(address), init),
    });
    expect(fetched).toMatchObject({ ok: true, finalUrl: url });
    expect(events).toEqual([robots, "wait 7000", base, "wait 7000", url]);
  });

  it("robots가 막은 문서 경로에는 요청하지 않는다", async () => {
    const doFetch = vi.fn(async () => new Response("User-agent: *\nDisallow: /en/"));
    const wait = vi.fn(async () => undefined);
    await expect(irbRequest(doFetch, wait)(base)).rejects.toThrow("irb_robots_denied");
    expect(doFetch).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });
});

describe("미 국무부 보고서 주소", () => {
  it("연도마다 인권보고서와 종교자유보고서 주소를 만든다", () => {
    const items = usdosDocuments(" Sri Lanka ", [2019, 2020]);
    expect(items).toHaveLength(4);
    expect(items[0]).toEqual({
      url: "https://www.state.gov/reports/2019-country-reports-on-human-rights-practices/sri-lanka/",
      title: "2019 Country Reports on Human Rights Practices: Sri Lanka",
      alternates: [
        "https://2021-2025.state.gov/reports/2019-country-reports-on-human-rights-practices/sri-lanka/",
        "https://2017-2021.state.gov/reports/2019-country-reports-on-human-rights-practices/sri-lanka/",
      ],
      seriesId: "usdos_hr",
      mustContain: "2019 Country Reports on Human Rights Practices",
    });
    expect(items[3]).toMatchObject({ seriesId: "usdos_irf", mustContain: "2020 Report on International Religious Freedom" });
  });

  it("주소의 국가 이름을 따로 줄 수 있다", () => {
    const [item] = usdosDocuments("Myanmar (Burma)", [2021], "burma");
    expect(item.url).toBe("https://www.state.gov/reports/2021-country-reports-on-human-rights-practices/burma/");
    expect(item.title).toBe("2021 Country Reports on Human Rights Practices: Myanmar (Burma)");
  });

  it("국가 이름이 비면 만들지 않는다", () => {
    expect(usdosDocuments(" ", [2020])).toEqual([]);
  });
});

describe("문서 하나 채우기", () => {
  const item: SeedItem = { url: "https://assets.publishing.service.gov.uk/media/1/a.html", title: "Note", seriesId: "uk_cpin" };
  const sentence = (n: number) => `Paragraph ${n} describes the treatment of returnees in enough detail to be searched.`;
  const html = `<html><body><h2>Heading</h2><p>${sentence(1)}</p><p>short</p><p>${sentence(2)}</p></body></html>`;
  const fetched: FetchResult = {
    ok: true, url: item.url, finalUrl: item.url, kind: "html", bytes: new TextEncoder().encode(html), sha256: "b".repeat(64), accessedAt: "2026-01-01T00:00:00Z",
  };
  const llm = { apiKey: "k", model: "m", embeddingModel: "text-embedding-3-large" };
  const store = { url: "https://example.test", key: "secret", model: "text-embedding-3-large", search: false };
  const opts = { country: "Iran", dryRun: false, maxPdfPages: 600 };
  const deps = (over: Partial<SeedDeps> = {}): SeedDeps => ({
    fetchDocument: async () => fetched,
    embed: vi.fn(async (_cfg, texts: readonly string[]) => texts.map(() => [1])),
    stored: vi.fn(async () => 0),
    archive: vi.fn(async (_doc, vectors) => vectors.paraIds.length),
    ...over,
  });

  it("검색 대상 문단을 모두 임베딩해 국가와 함께 넣는다", async () => {
    const d = deps();
    const result = await seedDocument(item, llm, store, opts, d);
    expect(result).toMatchObject({ ok: true, searchable: 2, added: 2, skipped: false });
    const [doc, vectors, wanted, country] = vi.mocked(d.archive).mock.calls[0];
    expect(vi.mocked(d.embed).mock.calls[0][1]).toEqual([sentence(1), sentence(2)]);
    expect([...wanted]).toEqual(vectors.paraIds);
    expect(country).toBe("Iran");
    expect(doc.meta).toEqual({ publisher: "UK Home Office", title: "Note", published: null, coverage: null });
    expect(doc.seriesId).toBe("uk_cpin");
  });

  it("확인한 원문 발행일을 새 창고 문서에 함께 저장한다", async () => {
    const url = "https://www.irb-cisr.gc.ca/en/country-information/rir/Pages/index.aspx?doc=123";
    const bytes = new TextEncoder().encode(`<html><body><div id="test_pnlSingleDocument">
      <div>14 February 2025</div><br/><div><strong>IRN201001.E</strong></div>
      <p>${sentence(1)}</p></div></body></html>`);
    const d = deps({ fetchDocument: async () => ({ ...fetched, url, finalUrl: url, bytes }) });
    const result = await seedDocument({ url, title: "Returnees", seriesId: "irb_rir" }, llm, store, opts, d);
    expect(result).toMatchObject({ ok: true, added: 1 });
    expect(vi.mocked(d.archive).mock.calls[0][0].meta.published).toBe("2025-02-14");
  });

  it("이미 다 들어 있으면 임베딩하지 않는다", async () => {
    const d = deps({ stored: vi.fn(async () => 2) });
    expect(await seedDocument(item, llm, store, opts, d)).toMatchObject({ ok: true, added: 0, skipped: true });
    expect(d.embed).not.toHaveBeenCalled();
    expect(d.archive).not.toHaveBeenCalled();
  });

  it("시험 실행은 창고도 AI도 부르지 않는다", async () => {
    const d = deps();
    expect(await seedDocument(item, null, null, { ...opts, dryRun: true }, d)).toMatchObject({ ok: true, searchable: 2, added: 0 });
    expect(d.stored).not.toHaveBeenCalled();
    expect(d.embed).not.toHaveBeenCalled();
  });

  it("확인 문구가 없는 쪽은 넣지 않는다", async () => {
    const d = deps();
    const result = await seedDocument({ ...item, mustContain: "2019 Country Reports" }, llm, store, opts, d);
    expect(result).toMatchObject({ ok: false });
    expect(d.embed).not.toHaveBeenCalled();
    expect((await seedDocument({ ...item, mustContain: "treatment of returnees" }, llm, store, opts, deps())).ok).toBe(true);
  });

  it("앞 주소에서 받지 못하면 다른 공식 주소로 넣는다", async () => {
    const other = "https://assets.publishing.service.gov.uk/media/1/b.html";
    const asked: string[] = [];
    const d = deps({
      fetchDocument: async (url) => {
        asked.push(url);
        return url === other ? { ...fetched, url, finalUrl: url } : { ok: false, url, reason: "HTTP 404" };
      },
    });
    const result = await seedDocument({ ...item, alternates: [other] }, llm, store, opts, d);
    expect(result).toMatchObject({ ok: true, added: 2 });
    expect(asked).toEqual([item.url, other]);
    expect(vi.mocked(d.archive).mock.calls[0][0].finalUrl).toBe(other);
  });

  it("받지 못했거나 오류 화면이면 넣지 않는다", async () => {
    const blocked = deps({ fetchDocument: async () => ({ ok: false, url: item.url, reason: "HTTP 403" }) });
    expect(await seedDocument(item, llm, store, opts, blocked)).toMatchObject({ ok: false, reason: "HTTP 403" });
    const errorPage = { ...fetched, bytes: new TextEncoder().encode("<html><body><p>404 Not Found</p></body></html>") };
    const d = deps({ fetchDocument: async () => errorPage });
    expect((await seedDocument(item, llm, store, opts, d)).ok).toBe(false);
    expect(d.archive).not.toHaveBeenCalled();
  });
});
