import { describe, expect, it } from "vitest";
import { reduce, type ResearchState } from "@/components/research/useResearch";
import { collectOriginalChunk, type PartialOriginal } from "../originalChunks";
import { hasPiiInInput, parseNdjsonChunk, parseResearchRequest } from "../researchApi";
import type { EvidenceCard } from "../types";

describe("조사 요청 검증", () => {
  const ok = { issues: [{ id: "1", text: "야당 지지자 구금 위험" }], country: "샘플랜드", region: null, period: "2015~2017" };
  it("정상 요청", () => {
    expect(parseResearchRequest(ok)).toEqual(ok);
  });
  it("국가 없음·쟁점 없음·쟁점 과다·중복 id·이상한 기간은 거절", () => {
    expect(parseResearchRequest({ ...ok, country: null })).toBeNull();
    expect(parseResearchRequest({ ...ok, issues: [] })).toBeNull();
    expect(parseResearchRequest({ ...ok, issues: Array.from({ length: 7 }, (_, i) => ({ id: String(i), text: "t" })) })).toBeNull();
    expect(parseResearchRequest({ ...ok, issues: [{ id: "1", text: "a" }, { id: "1", text: "b" }] })).toBeNull();
    expect(parseResearchRequest({ ...ok, period: "2015년 3월 14일" })).toBeNull();
    // 지역을 문장으로 답해도 받는다(100자까지). 그보다 길면 거절한다
    expect(parseResearchRequest({ ...ok, region: "가".repeat(100) })?.region).toHaveLength(100);
    expect(parseResearchRequest({ ...ok, region: "가".repeat(101) })).toBeNull();
    expect(parseResearchRequest({ ...ok, issues: [{ id: "<script>", text: "a" }] })).toBeNull();
  });
  it("개인정보 후보가 남은 입력을 알아본다", () => {
    expect(hasPiiInInput(parseResearchRequest(ok)!)).toBe(false);
    expect(hasPiiInInput({ ...parseResearchRequest(ok)!, issues: [{ id: "1", text: "연락처 010-1234-5678로 협박" }] })).toBe(true);
  });
});

describe("NDJSON 스트림", () => {
  it("줄 단위로 끊고 남은 조각을 돌려준다", () => {
    const { events, rest } = parseNdjsonChunk('{"type":"log","message":"a"}\n\n{"type":"lo');
    expect(events).toEqual([{ type: "log", message: "a" }]);
    expect(rest).toBe('{"type":"lo');
    const next = parseNdjsonChunk(rest + 'g","message":"b"}\nnot json\n');
    expect(next.events).toEqual([{ type: "log", message: "b" }]);
  });
});

describe("원본 스트림", () => {
  it("다른 파일의 조각을 섞지 않고 완전히 받은 바이트만 반환한다", async () => {
    const a = "a".repeat(64);
    const b = "b".repeat(64);
    const parts = new Map<string, PartialOriginal>();
    const chunk = (sha256: string, offset: number, total: number, base64: string) =>
      collectOriginalChunk(parts, { type: "original", sha256, offset, total, base64 });
    expect(chunk(a, 0, 3, "AA==")).toBeUndefined();
    expect(chunk(b, 1, 2, "AQ==")).toBeUndefined();
    const second = chunk(b, 0, 1, "Ag==");
    expect(Array.from(new Uint8Array(await second!.arrayBuffer()))).toEqual([2]);
    expect(chunk(a, 2, 3, "Aw==")).toBeUndefined();
    const first = chunk(a, 1, 3, "/wM=");
    expect(Array.from(new Uint8Array(await first!.arrayBuffer()))).toEqual([0, 255, 3]);
    expect(parts.size).toBe(0);
  });
});

describe("화면 상태", () => {
  const card = (id: string) => ({ id, issueId: "1", pct: 50 }) as unknown as EvidenceCard;
  it("이벤트를 모으고 done의 keptIds로 중복 카드를 정리한다", () => {
    let s: ResearchState = reduce(undefined as unknown as ResearchState, { type: "start" });
    s = reduce(s, { type: "event", e: { type: "stage", stage: "plan", issueId: null, status: "start" } });
    expect(s.stages.plan.status).toBe("run");
    s = reduce(s, { type: "event", e: { type: "doc", row: { url: "u", title: "t", issueIds: ["1"], seriesId: null, docId: null, level: { kind: "found" } } } });
    s = reduce(s, { type: "event", e: { type: "doc", row: { url: "u", title: "t", issueIds: ["1"], seriesId: null, docId: "d", level: { kind: "read", pct: 20 } } } });
    expect(s.docs).toHaveLength(1);
    expect(s.docs[0].level.kind).toBe("read");
    s = reduce(s, { type: "event", e: { type: "card", card: card("a") } });
    s = reduce(s, { type: "event", e: { type: "card", card: card("a") } });
    s = reduce(s, { type: "event", e: { type: "card", card: card("b") } });
    expect(s.cards).toHaveLength(2);
    s = reduce(s, { type: "event", e: { type: "done", cards: 1, docs: 1, elapsedMs: 1000, keptIds: ["b"] } });
    expect(s.cards.map((c) => c.id)).toEqual(["b"]);
    expect(s.status).toBe("done");
  });

  it("같은 문서의 공식 주소로 갱신돼도 확인 수준과 발행기관을 한 행에 유지한다", () => {
    let state = reduce(undefined as unknown as ResearchState, { type: "start" });
    state = reduce(state, { type: "event", e: { type: "doc", row: {
      key: "euaa.europa.eu/report.pdf", url: "https://euaa.europa.eu/report.pdf", title: "Report",
      publisher: "EUAA", issueIds: ["1"], seriesId: "euaa", docId: null, level: { kind: "found" },
    } } });
    state = reduce(state, { type: "event", e: { type: "doc", row: {
      key: "euaa.europa.eu/report.pdf", url: "https://www.euaa.europa.eu/report.pdf", title: "Report",
      issueIds: ["1", "2"], seriesId: "euaa", docId: "doc", level: { kind: "read", pct: 6 },
    } } });
    expect(state.docs).toHaveLength(1);
    expect(state.docs[0]).toMatchObject({ publisher: "EUAA", issueIds: ["1", "2"], url: "https://www.euaa.europa.eu/report.pdf", level: { kind: "read", pct: 6 } });
  });

  it("조사를 중지해도 수신한 근거 카드는 유지한다", () => {
    let state = reduce(undefined as unknown as ResearchState, { type: "start" });
    state = reduce(state, { type: "event", e: { type: "card", card: card("already-read") } });
    state = reduce(state, { type: "stop" });
    expect(state.status).toBe("stopped");
    expect(state.cards.map(value => value.id)).toEqual(["already-read"]);
  });
});
