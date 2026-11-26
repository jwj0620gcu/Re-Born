import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CORPUS_DIMS, MAX_CORPUS_CANDIDATES, archivable, archiveDocument, archiveParagraphs, corpusCandidates, corpusConfig, corpusPublication, dropOverlaps, pickParagraphs, reduceVector, storedParagraphs, vectorText,
} from "../corpus";
import type { CollectedDoc } from "../types";

const cfg = { url: "https://example.test", key: "secret", model: "text-embedding-3-large", search: true };
const repostedUrls = [
  "https://www.ecoi.net/en/file/local/123456/afghanistan-guidance.pdf",
  "https://www.refworld.org/policy/countrypos/unhcr/2025/en/150460",
];
const long = (seed: number) => Array.from({ length: 3072 }, (_, i) => Math.sin(seed + i));

const doc: CollectedDoc = {
  docId: "d1", url: "https://www.gov.uk/report", finalUrl: "https://www.gov.uk/report", kind: "html", sha256: "a".repeat(64), bytes: 1000,
  accessedAt: "2026-01-01T00:00:00Z", pages: null, seriesId: "uk_cpin",
  meta: { publisher: "UK Home Office", title: "Report", published: "2025-01-01", coverage: null },
  paragraphs: [1, 2, 3].map((paraId) => ({ paraId, page: null, pageEnd: null, text: `paragraph ${paraId}`, fragment: false, heading: false, footnote: false })),
};

afterEach(() => vi.unstubAllGlobals());

describe("문서 창고 설정", () => {
  it("비밀 키나 주소가 없으면 꺼진다", () => {
    expect(corpusConfig({})).toBeNull();
    expect(corpusConfig({ NEXT_PUBLIC_SUPABASE_URL: "https://x.test" })).toBeNull();
  });

  it("검색은 따로 켜야 한다", () => {
    const base = { NEXT_PUBLIC_SUPABASE_URL: "https://x.test", SUPABASE_SECRET_KEY: "k" };
    expect(corpusConfig(base)?.search).toBe(false);
    expect(corpusConfig({ ...base, COI_CORPUS_SEARCH: "1" })?.search).toBe(true);
  });
});

describe("벡터 줄이기", () => {
  it("앞 512차원만 남기고 길이를 1로 맞춘다", () => {
    const reduced = reduceVector(long(1));
    expect(reduced).toHaveLength(CORPUS_DIMS);
    expect(Math.sqrt(reduced!.reduce((sum, v) => sum + v * v, 0))).toBeCloseTo(1, 6);
  });

  it("짧거나 0인 벡터는 쓰지 않는다", () => {
    expect(reduceVector([1, 2, 3])).toBeNull();
    expect(reduceVector(new Array(3072).fill(0))).toBeNull();
  });

  it("DB에 보낼 글자 형식으로 바꾼다", () => {
    expect(vectorText([0.5, -0.25])).toBe("[0.50000,-0.25000]");
  });
});

describe("창고에 넣을 대상", () => {
  it("창고 저장 제외 출처는 넣지 않는다", () => {
    expect(archivable("https://www.gov.uk/x")).toBe(true);
    expect(archivable("https://reliefweb.int/report/x")).toBe(false);
    expect(archivable("https://www.amnesty.org/en/documents/x")).toBe(false);
    expect(archivable("not a url")).toBe(false);
  });

  it("쟁점별 상위 문단만 고른다", () => {
    const ranked = new Map([["1", [{ paraId: 3 }, { paraId: 1 }, { paraId: 2 }]], ["2", [{ paraId: 2 }, { paraId: 3 }]]]);
    expect([...pickParagraphs(ranked, 1)].sort()).toEqual([2, 3]);
  });
});

