import { describe, expect, it } from "vitest";
import { MAX_TITLE, caseTitle } from "../store";
import { reduce, type ResearchState } from "@/components/research/useResearch";

describe("사건 제목", () => {
  it("국가와 첫 쟁점으로 만든다", () => {
    expect(caseTitle(["경찰의 보호 실태", "귀국 시 위험"], { country: "가나", region: null, period: "2021" })).toBe("가나 · 경찰의 보호 실태");
  });

  it("국가나 쟁점이 없어도 빈 제목이 되지 않는다", () => {
    expect(caseTitle([], { country: null, region: null, period: null })).toBe("제목 없는 사건");
    expect(caseTitle(["  쟁점만  "], { country: null, region: null, period: null })).toBe("쟁점만");
  });

  it("길면 잘라서 DB 제한 안에 둔다", () => {
    const title = caseTitle(["가".repeat(300)], { country: "가나", region: null, period: null });
    expect(title.length).toBe(MAX_TITLE);
    expect(title.endsWith("…")).toBe(true);
  });
});

describe("저장한 조사 결과로 다시 시작", () => {
  it("새로 조사를 시작하면 저장해 둔 결과를 비운다", () => {
    const saved = { status: "done", docs: [{}], cards: [{}] } as unknown as ResearchState;
    const next = reduce(saved, { type: "start" });
    expect(next.status).toBe("running");
    expect(next.cards).toEqual([]);
    expect(next.docs).toEqual([]);
  });
});
