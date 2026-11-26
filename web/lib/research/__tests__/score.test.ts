import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ASSESS, cardsForReview, invalidAssessmentKeys, issueSupport, readingPoints, validity } from "../score";
import type { Assessment } from "../types";

const BEST: Assessment = {
  issue_fit: "direct",
  time: "match",
  region: "match",
  group: "match",
  activity_level: "match",
  risk_type: "match",
  source_tier: "gov_io",
  specificity: "concrete",
  stance: "supports",
};

describe("타당성 % (3.I3)", () => {
  it("가중치가 tools/coi.py ASSESS(v3)와 같다", () => {
    const py = readFileSync(path.resolve(__dirname, "../../../../tools/coi.py"), "utf-8");
    const block = py.slice(py.indexOf("ASSESS = {"), py.indexOf("ASSESS_LABEL"));
    for (const [key, table] of Object.entries(ASSESS)) {
      const m = block.match(new RegExp(`"${key}":\\s*\\{([^}]*)\\}`));
      expect(m, key).not.toBeNull();
      const pyTable = Object.fromEntries(
        [...m![1].matchAll(/"(\w+)":\s*(\d+)/g)].map((x) => [x[1], Number(x[2])]),
      );
      expect(pyTable, key).toEqual(table);
    }
  });

  it("모든 항목 최고값 + 충분한 열람이면 100%", () => {
    expect(validity(BEST, 40, 100).pct).toBe(100);
  });

  it("열람 범위: 20% 이상 또는 30문단 이상이면 5점, 아니면 3점", () => {
    expect(readingPoints(30, 1000)).toBe(5);
    expect(readingPoints(20, 100)).toBe(5);
    expect(readingPoints(19, 100)).toBe(3);
    expect(readingPoints(0, 0)).toBe(0);
  });

  it("범주를 낮추면 정확히 그 차이만큼 내려간다", () => {
    const a: Assessment = { ...BEST, issue_fit: "partial", time: "unknown", region: "national" };
    // 100 - (34-14) - (15-4) - (8-8) = 69
    expect(validity(a, 40, 100).pct).toBe(69);
    const parts = validity(a, 40, 100).parts;
    expect(parts.find((p) => p.key === "issue_fit")?.points).toBe(14);
    expect(parts.reduce((s, p) => s + p.points, 0)).toBe(69);
  });

  it("표에 없는 범주를 잡아낸다", () => {
    expect(invalidAssessmentKeys({ ...BEST })).toEqual([]);
    expect(invalidAssessmentKeys({ ...BEST, time: "recent", stance: "maybe" })).toEqual(["time", "stance"]);
    expect(invalidAssessmentKeys({ ...BEST, issue_fit: undefined })).toEqual(["issue_fit"]);
  });
});

describe("쟁점별 뒷받침 %", () => {
  it("발행처별 최고값 상위 3개를 0.6/0.25/0.15로 합한다", () => {
    const s = issueSupport("1", [
      { issueId: "1", pct: 90, stance: "supports", publisherKey: "A" },
      { issueId: "1", pct: 95, stance: "supports", publisherKey: "a" }, // 같은 발행처(대소문자 무시) → 최고값만
      { issueId: "1", pct: 80, stance: "supports", publisherKey: "B" },
      { issueId: "1", pct: 60, stance: "supports", publisherKey: "C" },
      { issueId: "1", pct: 99, stance: "limits", publisherKey: "D" },
      { issueId: "2", pct: 99, stance: "supports", publisherKey: "E" },
    ]);
    expect(s).toEqual({ supportPct: Math.round(0.6 * 95 + 0.25 * 80 + 0.15 * 60), publishers: 3, counterCards: 1, cards: 5 });
  });

  it("같은 기관 카드만 여러 장이면 올라가지 않는다", () => {
    const one = issueSupport("1", [{ issueId: "1", pct: 90, stance: "supports", publisherKey: "A" }]);
    const many = issueSupport("1", [1, 2, 3].map(() => ({ issueId: "1", pct: 90, stance: "supports" as const, publisherKey: "A" })));
    expect(many.supportPct).toBe(one.supportPct);
    expect(one.supportPct).toBe(54);
  });
});

describe("검토 목록 줄이기", () => {
  const card = (issueId: string, pct: number, issue_fit: Assessment["issue_fit"] = "partial") =>
    ({ issueId, pct, assessment: { ...BEST, issue_fit } });
  const many = (issueId: string, count: number, pct: number) => Array.from({ length: count }, () => card(issueId, pct));

  it("근거가 25개 이상인 쟁점에서만 타당성 60% 미만 카드를 뺀다", () => {
    const cards = [...many("1", 10, 80), ...many("1", 14, 59), card("1", 60), ...many("2", 24, 20)];
    const shown = cardsForReview(cards);
    expect(shown.filter(c => c.issueId === "1")).toHaveLength(11);
    expect(shown.filter(c => c.issueId === "2")).toHaveLength(24);
  });

  it("배경 카드는 개수에 세지 않고 항상 뺀다", () => {
    const cards = [...many("1", 23, 20), card("1", 80), card("1", 90, "background")];
    expect(cardsForReview(cards)).toHaveLength(24);
  });

  it("채택한 근거는 타당성이 낮아도 남긴다", () => {
    const adopted = card("1", 10);
    const strong = card("1", 80);
    const shown = cardsForReview([...many("1", 25, 30), strong, adopted], c => c === adopted);
    expect(shown).toEqual([strong, adopted]);
  });

  it("60% 이상인 근거가 하나도 없는 쟁점은 줄이지 않는다", () => {
    expect(cardsForReview(many("1", 40, 30))).toHaveLength(40);
  });
});
