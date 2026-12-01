import { describe, expect, it, vi } from "vitest";
import { asksProtectionAfterReporting, buildCards, constrainAssessment, dedupeAcrossDocs, expandedSelectionBatch, judgeDocument, selectionBatches, shownSet, verifyMeta, type RawJudgement } from "../select";
import { orderForReview } from "../score";
import type { Assessment, CollectedDoc, Paragraph } from "../types";

const NOW = new Date("2026-11-18T00:00:00Z");
const para = (id: number, text: string, extra: Partial<Paragraph> = {}): Paragraph => ({
  paraId: id, page: 3, pageEnd: 3, text, fragment: false, heading: false, footnote: false, ...extra,
});
const DOC: CollectedDoc = {
  docId: "state-gov-aaaa",
  url: "https://www.state.gov/reports/2019-country-reports-on-human-rights-practices/sampleland/",
  finalUrl: "https://www.state.gov/reports/2019-country-reports-on-human-rights-practices/sampleland/",
  kind: "html",
  sha256: "a".repeat(64),
  bytes: 1000,
  accessedAt: "2026-11-18T00:00:00.000Z",
  pages: null,
  paragraphs: [
    para(1, "2019 Country Reports on Human Rights Practices: Sampleland", { heading: true }),
    para(2, "Section 1. Arbitrary Arrest", { heading: true }),
    para(3, "Authorities arrested opposition supporters in the Northern Province during 2019."),
    para(4, "Detainees were held without charge for weeks."),
    para(5, "The government denied political motivation."),
    para(6, "Unrelated paragraph about tourism statistics."),
  ],
  meta: { publisher: "U.S. Department of State", title: "2019 Country Reports on Human Rights Practices: Sampleland", published: null, coverage: null },
  seriesId: "usdos_hr",
};
const A: Assessment = {
  issue_fit: "direct", time: "match", region: "match", group: "match", activity_level: "broader",
  risk_type: "match", source_tier: "ngo_major", specificity: "concrete", stance: "supports",
};
const sel = (o: Partial<RawJudgement["selections"][number]> = {}): RawJudgement["selections"][number] => ({
  issue_id: "1", para_ids: [3, 4], translation: ["번역3", "번역4"], relevance: "관련", limits: "한계",
  assessment: { ...A } as unknown as Record<string, unknown>, ...o,
});
const ctx = { period: "2019", regionEn: "Northern Province", searchTitle: "t", now: NOW };