describe("창고에 넣기", () => {
  const ranked = new Map([["1", [{ paraId: 2 }, { paraId: 1 }]]]);
  const vectors = { paraIds: [1, 2, 3], vectors: [long(1), long(2), long(3)] };

  it("상위 문단과 줄인 벡터만 보낸다", async () => {
    const fetchMock = vi.fn(async () => new Response("2", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const added = await archiveDocument(doc, vectors, ranked, "Ghana", cfg);
    expect(added).toBe(2);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example.test/rest/v1/rpc/archive_coi_document");
    const body = JSON.parse(init.body as string);
    expect(body.doc).toMatchObject({ sha256: doc.sha256, countries: ["Ghana"], paragraph_count: 3, final_url: doc.finalUrl });
    expect(body.paragraphs.map((p: { para_id: number }) => p.para_id)).toEqual([1, 2]);
    expect(body.paragraphs[0].embedding.split(",")).toHaveLength(CORPUS_DIMS);
  });

  it("설정이 없거나, 줄일 수 없는 모델이거나, 저장 제외 출처면 보내지 않는다", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await archiveDocument(doc, vectors, ranked, "Ghana", null)).toBe(0);
    expect(await archiveDocument(doc, vectors, ranked, "Ghana", { ...cfg, model: "other-model" })).toBe(0);
    expect(await archiveDocument({ ...doc, finalUrl: "https://www.amnesty.org/en/documents/x" }, vectors, ranked, "Ghana", cfg)).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(repostedUrls)("게재본 %s의 문단을 저장한다", async (finalUrl) => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(init.body as string).doc.final_url).toBe(finalUrl);
      return new Response("2", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await archiveDocument({ ...doc, finalUrl }, vectors, ranked, "Afghanistan", cfg)).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("원문 해시로 발행일 조회", () => {
  it("문서 검색이 꺼져 있어도 같은 바이트의 발행일만 조회한다", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(new URL(url).searchParams.get("sha256")).toBe(`eq.${doc.sha256}`);
      expect(new URL(url).searchParams.get("select")).toBe("published");
      return Response.json([{ published: "2025-06" }]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    expect(await corpusPublication({ ...cfg, search: false }, doc.sha256, signal)).toBe("2025-06");
    expect(await corpusPublication(cfg, "invalid-hash", signal)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("창고에서 후보 찾기", () => {
  const issueVectors = new Map([["1", long(1)], ["2", long(2)]]);
  const row = (n: number, score: number) => ({ sha256: "x", final_url: `https://www.gov.uk/doc${n}`, title: `Doc ${n}`, publisher: null, published: null, series_id: null, score });

  it("검색이 꺼져 있으면 묻지 않는다", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await corpusCandidates(issueVectors, "Ghana", { ...cfg, search: false })).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("쟁점별 결과를 문서 단위로 합치고 쟁점마다 돌아가며 뽑는다", async () => {
    const answers = [[row(1, 0.7), row(2, 0.6)], [row(1, 0.9), row(3, 0.5), row(4, 0.55), row(5, 0.52)]];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(answers.shift()), { status: 200 })));
    const found = await corpusCandidates(issueVectors, "Ghana", cfg);
    expect(found.map((c) => c.url)).toEqual([1, 2, 4, 5, 3].map((n) => `https://www.gov.uk/doc${n}`));
    expect(found[0]).toMatchObject({ verified: true, query: "문서 창고" });
    expect(found[0].issueIds.sort()).toEqual(["1", "2"]);
  });

  it("창고에서 찾은 ecoi.net과 Refworld 게재본을 후보로 올린다", async () => {
    const answers = repostedUrls.map((final_url, i) => ({ ...row(i, 0.9 - i * 0.1), final_url }));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(answers)));
    const found = await corpusCandidates(issueVectors, "Afghanistan", cfg);
    expect(found.map((candidate) => candidate.url)).toEqual(repostedUrls);
  });

  it("발행일 유무는 같은 검색 응답의 상위 10건과 순서를 바꾸지 않는다", async () => {
    const rows = Array.from({ length: 15 }, (_, i) => ({ ...row(i, 0.9 - i * 0.01), sha256: String(i) }));
    const search = async (includeDates: boolean) => {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json(rows.map((item, i) => ({
        ...item, published: includeDates && i % 2 === 1 ? "2025-09" : null,
      })))));
      return corpusCandidates(issueVectors, "Ghana", cfg);
    };
    const base = await search(false);
    const dated = await search(true);
    expect(dated.map((c) => c.url)).toEqual(base.map((c) => c.url));
    expect(dated).toHaveLength(10);
    expect(dated[1].storedPublication).toEqual({ sha256: "1", published: "2025-09" });
  });

  it("창고 몫을 넘기지 않는다", async () => {
    const many = Array.from({ length: 20 }, (_, n) => row(n, 0.9 - n / 100));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(many), { status: 200 })));
    expect(await corpusCandidates(issueVectors, "Ghana", cfg)).toHaveLength(MAX_CORPUS_CANDIDATES);
  });
});

