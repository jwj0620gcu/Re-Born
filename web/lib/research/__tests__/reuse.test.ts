import { describe, expect, it } from "vitest";
import { planReuse, type ResearchResult } from "../reuse";
import { evidenceIdentity } from "../evidenceIdentity";
import { reduce, reviewCards, type ResearchState } from "@/components/research/useResearch";
import type { DocRow, EvidenceCard, ResearchInput } from "../types";

const card = (docId: string, issueId: string, text: string): EvidenceCard =>
  ({
    id: `${docId}:${issueId}:p1`,
    issueId,
    docId,
    sha256: `sha-${docId}`,
    original: [{ paraId: 1, page: null, pageEnd: null, text, fragment: false }],
    assessment: { issue_fit: "direct" },
  }) as unknown as EvidenceCard;

const doc = (docId: string, issueIds: string[]): DocRow => ({
  key: docId, url: `https://example.org/${docId}`, title: docId, issueIds, seriesId: null, docId, level: { kind: "collected" },
});

const input = (issues: string[], period: string | null = "2020"): ResearchInput => ({
  issues: issues.map((text, i) => ({ id: String(i + 1), text })),
  country: "에티오피아",
  region: null,
  period,
});

const result: ResearchResult = {
  docs: [doc("a", ["1"]), doc("b", ["2"]), doc("c", ["1", "2"])],
  cards: [card("a", "1", "arrest"), card("b", "2", "torture"), card("c", "2", "detention")],
  support: [
    { issueId: "1", supportPct: 50, publishers: 1, counterCards: 0, cards: 1 },
    { issueId: "2", supportPct: 70, publishers: 2, counterCards: 0, cards: 2 },
  ],
  plans: { "1": { caseTypes: [], queries: ["q1"], editions: [] }, "2": { caseTypes: [], queries: ["q2"], editions: [] } },
  originals: {},
  elapsedMs: 1000,
};
const previous = { input: input(["체포 위험", "고문 위험"]), result };

describe("planReuse", () => {
  it("고친 것이 없으면 조사 없이 이전 결과를 그대로 쓴다", () => {
    const plan = planReuse(previous, input(["체포 위험", "고문 위험"]));
    expect(plan?.request).toBeNull();
    expect(plan?.sameIds).toBe(true);
    expect(plan?.carried.cards).toEqual(result.cards);
    expect(plan?.carried.elapsedMs).toBe(1000);
  });

  it("국가·지역·시기가 바뀌면 처음부터 조사한다", () => {
    expect(planReuse(previous, input(["체포 위험", "고문 위험"], "2021"))).toBeNull();
    expect(planReuse(previous, { ...input(["체포 위험", "고문 위험"]), country: "에리트레아" })).toBeNull();
  });

  it("겹치는 쟁점이 없으면 처음부터 조사한다", () => {
    expect(planReuse(previous, input(["징집 거부"]))).toBeNull();
    expect(planReuse(null, input(["체포 위험"]))).toBeNull();
  });

  it("바뀐 쟁점만 요청하고, 그대로인 쟁점의 결과는 새 번호로 가져온다", () => {
    // "체포 위험"을 지우고 "징집 거부"를 앞에 넣었다 → "고문 위험"이 2번에서 2번 그대로, 새 쟁점은 1번
    const plan = planReuse(previous, input(["징집 거부", "고문 위험"]));
    expect(plan?.request?.issues).toEqual([{ id: "1", text: "징집 거부" }]);
    expect(plan?.sameIds).toBe(false);
    expect(plan?.carried.cards.map((c) => c.issueId)).toEqual(["2", "2"]);
    expect(plan?.carried.docs.map((d) => [d.docId, d.issueIds])).toEqual([["b", ["2"]], ["c", ["2"]]]);
    expect(plan?.carried.support.map((s) => s.issueId)).toEqual(["2"]);
    expect(Object.keys(plan?.carried.plans ?? {})).toEqual(["2"]);
  });

  it("쟁점 순서만 바뀌면 조사 없이 번호를 바꿔 이어 쓰고, 채택 표시도 따라간다", () => {
    const plan = planReuse(previous, input(["고문 위험", "체포 위험"]));
    expect(plan?.request).toBeNull();
    expect(plan?.sameIds).toBe(false);
    const moved = plan!.carried.cards.find((c) => c.docId === "a")!;
    expect(moved.issueId).toBe("2");
    expect(moved.id).toBe("a:2:p1");
    expect(plan!.identityMap.get(evidenceIdentity(result.cards[0]))).toBe(evidenceIdentity(moved));
  });
});