describe("카드 게이트 (⑪)", () => {
  it("원문은 수집본에서 잘라 넣고, 번역은 문단 순서와 맞춘다", () => {
    const { cards, rejected } = buildCards(DOC, [1, 2, 3, 4, 5], { meta: DOC.meta, selections: [sel({ para_ids: [4, 3], translation: ["번역4", "번역3"] })] }, ["1"], ctx);
    expect(rejected).toEqual([]);
    expect(cards).toHaveLength(1);
    expect(cards[0].original.map((o) => o.text)).toEqual([DOC.paragraphs[2].text, DOC.paragraphs[3].text]);
    expect(cards[0].translation).toEqual(["번역3", "번역4"]);
    expect(cards[0].paraIds).toEqual([3, 4]);
  });

  it("사건에 불리한 근거(stance=limits)는 카드로 만들지 않는다", () => {
    const { cards, rejected } = buildCards(DOC, [1, 2, 3, 4, 5], {
      meta: DOC.meta,
      selections: [
        sel({ para_ids: [3], translation: ["번역3"] }),
        sel({ para_ids: [4], translation: ["번역4"], assessment: { ...A, stance: "limits" } as unknown as Record<string, unknown> }),
      ],
    }, ["1"], ctx);
    expect(cards.map((c) => c.paraIds)).toEqual([[3]]);
    expect(cards[0].assessment.stance).toBe("supports");
    expect(rejected).toEqual(["선택 2: 불리한 근거 제외"]);
  });

  it("핵심 문장은 선택한 문단의 실제 원문·번역에서 표시 범위만 찾는다", () => {
    const text = "The report covers the province.[17] Detainees were held without charge.";
    const doc = { ...DOC, paragraphs: DOC.paragraphs.map(p => p.paraId === 4 ? { ...p, text } : p) };
    const translated = "보고서는 해당 주를 다루었다.[17] 피구금자는 기소 없이 구금되었다.";
    const selection = sel({ para_ids: [4, 3], translation: [translated, "번역3"] });
    const build = (highlight: typeof selection.highlight) =>
      buildCards(doc, [3, 4, 5], { meta: doc.meta, selections: [{ ...selection, highlight }] }, ["1"], ctx).cards[0];
    const card = build({ para_id: 4, original_quote: "Detainees were held without charge.", translation_quote: "피구금자는 기소 없이 구금되었다." });
    const mark = card.highlight!;
    expect(mark.paraId).toBe(4);
    expect(card.original[1].text).toBe(text);
    expect(card.translation[1]).toBe(translated);
    expect(text.slice(mark.original.start, mark.original.end)).toBe("Detainees were held without charge.");
    expect(translated.slice(mark.translation.start, mark.translation.end)).toBe("피구금자는 기소 없이 구금되었다.");
    expect(build({ para_id: 5, original_quote: "The report covers the province.", translation_quote: "보고서는 해당 주를 다루었다." }).highlight).toBeUndefined();
    expect(build({ para_id: 4, original_quote: "Detainees were held without charge.", translation_quote: "번역에 없는 문장이다." }).highlight).toBeUndefined();
    expect(build({ para_id: 4, original_quote: "Not in the original.", translation_quote: "피구금자는 기소 없이 구금되었다." }).highlight).toBeUndefined();
  });

  it("하이라이트는 문장 순서가 아니라 옮겨 준 글로 찾는다 — 문장 나누기가 어긋나는 문단", () => {
    // MVP QA(이다): 원문은 14.1.6 문장인데 번역은 앞의 인용문이 칠해졌다(원문 5문장·번역 4문장으로 나뉨).
    // 로컬 재현에서는 문단 번호("31.")·약어("Feb.")에서 원문이 잘못 끊겨 원문 쪽도 한 칸 밀렸다.
    const text = "31. resolved.'[234] The MoJ report stated that proceedings had been initiated against 19 police officers (UK Feb. 2020, para. 2.4)[235]. 14.1.4 The ACHPR report noted that: 'The Commission notes with satisfaction that the EHRC is mandated to visit all places of detention.'[236] 14.1.5 The MoJ monitored approximately 112,000 detainees[237]. 14.1.6 The OMCT 2025 report noted that victims of torture had limited access to effective remedies.";
    const doc = { ...DOC, paragraphs: DOC.paragraphs.map(p => p.paraId === 4 ? { ...p, text } : p) };
    const translated = "31. 해결되었다.'[234] 법무부 보고서는 경찰관 19명에 대해 절차가 개시되었다고 밝혔다(영국 2020년 2월, 문단 2.4)[235]. 14.1.4 ACHPR 보고서는 다음과 같이 밝혔다. “위원회는 에티오피아인권위원회가 모든 구금 장소를 방문할 권한을 부여받은 점을 만족스럽게 여긴다.”[236] 14.1.5 법무부는 약 112,000명의 구금자를 모니터링했다[237]. 14.1.6 세계고문방지기구(OMCT)의 2025년 보고서는 고문 피해자가 효과적인 구제 수단을 제한적으로 이용할 수 있었다고 밝혔다.";
    const selection = sel({ para_ids: [4, 3], translation: [translated, "번역3"] });
    const build = (highlight: typeof selection.highlight) =>
      buildCards(doc, [3, 4, 5], { meta: doc.meta, selections: [{ ...selection, highlight }] }, ["1"], ctx).cards[0];
    const omct = "14.1.6 세계고문방지기구(OMCT)의 2025년 보고서는 고문 피해자가 효과적인 구제 수단을 제한적으로 이용할 수 있었다고 밝혔다.";
    const mark = build({ para_id: 4, original_quote: "14.1.6 The OMCT 2025 report noted that victims of torture had limited access to effective remedies.", translation_quote: omct }).highlight!;
    expect(text.slice(mark.original.start, mark.original.end)).toBe("14.1.6 The OMCT 2025 report noted that victims of torture had limited access to effective remedies.");
    expect(translated.slice(mark.translation.start, mark.translation.end)).toBe(omct);
    // 약어 마침표가 든 문장도 통째로 찾는다
    const abbr = build({ para_id: 4, original_quote: "The MoJ report stated that proceedings had been initiated against 19 police officers (UK Feb. 2020, para. 2.4)[235].", translation_quote: "법무부 보고서는 경찰관 19명에 대해 절차가 개시되었다고 밝혔다(영국 2020년 2월, 문단 2.4)[235]." }).highlight!;
    expect(text.slice(abbr.original.start, abbr.original.end)).toMatch(/^The MoJ report .*para\. 2\.4\)\[235\]\.$/);
    // AI가 각주를 빼거나 공백을 다르게 옮겨도 같은 자리를 찾는다
    const loose = build({ para_id: 4, original_quote: "14.1.5 The MoJ monitored approximately 112,000 detainees.", translation_quote: "14.1.5  법무부는 약 112,000명의 구금자를 모니터링했다." }).highlight!;
    expect(text.slice(loose.original.start, loose.original.end)).toBe("14.1.5 The MoJ monitored approximately 112,000 detainees[237].");
    expect(translated.slice(loose.translation.start, loose.translation.end)).toBe("14.1.5 법무부는 약 112,000명의 구금자를 모니터링했다[237].");
    // 두 군데 이상 나오는 짧은 글은 어느 쪽인지 몰라 칠하지 않는다
    expect(build({ para_id: 4, original_quote: "The MoJ", translation_quote: omct }).highlight).toBeUndefined();
    expect(build({ para_id: 4, original_quote: "14.1.6 The OMCT 2025 report noted that victims of torture had limited access to effective remedies.", translation_quote: "보고서는" }).highlight).toBeUndefined();
  });

  it("원문과 같은 각주는 보존하고, 검증되지 않은 번역만 제외한다", () => {
    const doc = { ...DOC, paragraphs: DOC.paragraphs.map(p =>
      p.paraId === 3 ? { ...p, text: p.text + " [193]" } : p) };
    const build = (translation: string[]) =>
      buildCards(doc, [3, 4], { meta: doc.meta, selections: [sel({ translation })] }, ["1"], ctx);
    expect(build(["체포하였다.[193]", "구금되었다."]).cards[0].translation[0]).toContain("[193]");
    for (const translation of [["[이름1]을 체포하였다.", "구금되었다."], ["체포하였다.", "구금되었다.[193]"], ["체포하였다.[194]", "구금되었다."]]) {
      const { cards, rejected } = build(translation);
      expect(rejected).toEqual([]);
      expect(cards[0]).toMatchObject({ original: [
        { paraId: 3, text: doc.paragraphs[2].text }, { paraId: 4, text: doc.paragraphs[3].text },
      ], translation: [], annotationReview: { translation: true, notes: false } });
    }
  });

  it("원문에 있는 대괄호 표시는 숫자만이 아니어도 번역에 남길 수 있다", () => {
    const doc = { ...DOC, paragraphs: DOC.paragraphs.map(p =>
      p.paraId === 3 ? { ...p, text: p.text + " [footnote 135] [13 Jan. 2021]" } : p) };
    const build = (first: string) =>
      buildCards(doc, [3, 4], { meta: doc.meta, selections: [sel({ translation: [first, "구금되었다."] })] }, ["1"], ctx).cards[0];
    // 원문 표시를 그대로 옮기거나, 각주 번호를 우리말로 옮긴 경우
    for (const kept of ["체포하였다. [footnote 135]", "체포하였다. [13 Jan. 2021]", "체포하였다. [각주 135]"]) {
      expect(build(kept)).toMatchObject({ translation: [kept, "구금되었다."] });
      expect(build(kept).annotationReview).toBeUndefined();
    }
    // 원문에 없는 번호·날짜·자리표시자는 여전히 막는다
    for (const invented of ["체포하였다. [footnote 136]", "체포하였다. [각주 13]", "체포하였다. [14 Jan. 2021]", "[이름135]을 체포하였다."]) {
      expect(build(invented)).toMatchObject({ translation: [], annotationReview: { translation: true } });
    }
  });

  it("경찰 신고 뒤 보호를 묻는 쟁점에서 절차 근거는 부분으로 분류한다", () => {
    expect(asksProtectionAfterReporting("브라질에서 성소수자가 경찰에 신고한 뒤 보호를 받는지")).toBe(true);
    expect(asksProtectionAfterReporting("Are victims protected after reporting threats to police?")).toBe(true);
    expect(asksProtectionAfterReporting("브라질 성소수자 대상 폭력과 국가 보호")).toBe(false);
    expect(asksProtectionAfterReporting("A country report on state protection")).toBe(false);
    const outcomeContext = { ...ctx, protectionOutcomeIssues: new Set(["1"]) };
    const fit = (protection_outcome?: string) => buildCards(DOC, [3, 4], {
      meta: DOC.meta,
      selections: [sel({ protection_outcome })],
    }, ["1"], outcomeContext).cards[0].assessment.issue_fit;
    expect(fit("procedure_only")).toBe("partial");
    expect(fit("unconfirmed")).toBe("partial");
    expect(fit("not_applicable")).toBe("partial");
    expect(fit()).toBe("partial");
    expect(fit("actual_outcome")).toBe("direct");
  });

  it("입증취지는 서면 문체일 때만 카드에 싣는다", () => {
    const build = (purpose?: string) => buildCards(DOC, [1, 2, 3, 4, 5], { meta: DOC.meta, selections: [sel({ purpose })] }, ["1"], ctx).cards[0];
    expect(build("당국이 시위 참가자를 구금한 사실.").purpose).toBe("당국이 시위 참가자를 구금한 사실");
    expect(build("당국이 구금했다고 보고해요.").purpose).toBeUndefined();
    expect(build("당국이 구금하였다고 보고합니다").purpose).toBeUndefined();
    expect(build().purpose).toBeUndefined();
  });

  it("열람하지 않은 문단은 인용할 수 없다", () => {
    const { cards, rejected } = buildCards(DOC, [1, 2, 3], { meta: DOC.meta, selections: [sel()] }, ["1"], ctx);
    expect(cards).toHaveLength(0);
    expect(rejected[0]).toMatch(/열람하지 않은 문단 #4/);
  });

  it("번역 수가 다르거나 관련성·한계가 비어도 확인한 발췌는 보존한다", () => {
    const r1 = buildCards(DOC, [3, 4], { meta: DOC.meta, selections: [sel({ translation: ["하나만"] })] }, ["1"], ctx);
    expect(r1.cards[0]).toMatchObject({ paraIds: [3, 4], translation: [], annotationReview: { translation: true, notes: false } });
    const r2 = buildCards(DOC, [3, 4], { meta: DOC.meta, selections: [sel({ limits: " " })] }, ["1"], ctx);
    expect(r2.cards[0]).toMatchObject({ paraIds: [3, 4], limits: "", annotationReview: { translation: false, notes: true } });
  });

  it("범주 값 오류·모르는 쟁점·소제목만·무관(none)은 거른다", () => {
    const bad = buildCards(DOC, [1, 2, 3, 4], {
      meta: DOC.meta,
      selections: [
        sel({ assessment: { ...A, time: "recent" } as unknown as Record<string, unknown> }),
        sel({ issue_id: "9" }),
        sel({ para_ids: [1, 2], translation: ["a", "b"] }),
        sel({ assessment: { ...A, issue_fit: "none" } as unknown as Record<string, unknown> }),
      ],
    }, ["1"], ctx);
    expect(bad.cards).toHaveLength(0);
    expect(bad.rejected).toHaveLength(4);
  });

  it("같은 쟁점 안에서 문단이 겹치는 카드는 하나만 남긴다 (3.I4)", () => {
    const r = buildCards(DOC, [3, 4, 5], { meta: DOC.meta, selections: [sel(), sel({ para_ids: [4, 5], translation: ["a", "b"] })] }, ["1"], ctx);
    expect(r.cards).toHaveLength(1);
    expect(r.rejected[0]).toMatch(/중복/);
  });

  it("% 는 범주로 계산되고 원문·PDF 링크가 붙는다", () => {
    const { cards } = buildCards(DOC, [3, 4], { meta: DOC.meta, selections: [sel()] }, ["1"], ctx);
    // 출처는 도메인(state.gov)으로 gov_io 10점으로 고정, 지역은 문단에 "Northern Province"가 있어 match 유지
    expect(cards[0].assessment.source_tier).toBe("gov_io");
    expect(cards[0].assessment.region).toBe("match");
    expect(cards[0].pct).toBe(34 + 15 + 8 + 8 + 4 + 12 + 10 + 3 + 5);
    expect(cards[0].links.source).toContain("#:~:text=");
    expect(cards[0].links.pdfPage).toBeNull();
  });
});