describe("겹치는 창고 결과 걷어내기", () => {
  const irf = (year: number) => ({
    final_url: `https://www.state.gov/reports/${year}-report-on-international-religious-freedom/iran/`,
    title: `${year} Report on International Religious Freedom: Iran`, series_id: "usdos_irf",
  });
  const cpin = { final_url: "https://assets.publishing.service.gov.uk/media/a/IRN_CPIN_Christians.pdf", title: "Christians and Christian converts, Iran", series_id: "uk_cpin" };
  const years = (rows: { title: string | null }[]) => rows.map((r) => r.title?.slice(0, 4));

  it("연례 보고서는 조사 계획이 고른 연도 판만 남긴다", () => {
    const kept = dropOverlaps([irf(2022), irf(2016), cpin, irf(2023), irf(2019)], [2019, 2023]);
    expect(years(kept)).toEqual(["Chri", "2023", "2019"]);
  });

  it("고른 연도 판이 창고에 없으면 가장 가까운 판으로 대신한다", () => {
    expect(years(dropOverlaps([irf(2024), irf(2019), irf(2021)], [2019, 2025]))).toEqual(["2024", "2019"]);
    expect(years(dropOverlaps([irf(2016), irf(2022), irf(2018)], [2020, 2025]))).toEqual(["2022"]);
    expect(years(dropOverlaps([irf(2016), irf(2022), irf(2018)], []))).toEqual(["2022"]);
  });

  it("주소만 다른 같은 문서는 하나만 남긴다", () => {
    const copy = { ...cpin, final_url: "https://assets.publishing.service.gov.uk/media/b/IRN_CPIN_Christians.pdf" };
    expect(dropOverlaps([cpin, copy], [])).toEqual([cpin]);
  });
});

describe("문서 통째로 넣기", () => {
  it("문단이 많으면 나눠 보내고 합계를 돌려준다", async () => {
    const count = 320;
    const big: CollectedDoc = {
      ...doc,
      paragraphs: Array.from({ length: count }, (_, n) => ({ paraId: n, page: null, pageEnd: null, text: `p${n}`, fragment: false, heading: false, footnote: false })),
    };
    const ids = big.paragraphs.map((p) => p.paraId);
    const sizes: number[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const size = JSON.parse(init.body as string).paragraphs.length;
      sizes.push(size);
      return new Response(String(size), { status: 200 });
    }));
    const added = await archiveParagraphs(big, { paraIds: ids, vectors: ids.map((n) => long(n)) }, new Set(ids), "Iran", cfg);
    expect(sizes).toEqual([150, 150, 20]);
    expect(added).toBe(count);
  });

  it("이미 들어 있는 문단 수를 센다", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 200, headers: { "content-range": "0-0/42" } }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await storedParagraphs(cfg, "c".repeat(64))).toBe(42);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain(`coi_paragraphs?sha256=eq.${"c".repeat(64)}`);
    expect(init.method).toBe("HEAD");
  });
});
