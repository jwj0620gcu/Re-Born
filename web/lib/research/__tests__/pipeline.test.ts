import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { extractParagraphs } from "../extract";
import * as extractModule from "../extract";
import { sha256 } from "../fetchDoc";
import type { LlmConfig } from "../openai";
import { DEFAULT_OPTIONS, preferStated, runResearch, type PipelineDeps } from "../pipeline";
import type { ResearchPlan } from "../plan";
import { repairAnnotations, type RawJudgement } from "../select";
import type { EvidenceCard, ResearchEvent, ResearchInput } from "../types";

const PDF = new Uint8Array(readFileSync(path.join(__dirname, "fixtures", "layout.pdf")));
const NOW = new Date("2026-11-18T00:00:00Z");
const cfg: LlmConfig = { apiKey: "k", model: "m", embeddingModel: "e" };
const input: ResearchInput = {
  issues: [
    { id: "1", text: "야당 지지자의 구금 위험" },
    { id: "2", text: "귀국 시 공항 심문 위험" },
  ],
  country: "샘플랜드",
  region: null,
  period: "2019",
};

/** 단어 가방 임베딩: 같은 단어가 많을수록 가깝다 (결정적) */
const VOCAB = ["arrest", "detain", "opposition", "airport", "return", "asylum", "questioning", "movement", "police"];
const bow = (t: string) => VOCAB.map((w) => (t.toLowerCase().includes(w) ? 1 : 0) + 0.01);

function makeDeps(log: string[]): PipelineDeps {
  return {
    plan: async (): Promise<ResearchPlan> => ({
      countryEn: "Sampleland",
      regionEn: null,
      editions: [],
      issues: [
        { issueId: "1", issueText: input.issues[0].text, englishIssue: "opposition supporters arrest detain", topic: "opposition", caseTypes: ["political"], queries: [] },
        { issueId: "2", issueText: input.issues[1].text, englishIssue: "return asylum airport questioning", topic: "returnees", caseTypes: ["return"], queries: [] },
      ],
    }),
    discover: async (_c, _p, onBatch) => {
      const candidates = [
        { url: "https://broken.example/missing.pdf", title: "Broken", query: "q", issueIds: ["1", "2"], seriesId: null, targetCovers: null, verified: true, priority: 0 },
        { url: "https://reports.example/sampleland-2019.pdf", title: "Sample Country Report 2019", query: "q", issueIds: ["1"], seriesId: null, targetCovers: null, verified: true, priority: 0 },
      ];
      onBatch?.(candidates, 1, 1);
      return { candidates, failedBatches: 0 };
    },
    fetchDocument: async (url) => {
      log.push(`fetch ${url}`);
      if (url.includes("broken")) return { ok: false, url, reason: "HTTP 404" };
      return { ok: true, url, finalUrl: url, kind: "pdf", bytes: PDF, sha256: sha256(PDF), accessedAt: NOW.toISOString() };
    },
    embed: async (_c, texts) => texts.map(bow),
    rank: async (_c, doc, issues, vecs) => {
      const m = new Map<string, { paraId: number; score: number }[]>();
      for (const i of issues) {
        const q = vecs.get(i.issueId)!;
        const scored = doc.paragraphs.filter((p) => !p.heading).map((p) => ({ paraId: p.paraId, score: bow(p.text).reduce((s, v, k) => s + v * q[k], 0) }));
        m.set(i.issueId, scored.sort((a, b) => b.score - a.score));
      }
      return m;
    },
    judge: async (_c, doc, shown): Promise<RawJudgement> => {
      log.push(`judge shown=${shown.join(",")}`);
      const find = (s: string) => doc.paragraphs.find((p) => p.text.includes(s))!.paraId;
      const a = { issue_fit: "direct", time: "match", region: "national", group: "match", activity_level: "broader", risk_type: "match", source_tier: "gov_io", specificity: "concrete", stance: "supports" };
      return {
        meta: { publisher: "Sample Agency", title: "Sample Country Report", published: "2020", coverage: "2019" },
        selections: [
          { issue_id: "1", para_ids: [find("Authorities arrested"), find("Human rights organizations")], translation: ["당국은 체포하였다.", "단체들은 기록하였다."], relevance: "구금 양상", limits: "지역 미상", assessment: a },
          { issue_id: "2", para_ids: [find("Returnees who had sought asylum")], translation: ["귀환자는 공항에서 심문을 받았다."], relevance: "귀국 시 심문", limits: "빈도 미상", assessment: { ...a, risk_type: "related" } },
          // 열람하지 않은 문단을 고른 경우 → 게이트에서 제외되어야 한다
          { issue_id: "2", para_ids: [999], translation: ["x"], relevance: "r", limits: "l", assessment: a },
        ],
      };
    },
  };
}