describe("범주 하향 (과대평가 방지)", () => {
  const base = { url: DOC.finalUrl, title: DOC.meta.title!, texts: ["Arrests in the Northern Province."], period: "2015", regionEn: "Northern Province", now: NOW };
  it("다루는 연도가 사건 시기·현재와 멀면 시기를 mismatch로", () => {
    // 2019년판, 사건 2015, 현재 2025~2026 → 거리 4
    expect(constrainAssessment(A, base).time).toBe("mismatch");
  });
  it("1~2년 차이면 match → adjacent", () => {
    expect(constrainAssessment(A, { ...base, period: "2018" }).time).toBe("adjacent");
    expect(constrainAssessment(A, { ...base, period: "2017~2020" }).time).toBe("match");
  });
  it("문단에 지명이 없으면 지역 match 불인정", () => {
    expect(constrainAssessment(A, { ...base, texts: ["Arrests nationwide."] }).region).toBe("unknown");
    expect(constrainAssessment(A, { ...base, regionEn: null }).region).toBe("unknown");
  });
  it("사건 지역이 미상이면 문단 지역을 '다름'으로 두지 않는다", () => {
    expect(constrainAssessment({ ...A, region: "other" }, { ...base, regionEn: null }).region).toBe("unknown");
    expect(constrainAssessment({ ...A, region: "other" }, base).region).toBe("other");
  });
  it("도메인으로 확인 안 된 정부 등급은 낮춘다", () => {
    const r = constrainAssessment({ ...A, source_tier: "gov_io" }, { ...base, url: "https://blog.example.org/x", title: "x", texts: ["opinion"] });
    expect(r.source_tier).toBe("research");
  });
});

