/** 이슈 #34: 조사 파이프라인의 외부 전송 최소화. 가짜 데이터만 쓴다. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchDocument, stripQuery } from "../fetchDoc";
import type { LlmConfig } from "../openai";
import { buildPlan, safeEnglishIssue, type IssuePlan } from "../plan";
import { judgeDocument } from "../select";
import type { CollectedDoc } from "../types";

// structured(LLM 호출)만 바꿔 실제로 내보내는 입력을 붙잡는다
const calls: { input: string }[] = [];
let reply: unknown = null;
vi.mock("../openai", async (orig) => ({
  ...(await orig<typeof import("../openai")>()),
  structured: async (_cfg: LlmConfig, opts: { input: string; parse: (v: unknown) => unknown }) => {
    calls.push({ input: opts.input });
    return { value: opts.parse(reply), sources: [] };
  },
}));

const cfg: LlmConfig = { apiKey: "k", model: "m", embeddingModel: "e" };
beforeEach(() => {
  calls.length = 0;
});

describe("판정 입력에 쟁점 원문을 넣지 않는다", () => {
  it("한국어 쟁점 원문은 빠지고 영문 명제만 들어간다", async () => {
    const doc: CollectedDoc = {
      docId: "d", seriesId: null, url: "https://example.org/r", finalUrl: "https://example.org/r", kind: "html", sha256: "a".repeat(64), bytes: 1,
      accessedAt: "2026-01-01T00:00:00.000Z", pages: null, meta: { publisher: null, title: null, published: null, coverage: null },
      paragraphs: [{ paraId: 1, page: null, pageEnd: null, text: "Authorities detained opposition supporters.", fragment: false, heading: false, footnote: false }],
    };
    // 파이프라인처럼 계획의 쟁점(issueText 포함)이 그대로 넘어와도 원문이 새지 않아야 한다
    const planIssue: IssuePlan = {
      issueId: "1", issueText: "가나다 야당 지지자의 구금 위험", englishIssue: "Risk of detention for opposition supporters in Sampleland",
      topic: "opposition", caseTypes: ["political"], queries: [],
    };
    reply = { meta: { publisher: null, title: null, published: null, coverage: null }, selections: [] };
    await judgeDocument(cfg, doc, [1], [planIssue], { countryEn: "Sampleland", regionEn: null, period: "2019" });
    expect(calls).toHaveLength(1);
    expect(calls[0].input).toContain("issue_id=1: Risk of detention for opposition supporters in Sampleland");
    expect(calls[0].input).not.toContain("가나다");
    expect(calls[0].input).not.toContain("야당 지지자");
  });
});

describe("englishIssue 비식별 검사", () => {
  it("자리표시자·한글·개인정보 후보가 있으면 안전하지 않다", () => {
    expect(safeEnglishIssue("Risk of detention for opposition supporters")).toBe(true);
    expect(safeEnglishIssue("[이름1] was detained")).toBe(false);
    expect(safeEnglishIssue("Supporter of 야당 detained")).toBe(false);
    expect(safeEnglishIssue("Applicant reachable at 010-1234-5678 was detained")).toBe(false);
    expect(safeEnglishIssue("   ")).toBe(false);
  });

  it("buildPlan은 걸린 명제를 '국가명 주제어'로 바꾼다", async () => {
    reply = {
      country_en: "Sampleland",
      region_en: null,
      issues: [
        { id: "1", english_issue: "Applicant (passport M12345678) detained by police", topic: "opposition supporters", queries: [] },
        { id: "2", english_issue: "Returnees questioned at the airport", topic: "returnees", queries: [] },
      ],
    };
    const plan = await buildPlan(cfg, {
      issues: [{ id: "1", text: "가짜 쟁점 1" }, { id: "2", text: "가짜 쟁점 2" }],
      country: "샘플랜드", region: null, period: "2019",
    });
    expect(plan.issues[0].englishIssue).toBe("Sampleland opposition supporters");
    expect(plan.issues[1].englishIssue).toBe("Returnees questioned at the airport");
  });
});

describe("검증되지 않은 후보 URL 정리", () => {
  const publicDns = async () => ["93.184.216.34"];
  const html = "<!doctype html><html><body>" + "<p>text</p>".repeat(10) + "</body></html>";

  it("stripQuery는 쿼리·해시를 뗀다", () => {
    expect(stripQuery("https://ok.example/a/b.pdf?q=secret&x=1#frag")).toBe("https://ok.example/a/b.pdf");
    expect(stripQuery("not a url")).toBe("not a url");
  });

  it("verified=false면 쿼리 없이 요청하고, 기본값(검증됨)은 그대로 요청한다", async () => {
    const seen: string[] = [];
    const fetchImpl = (async (u: string | URL | Request) => {
      seen.push(String(u));
      return new Response(html, { headers: { "content-type": "text/html" } });
    }) as typeof fetch;
    const raw = "https://ok.example/report?ref=secret#p2";
    const un = await fetchDocument(raw, { resolve: publicDns, fetchImpl, verified: false });
    const ok = await fetchDocument(raw, { resolve: publicDns, fetchImpl });
    expect(seen).toEqual(["https://ok.example/report", raw]);
    expect(un.ok && un.finalUrl).toBe("https://ok.example/report");
    expect(un.url).toBe(raw); // 후보 식별용 원래 URL은 유지
    expect(ok.ok && ok.finalUrl).toBe(raw);
  });
});