describe("reduce — 바뀐 쟁점만 조사", () => {
  const base = planReuse(previous, input(["징집 거부", "고문 위험"]))!.carried;
  const idle = { status: "idle" } as ResearchState;

  it("이전 결과를 깔고 시작해, 끝날 때 중복 제거 목록에 없어도 남긴다", () => {
    let s = reduce(idle, { type: "start", base });
    expect(s.cards).toHaveLength(2);
    s = reduce(s, { type: "event", e: { type: "card", card: card("d", "1", "conscription") } });
    s = reduce(s, { type: "event", e: { type: "support", support: [{ issueId: "1", supportPct: 40, publishers: 1, counterCards: 0, cards: 1 }] } });
    s = reduce(s, { type: "event", e: { type: "doc", row: doc("c", ["1"]) } });
    s = reduce(s, { type: "event", e: { type: "done", cards: 1, docs: 1, elapsedMs: 5, keptIds: ["d:1:p1"] } });
    expect(s.status).toBe("done");
    expect(s.cards.map((c) => c.id).sort()).toEqual(["b:2:p1", "c:2:p1", "d:1:p1"]);
    expect(s.support.map((x) => x.issueId).sort()).toEqual(["1", "2"]);
    expect(s.docs.find((d) => d.docId === "c")?.issueIds.sort()).toEqual(["1", "2"]);
  });

  it("조사 중에는 번역·설명이 다 채워진 카드만 보이고, 끝나면 못 채운 카드도 보인다", () => {
    const pending = { ...card("d", "1", "conscription"), translation: [], annotationReview: { translation: true, notes: true } };
    const leftover = { ...base.cards[0], annotationReview: { translation: false, notes: true } };
    let s = reduce(idle, { type: "start", base: { ...base, cards: [leftover, base.cards[1]] } });
    s = reduce(s, { type: "event", e: { type: "card", card: pending } });
    // 이전 조사에서 가져온 카드는 더 채워지지 않으므로 숨기지 않는다
    expect(reviewCards(s).map((c) => c.id)).toEqual(["b:2:p1", "c:2:p1"]);
    const filled = reduce(s, { type: "event", e: { type: "card_annotations", id: pending.id, sha256: pending.sha256,
      annotations: { translation: ["번역"], relevance: "설명", limits: "유의점" } } });
    expect(reviewCards(filled).map((c) => c.id)).toContain("d:1:p1");
    expect(reviewCards(reduce(s, { type: "stop" })).map((c) => c.id)).toContain("d:1:p1");
    const done = reduce(s, { type: "event", e: { type: "done", cards: 1, docs: 1, elapsedMs: 5, keptIds: ["d:1:p1"] } });
    expect(reviewCards(done).map((c) => c.id)).toContain("d:1:p1");
  });

  it("조사 뒤 다시 채운 항목만 덮어쓰고, 남은 빈칸 표시를 따른다", () => {
    const pending = { ...card("d", "1", "conscription"), translation: [], relevance: "기존 설명", annotationReview: { translation: true, notes: false } };
    let s = reduce(reduce(idle, { type: "start" }), { type: "event", e: { type: "card", card: pending } });
    s = reduce(s, { type: "fill", id: pending.id, sha256: pending.sha256, patch: { translation: ["번역"], annotationReview: undefined } });
    expect(s.cards[0]).toMatchObject({ translation: ["번역"], relevance: "기존 설명", original: pending.original });
    expect(s.cards[0].annotationReview).toBeUndefined();
  });

  it("처음부터 조사하면 이전 결과를 남기지 않는다", () => {
    const s = reduce(reduce(idle, { type: "start", base }), { type: "start" });
    expect(s.cards).toEqual([]);
    expect(s.carriedIds).toEqual([]);
  });
});