describe("메타데이터 검증 (모르는 것은 미상)", () => {
  it("문서에 보이지 않는 발행 연도는 버린다", () => {
    const m = verifyMeta({ publisher: "Some NGO", title: null, published: "2017-03-01", coverage: "2016" }, { shownText: "Report on events of 2016", url: "https://ngo.example.org/report", searchTitle: "Report" });
    expect(m.published).toBeNull();
    expect(m.coverage).toBe("2016");
    expect(m.publisher).toBeNull(); // 'some'·'ngo'가 본문·도메인에 없음 (4자 이상 단어 기준)
  });
  it("문서에서 다루는 시기를 확인 못 하면 연례 보고서 판 규칙으로 채우고 출처를 밝힌다", () => {
    const m = verifyMeta({ publisher: null, title: null, published: null, coverage: null }, { shownText: "", url: "https://freedomhouse.org/country/x/freedom-world/2020", searchTitle: "X: Freedom in the World 2020" });
    expect(m.coverage).toBe("2019 (연례 보고서 판 규칙)");
    const n = verifyMeta({ publisher: null, title: null, published: null, coverage: null }, { shownText: "", url: "https://ngo.example.org/r", searchTitle: "r" });
    expect(n.coverage).toBeNull();
  });
  it("시리즈 도메인이면 발행기관을 고정한다", () => {
    const m = verifyMeta({ publisher: "Wrong", title: null, published: null, coverage: null }, { shownText: "", url: DOC.url, searchTitle: "t" });
    expect(m.publisher).toBe("U.S. Department of State");
  });
});