describe("파이프라인 통합 (모의 LLM·웹, 실제 PDF 추출)", () => {
  it.each(["403", "empty"] as const)("미등록 원본이 읽히지 않으면 같은 문서의 공개 게재본에서 원문 카드를 만든다 (%s)", async failure => {
    const deps = makeDeps([]);
    const original = "https://reports.example/sampleland-2019.pdf";
    const record = "https://www.ecoi.net/en/document/4321.html";
    const attachment = "https://www.ecoi.net/en/file/local/4321/report.pdf";
    const discover = deps.discover;
    deps.discover = async (conf, plan) => {
      const { candidates, failedBatches } = await discover(conf, plan);
      return { candidates: candidates.filter(c => c.url === original), failedBatches };
    };
    deps.searchMirrors = vi.fn().mockResolvedValue([record]);
    deps.fetchDocument = vi.fn(async (url, _verified, expectedOriginal) => {
      if (url === record && expectedOriginal === original) return {
        ok: true as const, url, finalUrl: attachment, kind: "pdf" as const, bytes: PDF,
        sha256: sha256(PDF), accessedAt: NOW.toISOString(), publicCopy: true,
      };
      if (failure === "403") return { ok: false as const, url, reason: "HTTP 403" };
      const bytes = new TextEncoder().encode("<html><body></body></html>");
      return { ok: true as const, url, finalUrl: url, kind: "html" as const, bytes,
        sha256: sha256(bytes), accessedAt: NOW.toISOString() };
    });
    const cards = await runResearch(cfg, input, () => undefined, {
      ...DEFAULT_OPTIONS, maxDocs: 1, deadline: Date.now() + 180_000, now: NOW,
    }, deps);
    expect(deps.fetchDocument).toHaveBeenNthCalledWith(2, record, true, original);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({ url: original, finalUrl: attachment, sha256: sha256(PDF) });
    const { paragraphs } = await extractParagraphs(PDF, "pdf");
    expect(cards[0].original[0].text).toBe(paragraphs.find(p => p.paraId === cards[0].original[0].paraId)?.text);
  });

  it("발견→수집→추출→선별→카드를 거쳐 원문 그대로의 카드를 낸다", async () => {
    const events: ResearchEvent[] = [];
    const log: string[] = [];
    const originals = new Map<string, Uint8Array>();
    let originalSends = 0;
    const cards = await runResearch(cfg, input, (e) => events.push(e), {
      maxDocs: 1, perIssueMin: 1, concurrency: 1, maxPdfPages: 400, discoverBudgetMs: 90_000,
      deadline: Date.now() + 600_000, now: NOW,
      preserveOriginal: async (digest, bytes) => {
        originalSends += 1;
        originals.set(digest, bytes);
      },
    }, makeDeps(log));

    expect(originalSends).toBe(1);
    expect(originals.get(sha256(PDF))).toEqual(PDF);

    // 실패한 URL 다음에 예비 후보로 대체 수집
    expect(log.filter((l) => l.startsWith("fetch"))).toEqual(["fetch https://broken.example/missing.pdf", "fetch https://reports.example/sampleland-2019.pdf"]);
    const failedRow = events.find((e) => e.type === "doc" && e.row.level.kind === "failed");
    expect(failedRow && failedRow.type === "doc" && failedRow.row.level.kind === "failed" && failedRow.row.level.reason).toBe("HTTP 404");

    // 카드 원문 = 추출기가 원본에서 잘라낸 문단 그대로
    const { paragraphs } = await extractParagraphs(PDF, "pdf");
    expect(cards).toHaveLength(2);
    for (const c of cards) {
      for (const o of c.original) expect(o.text).toBe(paragraphs.find((p) => p.paraId === o.paraId)!.text);
      expect(c.translation).toHaveLength(c.original.length);
      expect(c.sha256).toBe(sha256(PDF));
      expect(c.links.pdfPage).toMatch(/#page=\d+$/);
    }
    const c1 = cards.find((c) => c.issueId === "1")!;
    expect(c1.original[0].page).toBe(1);
    expect(c1.links.pdfPage).toBe("https://reports.example/sampleland-2019.pdf#page=1");
    // 메타: 발행 연도 2020은 문서에 없으므로 미상, 다루는 연도 2019는 머리말에 있었지만 머리말은 버려졌으므로 검색 제목에서 확인
    expect(c1.meta.published).toBeNull();
    expect(c1.meta.coverage).toBe("2019");
    // 열람하지 않은 문단 선택은 제외되고 로그에 남는다
    expect(events.some((e) => e.type === "log" && e.message.includes("열람하지 않은 문단"))).toBe(true);

    // 진행 이벤트 순서: plan → discover → collect → support → done
    const stages = events.filter((e) => e.type === "stage").map((e) => (e.type === "stage" ? `${e.stage}:${e.status}` : ""));
    expect(stages).toEqual(["plan:start", "plan:done", "discover:start", "discover:done", "collect:start", "collect:done"]);
    const support = events.find((e) => e.type === "support");
    expect(support && support.type === "support" && support.support.map((s) => s.issueId)).toEqual(["1", "2"]);
    const done = events[events.length - 1];
    expect(done.type).toBe("done");
    if (done.type === "done") expect(done.keptIds).toEqual(cards.map((c) => c.id));
    // 문서 행은 마지막에 '열람' 수준으로 갱신
    const rows = events.filter((e) => e.type === "doc" && e.row.url.includes("sampleland"));
    const last = rows[rows.length - 1];
    expect(last.type === "doc" && last.row.level.kind).toBe("read");
  });

  it("저장된 발행일을 표시해도 같은 원문과 쟁점의 근거 카드가 나온다", async () => {
    const candidate = {
      url: "https://reports.example/sampleland-2019.pdf", title: "Sample Country Report 2019",
      query: "q", issueIds: ["1"], seriesId: null, targetCovers: null, verified: true, priority: 0,
    };
    const run = async (storedPublication?: { sha256: string; published: string }) => runResearch(cfg, input, () => undefined, {
      ...DEFAULT_OPTIONS, maxDocs: 1, now: NOW, deadline: Date.now() + 90_000,
      corpusCandidates: async () => [{ ...candidate, storedPublication }],
    }, makeDeps([]));
    const unknown = await run();
    const dated = await run({ sha256: sha256(PDF), published: "2020-04-01" });
    expect(dated.map((card) => [card.id, card.pct])).toEqual(unknown.map((card) => [card.id, card.pct]));
    expect(dated).toHaveLength(2);
    expect(dated.every((card) => card.meta.published === "2020-04-01")).toBe(true);
    expect(unknown.every((card) => card.meta.published === null)).toBe(true);
  });

  it("웹 원문의 해시로 날짜를 찾고, 조회가 느릴 때도 근거 카드를 반환한다", async () => {
    const run = async (publicationForOriginal: (sha256: string, signal: AbortSignal) => Promise<string | null>) =>
      runResearch(cfg, input, () => undefined, {
        ...DEFAULT_OPTIONS, maxDocs: 1, now: NOW, deadline: Date.now() + 90_000, publicationForOriginal,
      }, makeDeps([]));
    const lookup = vi.fn(async () => "2020-04-01");
    const dated = await run(lookup);
    const slow = await run(() => new Promise(() => undefined));
    expect(lookup).toHaveBeenCalledWith(sha256(PDF), expect.any(AbortSignal));
    expect(dated).toHaveLength(2);
    expect(dated.map((card) => [card.id, card.pct])).toEqual(slow.map((card) => [card.id, card.pct]));
    expect(dated.every((card) => card.meta.published === "2020-04-01")).toBe(true);
    expect(slow.every((card) => card.meta.published === null)).toBe(true);
  });

  it("카드를 전송한 뒤 도착한 발행정보를 같은 원문의 모든 카드에 반영한다", async () => {
    const deps = makeDeps([]);
    const baseFetch = deps.fetchDocument;
    let resolveMetadata: (value: { published: string; publisher: string }) => void = () => undefined;
    const metadata = new Promise<{ published: string; publisher: string }>(resolve => { resolveMetadata = resolve; });
    deps.fetchDocument = async (...args) => {
      const got = await baseFetch(...args);
      return got.ok ? { ...got, lookupCatalogue: () => metadata } : got;
    };
    const events: ResearchEvent[] = [];
    const cards = await runResearch(cfg, input, event => {
      events.push(event);
      if (event.type === "card") resolveMetadata({ published: "2020-04-01", publisher: "Publisher from record" });
    }, { ...DEFAULT_OPTIONS, maxDocs: 1, now: NOW, deadline: Date.now() + 90_000 }, deps);
    const first = events.find(event => event.type === "card");
    expect(first?.card.meta.published).toBeNull();
    expect(cards).toHaveLength(2);
    const expected = { published: "2020-04-01", publisher: "Publisher from record" };
    expect(cards.every(card => card.meta.published === expected.published && card.meta.publisher === expected.publisher)).toBe(true);
    expect(events).toContainEqual(expect.objectContaining({
      type: "doc_meta", sha256: sha256(PDF), meta: expect.objectContaining(expected),
    }));
  });

  it("후보가 없으면 빈 결과로 끝내고 오류 이벤트를 낸다", async () => {
    const events: ResearchEvent[] = [];
    const deps = makeDeps([]);
    deps.discover = async () => ({ candidates: [], failedBatches: 2 });
    const cards = await runResearch(cfg, input, (e) => events.push(e), { maxDocs: 3, perIssueMin: 1, concurrency: 1, maxPdfPages: 400, discoverBudgetMs: 90_000, deadline: Date.now() + 600_000, now: NOW }, deps);
    expect(cards).toEqual([]);
    expect(events.some((e) => e.type === "error" && e.code === "no_candidates")).toBe(true);
    expect(events[events.length - 1].type).toBe("done");
  });
});

describe("문서 창고 후보", () => {
  it("수집 상한 안에서 자리를 먼저 받는다", async () => {
    const events: ResearchEvent[] = [];
    const log: string[] = [];
    const stored = "https://library.example/sampleland-note.pdf";
    const corpusCandidates = async () => [
      { url: stored, title: "Stored Note", query: "문서 창고", issueIds: ["1"], seriesId: null, targetCovers: null, verified: true, priority: 0 },
    ];
    await runResearch(cfg, input, (e) => events.push(e), {
      maxDocs: 2, perIssueMin: 1, concurrency: 1, maxPdfPages: 400, discoverBudgetMs: 90_000, deadline: Date.now() + 600_000, now: NOW, corpusCandidates,
    }, makeDeps(log));
    const fetched = log.filter((line) => line.startsWith("fetch "));
    expect(fetched[0]).toBe(`fetch ${stored}`);
    // 상한 2건 = 창고 1건 + 웹 검색 1건(받지 못하면 예비 후보로 바꾼다)
    expect(new Set(fetched).size).toBe(3);
    expect(events.some((e) => e.type === "log" && e.message === "문서 창고에서 후보 1건")).toBe(true);
  });
});

describe("문서 하나의 예외", () => {
  it("전체 조사를 멈추지 않고 그 문서만 실패로 기록한다", async () => {
    const events: ResearchEvent[] = [];
    const deps = makeDeps([]);
    const realFetch = deps.fetchDocument;
    deps.fetchDocument = async (url, verified) => {
      if (url.includes("broken")) throw new Error("socket hang up");
      return realFetch(url, verified);
    };
    const cards = await runResearch(cfg, input, (e) => events.push(e), { maxDocs: 2, perIssueMin: 1, concurrency: 2, maxPdfPages: 400, discoverBudgetMs: 90_000, deadline: Date.now() + 600_000, now: NOW }, deps);
    expect(cards.length).toBeGreaterThan(0);
    expect(events.some((e) => e.type === "doc" && e.row.level.kind === "failed" && e.row.level.reason === "처리 중 오류")).toBe(true);
    expect(events[events.length - 1].type).toBe("done");
  });
});

describe("시간 예산", () => {
  it("마감이 지나면 진행 중인 선별을 멈추고 그때까지의 결과로 끝낸다", async () => {
    const events: ResearchEvent[] = [];
    const deps = makeDeps([]);
    // 선별(LLM)이 취소 신호를 받을 때까지 끝나지 않는 상황
    deps.judge = (c) => new Promise((_, reject) => c.signal?.addEventListener("abort", () => reject(new Error("cancelled"))));
    const t0 = Date.now();
    const cards = await runResearch(cfg, input, (e) => events.push(e), { maxDocs: 2, perIssueMin: 1, concurrency: 2, maxPdfPages: 400, discoverBudgetMs: 90_000, deadline: Date.now() + 1500, now: NOW }, deps);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(cards).toEqual([]);
    expect(events[events.length - 1].type).toBe("done");
    // 중단된 문서는 실패로 기록되고, 그 뒤에 카드가 나오지 않는다
    expect(events.some((e) => e.type === "doc" && e.row.level.kind === "failed" && /시간|중단/.test(e.row.level.reason))).toBe(true);
  });

  it("쪽 수 상한을 넘는 PDF는 글자를 꺼내기 전에 거절한다", async () => {
    const events: ResearchEvent[] = [];
    await runResearch(cfg, input, (e) => events.push(e), { maxDocs: 1, perIssueMin: 1, concurrency: 1, maxPdfPages: 1, discoverBudgetMs: 90_000, deadline: Date.now() + 600_000, now: NOW }, makeDeps([]));
    expect(events.some((e) => e.type === "doc" && e.row.level.kind === "failed" && e.row.level.reason.includes("상한 1쪽 초과"))).toBe(true);
  });
});

it("keeps completed evidence when another issue fails on a long shortlist", async () => {
  const deps = makeDeps([]);
  const url = "https://reports.example/long-report";
  const candidate = { url, title: "Sample Country Report 2019", query: "q", issueIds: ["1", "2"], seriesId: null, targetCovers: null, verified: true, priority: 0 };
  const body = "<html><body>" + Array.from({length: 96}, (_, i) =>
    `<p>Source paragraph ${i + 1} reports security measures during 2019 for the examined population.</p>`).join("") + "</body></html>";
  const bytes = new TextEncoder().encode(body);
  deps.discover = async () => ({ candidates: [candidate], failedBatches: 0 });
  deps.fetchDocument = async () => ({ ok: true, url, finalUrl: url, kind: "html", bytes, sha256: sha256(bytes), accessedAt: NOW.toISOString() });
  deps.rank = async () => new Map([
    ["1", Array.from({length: 8}, (_, i) => ({paraId: 10 + 3 * i, score: 1 - i / 10}))],
    ["2", Array.from({length: 8}, (_, i) => ({paraId: 51 + 3 * i, score: 1 - i / 10}))],
  ]);
  const calls: string[][] = [];
  const sequence: string[] = [];
  let firstCardSeen!: () => void;
  const firstCard = new Promise<void>(resolve => { firstCardSeen = resolve; });
  const events: ResearchEvent[] = [];
  deps.judge = async (_cfg, doc, shown, issues) => {
    calls.push(issues.map(i => i.issueId));
    if (issues.some(i => i.issueId === "2")) {
      await firstCard;
      sequence.push("late_batch_failed");
      throw new Error("llm_timeout");
    }
    expect(shown).toContain(10);
    expect(shown).not.toContain(51);
    return {
      meta: doc.meta,
      selections: [{
        issue_id: "1", para_ids: [10], translation: ["당국이 조치를 취하였다."],
        relevance: "조치를 다룬다.", limits: "범위 미상.",
        assessment: { issue_fit: "partial", time: "match", region: "national", group: "match", activity_level: "unknown", risk_type: "related", source_tier: "research", specificity: "general", stance: "supports" },
      }],
    };
  };
  const cards = await runResearch(cfg, input, e => {
    events.push(e);
    if (e.type === "card") {
      sequence.push("card");
      firstCardSeen();
    }
  }, {
    maxDocs: 1, perIssueMin: 1, concurrency: 1, maxPdfPages: 400, discoverBudgetMs: 90_000,
    deadline: Date.now() + 180_000, now: NOW,
    preserveOriginal: async (digest, original) => {
      expect(digest).toBe(sha256(bytes));
      expect(original).toEqual(bytes);
      sequence.push("original");
    },
  }, deps);
  expect(sequence).toEqual(["original", "card", "late_batch_failed"]);
  expect(calls).toEqual([["1"], ["2"]]);
  expect(cards.map(c => c.issueId)).toEqual(["1"]);
  expect(events).toContainEqual(expect.objectContaining({type: "log", message: expect.stringContaining("쟁점 2")}));
});

it("번역 재검증에 실패해도 원문 카드를 유지하고, 성공한 설명만 갱신한다", async () => {
  const deps = makeDeps([]);
  const judge = deps.judge;
  deps.judge = async (...args) => {
    const result = await judge(...args);
    result.selections[0].translation[0] += "[999]";
    result.selections[1].relevance += "[이름1]";
    return result;
  };
  const events: ResearchEvent[] = [];
  deps.repairAnnotations = repairAnnotations;
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    expect(body.text.format.name).toBe("evidence_annotation_repair");
    expect(events.filter(e => e.type === "card")).toHaveLength(2);
    const inputs = JSON.parse(body.input);
    expect(inputs.map((card: { pending: { notes: boolean; translation: boolean } }) => card.pending)).toEqual([
      { translation: true, notes: false }, { translation: false, notes: true },
    ]);
    return Response.json({ output: [{ type: "message", content: [{
      type: "output_text", text: JSON.stringify({ cards: [
        { id: inputs[0].id, translation: ["잘못된 각주[999]", "기록하였다."], relevance: "", limits: "", purpose: "" },
        { id: inputs[1].id, translation: [], relevance: "공항 심문 보고", limits: "빈도 미상", purpose: "" },
      ] }),
    }] }] });
  });
  const options = { ...DEFAULT_OPTIONS, maxDocs: 1, concurrency: 1, deadline: Date.now() + 120_000 };
  const cards = await runResearch(cfg, input, e => events.push(e), options, deps).finally(() => fetch.mockRestore());
  expect(cards.find(card => card.issueId === "1")).toMatchObject({ translation: [], annotationReview: { translation: true } });
  const repaired = cards.find(card => card.issueId === "2")!;
  expect(repaired.relevance).toBe("공항 심문 보고");
  expect(events).toContainEqual(expect.objectContaining({ type: "card_annotations", id: repaired.id, sha256: repaired.sha256 }));
});

