import { describe, expect, it, vi } from "vitest";
import { cpinCountries, cpinDocuments, seedDocument, usdosDocuments, type SeedDeps, type SeedItem } from "../seed";
import type { FetchResult } from "../fetchDoc";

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
