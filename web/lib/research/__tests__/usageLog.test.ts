import { afterEach, describe, expect, it, vi } from "vitest";
import { usageOf } from "../openai";
import { createUsageMeter, saveTranslations, saveUsage, translationRows } from "../usageLog";
import type { EvidenceCard } from "../types";

const cfg = { url: "https://example.test", key: "secret", model: "text-embedding-3-large", search: false };

const card = (o: Partial<EvidenceCard>): EvidenceCard => ({
  id: "c1", issueId: "1", docId: "d1", url: "https://www.gov.uk/r", finalUrl: "https://www.gov.uk/r", kind: "html", sha256: "a".repeat(64),
  accessedAt: "2026-01-01T00:00:00Z", meta: { publisher: null, title: null, published: null, coverage: null }, paraIds: [3, 4],
  original: [3, 4].map((paraId) => ({ paraId, page: null, pageEnd: null, text: `p${paraId}`, fragment: false })),
  translation: ["번역3", "번역4"], relevance: "", limits: "", assessment: {} as EvidenceCard["assessment"], pct: 0, parts: [], readLevel: "",
  links: { source: "", pdfPage: null }, ...o,
});

afterEach(() => vi.unstubAllGlobals());

describe("사용량 읽기", () => {
  it("응답의 토큰 수와 웹 검색 횟수를 읽는다", () => {
    expect(usageOf({
      usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 400 }, output_tokens: 300, output_tokens_details: { reasoning_tokens: 120 } },
      output: [{ type: "web_search_call" }, { type: "message" }, { type: "web_search_call" }],
    })).toEqual({ input: 1000, cached: 400, output: 300, reasoning: 120, webSearches: 2 });
  });

  it("임베딩 응답과 usage가 없는 응답도 다룬다", () => {
    expect(usageOf({ usage: { prompt_tokens: 50, total_tokens: 50 } }).input).toBe(50);
    expect(usageOf(null)).toEqual({ input: 0, cached: 0, output: 0, reasoning: 0, webSearches: 0 });
  });
});

describe("사용량 모으기", () => {
  it("전체와 호출 종류별로 더한다", () => {
    const meter = createUsageMeter();
    const base = { model: "m", cached: 0, reasoning: 0, webSearches: 0, failed: false, hedged: false, ms: 10 };
    meter.record({ ...base, kind: "evidence_selection", input: 100, output: 40, reasoning: 10, hedged: true });
    meter.record({ ...base, kind: "evidence_selection", input: 0, output: 0, failed: true });
    meter.record({ ...base, kind: "embedding", input: 500, output: 0 });
    const { total, byKind } = meter.summary();
    expect(total).toMatchObject({ calls: 3, failed: 1, hedged: 1, input: 600, output: 40, reasoning: 10, ms: 30 });
    expect(byKind.evidence_selection).toMatchObject({ calls: 2, input: 100, output: 40 });
    expect(byKind.embedding).toMatchObject({ calls: 1, input: 500 });
  });
});

describe("번역문 모으기", () => {
  it("같은 문단은 한 번만, 번역이 덜 된 카드와 발견 전용 출처는 뺀다", () => {
    const rows = translationRows([
      card({}),
      card({ id: "c2", issueId: "2" }), // 같은 문단을 다른 쟁점 카드가 다시 씀
      card({ id: "c3", sha256: "b".repeat(64), translation: [] }), // 번역 검증 전
      card({ id: "c4", sha256: "c".repeat(64), finalUrl: "https://www.ecoi.net/en/document/1.html" }),
    ]);
    expect(rows).toEqual([
      { sha256: "a".repeat(64), para_id: 3, translation: "번역3" },
      { sha256: "a".repeat(64), para_id: 4, translation: "번역4" },
    ]);
  });
});

describe("저장 요청", () => {
  it("번역문은 모델·지시 버전과 함께 보내고, 보낼 게 없으면 요청하지 않는다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ added: 1, repeated: 1 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await saveTranslations(cfg, [card({})], "gpt-x", "select-1")).toEqual({ added: 1, repeated: 1 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example.test/rest/v1/rpc/save_coi_translations");
    expect(JSON.parse(init.body as string)).toMatchObject({ model: "gpt-x", prompt_version: "select-1", rows: [{ para_id: 3 }, { para_id: 4 }] });
    expect(await saveTranslations(cfg, [], "gpt-x", "select-1")).toEqual({ added: 0, repeated: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("사용량에는 쟁점 문장이 들어가지 않는다", async () => {
    const fetchMock = vi.fn(async () => new Response("null", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const meter = createUsageMeter();
    await saveUsage(cfg, { orgId: null, isOperator: true, country: "가나", issues: 2, docs: 10, cards: 5, elapsedMs: 1000, status: "done", ...meter.summary() });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(Object.keys(body.row).sort()).toEqual(["by_kind", "cards", "country", "docs", "elapsed_ms", "is_operator", "issues", "org_id", "status", "total"]);
    expect(body.row.issues).toBe(2);
  });
});
