import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_ANALYZE_TEXT,
  MAX_EVENTS,
  analyzeDocument,
  buildAnalyzeRequest,
  normalizeWhen,
  parseAnalyzeRequest,
  parseAnalyzeResult,
  toExtracted,
} from "@/lib/analyzeApi";
import { POST } from "@/app/api/analyze/route";

const OK_RESULT = {
  country: "미얀마",
  region: "라카인주",
  events: [{ when: "2017년 8월", what: "군이 마을을 불태우고 신청인을 구금했다" }],
  risks: [{ risk: "체포·구금", actor: "군" }],
  issues: ["미얀마 군의 로힝야족 체포·구금 실태"],
};

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json", origin: "http://localhost", host: "localhost", ...headers },
    body: JSON.stringify(body),
  });
}

function openAIReply(content: unknown, finishReason = "stop"): Response {
  return Response.json({ choices: [{ finish_reason: finishReason, message: { content: JSON.stringify(content) } }] });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("parseAnalyzeResult", () => {
  it("정상 응답을 받고 시기는 연도만 남긴다", () => {
    const r = parseAnalyzeResult(OK_RESULT);
    expect(r?.country).toBe("미얀마");
    expect(r?.events[0].when).toBe("2017년");
  });

  it("빈 값·중복은 빼고, 개수가 넘치면 자른다", () => {
    const events = Array.from({ length: MAX_EVENTS + 3 }, (_, i) => ({ when: null, what: `사건 ${i}` }));
    const r = parseAnalyzeResult({
      ...OK_RESULT,
      region: "  ",
      events: [...events, { when: null, what: "사건 0" }, { when: null, what: "" }],
      issues: ["a", "a", ""],
    });
    expect(r?.region).toBeNull();
    expect(r?.events).toHaveLength(MAX_EVENTS);
    expect(r?.issues).toEqual(["a"]);
  });

  it("한국은 출신국으로 받지 않는다", () => {
    expect(parseAnalyzeResult({ ...OK_RESULT, country: "대한민국" })?.country).toBeNull();
  });

  it("모양이 어긋나면 null", () => {
    expect(parseAnalyzeResult(null)).toBeNull();
    expect(parseAnalyzeResult({ ...OK_RESULT, events: "x" })).toBeNull();
    expect(parseAnalyzeResult({ ...OK_RESULT, country: 3 })).toBeNull();
    expect(parseAnalyzeResult({ ...OK_RESULT, country: "가".repeat(41) })).toBeNull();
  });
});

describe("normalizeWhen", () => {
  it("연도가 없으면 미상, 기간은 처음~끝 연도", () => {
    expect(normalizeWhen("어릴 때")).toBeNull();
    expect(normalizeWhen(null)).toBeNull();
    expect(normalizeWhen("2018년부터 2020년까지")).toBe("2018~2020년");
  });
});

describe("buildAnalyzeRequest", () => {
  it("밖으로 나가는 글은 날짜를 연도만 남기고 마을 이름을 가린다", () => {
    const req = buildAnalyzeRequest("2019년 3월 14일 아무개마을에서 체포됐다.", []);
    expect(req.text).toContain("2019년");
    expect(req.text).not.toContain("14일");
    expect(req.text).not.toContain("아무개마을");
    expect(req.truncated).toBe(false);
  });

  it("긴 자료는 상한 안에서 자르고 잘랐다고 알린다", () => {
    const req = buildAnalyzeRequest("가나다라 ".repeat(5000), []);
    expect(req.text.length).toBeLessThanOrEqual(MAX_ANALYZE_TEXT);
    expect(req.truncated).toBe(true);
    expect(parseAnalyzeRequest(req)).not.toBeNull();
  });
});

describe("toExtracted", () => {
  it("자료에서 못 찾은 항목을 확인할 것으로 넘긴다", () => {
    const ex = toExtracted({ country: null, region: null, events: [], risks: [], issues: [] });
    expect(ex.needsConfirm).toEqual(["출신 국가", "출신 지역(도·주 단위)", "주요 사건과 시기", "주장하는 위험과 행위자"]);
  });
});

describe("analyzeDocument", () => {
  it("AI가 실패하면 규칙 추출로 돌아간다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
    const r = await analyzeDocument("국적: 미얀마\n2019년 군에 체포됐다.", [], new AbortController().signal);
    expect(r.source).toBe("rules");
    expect(r.extracted.country).toBe("미얀마");
  });

  it("AI 결과가 오면 그걸 쓴다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(OK_RESULT)));
    const r = await analyzeDocument("자료", [], new AbortController().signal);
    expect(r.source).toBe("ai");
    expect(r.extracted.region).toBe("라카인주");
  });
});

describe("POST /api/analyze", () => {
  const body = { text: "미얀마 라카인주 출신. 2017년 군에 구금됐다.", truncated: false };

  it("키가 없으면 503", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_MODEL", "");
    expect((await POST(post(body))).status).toBe(503);
  });

  it("가리지 않은 개인정보가 있으면 OpenAI로 보내지 않는다", async () => {
    vi.stubEnv("OPENAI_API_KEY", "k");
    vi.stubEnv("OPENAI_MODEL", "m");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await POST(post({ text: "연락처: 010-1234-5678", truncated: false }));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("다른 출처의 요청은 막는다", async () => {
    expect((await POST(post(body, { origin: "http://evil.test" }))).status).toBe(403);
  });

  it("AI 결과를 검증해 돌려준다", async () => {
    vi.stubEnv("OPENAI_API_KEY", "k");
    vi.stubEnv("OPENAI_MODEL", "m");
    vi.stubGlobal("fetch", vi.fn(async () => openAIReply(OK_RESULT)));
    const res = await POST(post(body, { "x-forwarded-for": "10.0.0.1" }));
    expect(res.status).toBe(200);
    expect(parseAnalyzeResult(await res.json())?.country).toBe("미얀마");
  });

  it("AI가 개인정보를 지어내 돌려주면 쓰지 않는다", async () => {
    vi.stubEnv("OPENAI_API_KEY", "k");
    vi.stubEnv("OPENAI_MODEL", "m");
    vi.stubGlobal("fetch", vi.fn(async () => openAIReply({ ...OK_RESULT, issues: ["연락처: 010-1234-5678"] })));
    const res = await POST(post(body, { "x-forwarded-for": "10.0.0.2" }));
    expect(res.status).toBe(502);
  });

  it("답이 잘리면 502", async () => {
    vi.stubEnv("OPENAI_API_KEY", "k");
    vi.stubEnv("OPENAI_MODEL", "m");
    vi.stubGlobal("fetch", vi.fn(async () => openAIReply({}, "length")));
    const res = await POST(post(body, { "x-forwarded-for": "10.0.0.3" }));
    expect(res.status).toBe(502);
  });
});