describe("reduce — 추가 조사 (지금 결과를 깔고 모든 쟁점을 다시 조사)", () => {
  const idle = { status: "idle" } as ResearchState;
  const start = () => reduce(idle, { type: "start", base: result });

  it("이전 카드를 남기고 새로 찾은 근거만 더한다", () => {
    let s = start();
    s = reduce(s, { type: "event", e: { type: "card", card: card("d", "1", "conscription") } });
    s = reduce(s, { type: "event", e: { type: "done", cards: 1, docs: 1, elapsedMs: 5, keptIds: ["d:1:p1"] } });
    expect(s.cards.map((c) => c.id)).toEqual(["a:1:p1", "b:2:p1", "c:2:p1", "d:1:p1"]);
  });

  it("다른 출처에서 같은 문단(쟁점·원문이 같음)이 다시 나오면 이전 카드만 남긴다", () => {
    const again = { ...card("e", "1", "Arrest"), id: "e:1:p9" };
    let s = reduce(start(), { type: "event", e: { type: "card", card: again } });
    s = reduce(s, { type: "event", e: { type: "done", cards: 1, docs: 1, elapsedMs: 5, keptIds: [again.id] } });
    expect(s.cards.map((c) => c.id)).toEqual(["a:1:p1", "b:2:p1", "c:2:p1"]);
  });

  it("쟁점별 지지도는 이전 값과 새 값 중 높은 쪽을 남긴다", () => {
    let s = start();
    // 조사 시작 때 서버는 모든 쟁점을 0으로 알린다 — 이전 값을 지우면 안 된다
    s = reduce(s, { type: "event", e: { type: "support", support: [
      { issueId: "1", supportPct: 0, publishers: 0, counterCards: 0, cards: 0 },
      { issueId: "2", supportPct: 0, publishers: 0, counterCards: 0, cards: 0 },
    ] } });
    s = reduce(s, { type: "event", e: { type: "support", support: [
      { issueId: "1", supportPct: 80, publishers: 3, counterCards: 0, cards: 4 },
      { issueId: "2", supportPct: 30, publishers: 1, counterCards: 0, cards: 1 },
    ] } });
    expect(Object.fromEntries(s.support.map((x) => [x.issueId, x.supportPct]))).toEqual({ "1": 80, "2": 70 });
  });

  it("이전 카드가 나온 문서는 이번에 받지 못해도 받은 상태로 두고 쟁점만 합친다", () => {
    const failed: DocRow = { ...doc("a", ["2"]), level: { kind: "failed", stage: "collect", reason: "시간 초과" } };
    const s = reduce(start(), { type: "event", e: { type: "doc", row: failed } });
    const row = s.docs.find((d) => d.docId === "a")!;
    expect(row.level.kind).toBe("collected");
    expect(row.issueIds.sort()).toEqual(["1", "2"]);
  });

  it("이전 카드가 없는 문서는 이번 조사 상태를 따른다", () => {
    const found: DocRow = { ...doc("z", ["1"]), level: { kind: "found" } };
    let s = reduce(start(), { type: "event", e: { type: "doc", row: found } });
    s = reduce(s, { type: "event", e: { type: "doc", row: doc("z", ["1"]) } });
    expect(s.docs.find((d) => d.docId === "z")?.level.kind).toBe("collected");
  });
});