it("긴 PDF의 검증된 발췌를 번역보다 먼저 전송하고 번역 실패 뒤에도 유지한다", async () => {
  const deps = makeDeps([]);
  const parsed = await extractParagraphs(PDF, "pdf");
  const extract = vi.spyOn(extractModule, "extractParagraphs").mockResolvedValue({ ...parsed, pages: 83 });
  const events: ResearchEvent[] = [];
  let firstCardBeforeTranslation: ResearchEvent | undefined;
  const judge = deps.judge;
  deps.judge = async (...args) => {
    expect(args[4].deferAnnotations).toBe(true);
    const judgement = await judge(...args);
    return { ...judgement, selections: judgement.selections.map(selection => ({
      ...selection, translation: [], relevance: "", limits: "",
    })) };
  };
  deps.repairAnnotations = vi.fn(async () => {
    firstCardBeforeTranslation ??= events.find(event => event.type === "card");
    throw new Error("annotation timeout");
  });
  const cards = await runResearch(cfg, input, e => events.push(e), {
    ...DEFAULT_OPTIONS, maxDocs: 1, concurrency: 1, deadline: Date.now() + 120_000,
  }, deps).finally(() => extract.mockRestore());
  expect(deps.repairAnnotations).toHaveBeenCalled();
  expect(firstCardBeforeTranslation).toMatchObject({
    card: { sha256: sha256(PDF), translation: [], annotationReview: { translation: true } },
  });
  expect(cards).toHaveLength(2);
  expect(cards.every(card => card.original.length > 0 && card.translation.length === 0)).toBe(true);
});