describe("열람 묶음", () => {
  it("긴 문서의 쟁점별 선별에 10위 문단과 상위 문단의 앞뒤 문맥을 넘긴다", () => {
    const doc = { ...DOC, paragraphs: Array.from({ length: 140 }, (_, i) => para(i + 1, `Source paragraph ${i + 1}`)) };
    const issues = [
      { issueId: "1", englishIssue: "Duration of compulsory service" },
      { issueId: "2", englishIssue: "Treatment on return" },
    ];
    const ranked = new Map(issues.map(({ issueId }, index) => [
      issueId, Array.from({ length: 13 }, (_, rank) => ({ paraId: 10 + index * 65 + rank * 4, score: 20 - rank })),
    ]));
    const [service, returnees] = selectionBatches(doc, ranked, issues);
    expect(service.issues).toEqual([issues[0]]);
    expect(service.shown).toContain(46); // 10위
    expect(service.shown).toContain(54); // 12위
    expect(service.shown).toEqual(expect.arrayContaining([1, 6, 9, 10, 11]));
    expect(service.shown).not.toContain(45); // 10위 문단의 앞 문맥은 생략
    expect(service.shown).not.toContain(58); // 13위
    expect(service.shown).toHaveLength(34);
    expect(returnees.issues).toEqual([issues[1]]);
    expect(returnees.shown).toContain(111);
  });

  it("문서 머리 + 쟁점 상위 문단과 앞뒤 문단", () => {
    const big: CollectedDoc = { ...DOC, paragraphs: Array.from({ length: 50 }, (_, i) => para(i + 1, `p${i + 1} `.repeat(20))) };
    const ids = shownSet(big, new Map([["1", [{ paraId: 30, score: 0.9 }]]]), 1);
    expect(ids).toEqual([1, 2, 3, 4, 5, 6, 29, 30, 31]);
  });
});

it("길어진 열람 묶음의 선별 요청은 추론량을 낮춘다", async () => {
  const paragraphs = Array.from({ length: 34 }, (_, i) => para(i + 1, `Source paragraph ${i + 1}`));
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ meta: {}, selections: [] }) }] }],
  }));
  vi.stubGlobal("fetch", fetchMock);
  try {
    const cfg = { apiKey: "test", model: "test-model", embeddingModel: "test-embedding" };
    const issues = [{ issueId: "1", englishIssue: "Duration of compulsory service" }];
    const hints = { countryEn: "Sampleland", regionEn: null, period: "2019" };
    await judgeDocument(cfg, { ...DOC, paragraphs }, paragraphs.map(p => p.paraId), issues, hints);
    await judgeDocument(cfg, DOC, [1, 2, 3, 4], issues, hints);
    await judgeDocument(cfg, { ...DOC, paragraphs }, paragraphs.map(p => p.paraId), issues, { ...hints, keepFullSelection: true });
    await judgeDocument(cfg, { ...DOC, paragraphs }, paragraphs.map(p => p.paraId), issues, { ...hints, keepFullSelection: true, deferAnnotations: true });
    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies.map(body => body.reasoning.effort)).toEqual(["low", "medium", "medium", "medium"]);
    const selection = (body: typeof bodies[number]) => body.text.format.schema.properties.selections.items;
    expect(selection(bodies[2]).required).toContain("translation");
    expect(selection(bodies[3]).required).not.toContain("translation");
    expect(selection(bodies[3]).properties).not.toHaveProperty("highlight");
    expect(bodies[3].instructions).not.toContain("1:1 국문 번역");
    expect(bodies[3].input).toContain("34개");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("긴 선별 요청의 재시도는 같은 원문에서 핵심 카드와 제한 근거를 먼저 요청한다", async () => {
  const paragraphs = Array.from({ length: 34 }, (_, i) => para(i + 1, `Source paragraph ${i + 1}`));
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 400 }))
    .mockResolvedValueOnce(Response.json({
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ meta: {}, selections: [] }) }] }],
    }));
  vi.stubGlobal("fetch", fetchMock);
  try {
    await judgeDocument(
      { apiKey: "test", model: "test-model", embeddingModel: "test-embedding" },
      { ...DOC, paragraphs }, paragraphs.map(p => p.paraId),
      [{ issueId: "1", englishIssue: "Duration of compulsory service" }],
      { countryEn: "Sampleland", regionEn: null, period: "2019" },
    );
    const [first, second] = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(second.input).toBe(first.input);
    expect(second.text).toEqual(first.text);
    expect(second.instructions).toContain(first.instructions);
    expect(second.instructions).toContain("가장 직접적인 본문 카드 하나");
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("게재본 중복 제거", () => {
  it("같은 원문이면 원 발행처 카드를 남긴다", () => {
    const { cards } = buildCards(DOC, [3, 4], { meta: DOC.meta, selections: [sel()] }, ["1"], ctx);
    const copy = { ...cards[0], id: "copy", finalUrl: "https://www.ecoi.net/en/document/1.html", pct: 99 };
    expect(dedupeAcrossDocs([copy, cards[0]]).map((c) => c.id)).toEqual([cards[0].id]);
  });

  it("같은 쟁점에서 더 긴 카드에 통째로 들어 있는 카드는 뺀다", () => {
    const { cards } = buildCards(DOC, [3, 4], { meta: DOC.meta, selections: [sel()] }, ["1"], ctx);
    const long = "Authorities detained members of the opposition after the protest and held them for several weeks without charge, according to monitors.";
    const wide = { ...cards[0], id: "wide", docId: "pdf", original: [{ ...cards[0].original[0], text: `Earlier context. ${long}` }, { ...cards[0].original[1], text: "Later context." }] };
    const part = { ...cards[0], id: "part", docId: "web", original: [{ ...cards[0].original[0], text: long.replace("protest and", "protest  and") }] };
    expect(dedupeAcrossDocs([part, wide]).map((c) => c.id)).toEqual(["wide"]);
    // 다른 쟁점이면 각각 남긴다
    expect(dedupeAcrossDocs([{ ...part, issueId: "2" }, wide]).map((c) => c.id).sort()).toEqual(["part", "wide"]);
    // 짧은 문단은 우연히 겹칠 수 있어 지우지 않는다
    const short = { ...part, id: "short", original: [{ ...part.original[0], text: "Earlier context." }] };
    expect(dedupeAcrossDocs([short, wide]).map((c) => c.id).sort()).toEqual(["short", "wide"]);
  });
});


it("복제본만 합치고, 같은 문장으로 시작하더라도 뒤에 다른 맥락이 있으면 남긴다", () => {
  const { cards: [card] } = buildCards(DOC, [3, 4], { meta: DOC.meta, selections: [sel()] }, ["1"], ctx);
  const lead = "The source discusses the issue in detail. ".repeat(20);
  const orig = (tail: string) => [{ ...card.original[0], text: lead + tail }];
  const a = { ...card, id: "a", original: orig("First finding.") };
  const b = { ...card, id: "b", original: orig("Different qualifying finding.") };
  const mirror = { ...a, id: "copy", finalUrl: "https://ecoi.net/sample.pdf" };
  expect(dedupeAcrossDocs([a, a, b, mirror]).map(c => c.id)).toEqual(["a", "b"]);
});

it("각 쟁점의 직접 근거와 관련 제한 근거를 백그라운드보다 먼저 제시한다", () => {
  const { cards: [card] } = buildCards(DOC, [3, 4], { meta: DOC.meta, selections: [sel()] }, ["1"], ctx);
  const first = { ...card, id: "first", pct: 90 };
  const second = { ...card, id: "second", pct: 80 };
  const otherIssue = { ...card, id: "other", issueId: "2", pct: 70 };
  const qualifying = { ...card, id: "qualification", pct: 60, assessment: { ...A, issue_fit: "partial", stance: "limits" } } as const;
  const background = { ...card, id: "background", pct: 99, assessment: { ...A, issue_fit: "background", stance: "limits" } } as const;
  expect(orderForReview([background, second, otherIssue, qualifying, first]).map(c => c.id))
    .toEqual(["first", "other", "qualification", "second", "background"]);
});

it("긴 보고서에는 첫 검토에서 보지 않은 다음 순위 문단만 추가한다", () => {
  const doc = { ...DOC, pages: 86, paragraphs: Array.from({ length: 70 }, (_, i) => para(i + 1, `본문 문단 ${i + 1}`)) };
  const issue = { issueId: "1", englishIssue: "arbitrary detention" };
  const ranked = Array.from({ length: 60 }, (_, i) => ({ paraId: i + 8, score: 0.99 - i * 0.01 }));
  const [first] = selectionBatches(doc, new Map([[issue.issueId, ranked]]), [issue]);
  expect(first.shown).toContain(23);
  const seen = new Set(first.shown);
  const next = expandedSelectionBatch(doc, ranked, issue, seen)!;
  expect(next.issues).toEqual([issue]);
  expect(next.shown).toContain(25);
  expect(next.shown.every(id => !seen.has(id))).toBe(true);
  expect(expandedSelectionBatch({ ...doc, pages: 8 }, ranked, issue, seen)).toBeUndefined();
});