it("문서 처리 중에 못 채운 번역·설명은 조사 끝에 타당성 높은 카드부터 다시 채운다", async () => {
  const deps = makeDeps([]);
  const parsed = await extractParagraphs(PDF, "pdf");
  const extract = vi.spyOn(extractModule, "extractParagraphs").mockResolvedValue({ ...parsed, pages: 83 });
  const events: ResearchEvent[] = [];
  const judge = deps.judge;
  deps.judge = async (...args) => {
    const judgement = await judge(...args);
    return { ...judgement, selections: judgement.selections.map(selection => ({ ...selection, translation: [], relevance: "", limits: "" })) };
  };
  const retried: number[] = [];
  let collecting = true;
  deps.repairAnnotations = vi.fn(async (_cfg: LlmConfig, cards: readonly EvidenceCard[]) => {
    // 문서를 처리하는 동안에는 실패한다(시간 초과와 같다). 조사 끝의 재시도는 카드 한 장씩 온다
    if (collecting) throw new Error("annotation timeout");
    expect(cards).toHaveLength(1);
    retried.push(cards[0].pct);
    return cards.map(card => ({ ...card, translation: card.original.map(() => "번역"), relevance: "설명", limits: "유의점", annotationReview: undefined }));
  }) as NonNullable<PipelineDeps["repairAnnotations"]>;
  const cards = await runResearch(cfg, input, (e) => {
    if (e.type === "stage" && e.stage === "collect" && e.status === "done") collecting = false;
    events.push(e);
  }, { ...DEFAULT_OPTIONS, maxDocs: 1, concurrency: 1, deadline: Date.now() + 120_000 }, deps).finally(() => extract.mockRestore());
  expect(cards).toHaveLength(2);
  expect(cards.every(card => card.translation.length === card.original.length && card.relevance === "설명" && !card.annotationReview)).toBe(true);
  expect(retried).toEqual([...retried].sort((a, b) => b - a));
  expect(events.filter(e => e.type === "card_annotations").map(e => e.type === "card_annotations" && e.id).sort()).toEqual(cards.map(card => card.id).sort());
  // 화면은 완료 신호 전에 채워진 번역을 받는다
  expect(events.findLastIndex(e => e.type === "card_annotations")).toBeLessThan(events.findIndex(e => e.type === "done"));
});

describe("발행일 고르기", () => {
  it("본문과 머리의 연도가 같으면 머리의 ISO 날짜를 쓴다", () => {
    expect(preferStated("Monday, 25 Feb 2019 05:15", "2019-02-25")).toBe("2019-02-25");
    expect(preferStated(null, "2019-02-25")).toBe("2019-02-25");
    expect(preferStated("14 June 2017", null)).toBe("14 June 2017");
  });

  it("연도가 다르거나 머리 값이 ISO가 아니면 본문에 적힌 값을 따른다", () => {
    expect(preferStated("March 2025", "2019-02-25")).toBe("March 2025");
    expect(preferStated("20 December 2021", "April 2021")).toBe("20 December 2021");
  });
});
