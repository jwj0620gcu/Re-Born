import { describe, expect, it } from "vitest";
import { applyMasks, detectMasks, hasUnmaskedPii } from "@/lib/deid";
import { buildAnalyzeRequest } from "@/lib/analyzeApi";
import { buildInterviewRequest } from "@/lib/interview/api";

// 가짜 데이터만 쓴다
const text = "성명: 홍길동  국적: 에티오피아\n홍길동 씨는 2019년 경찰에 체포되었다.";
const known = { country: null, region: null, period: null, profile: null };

describe("AI로 보내는 글은 해제한 항목도 다시 가린다 (maskForAi)", () => {
  const masks = detectMasks(text);
  const unmasked = masks.map((m) => (m.type === "이름" ? { ...m, enabled: false } : m));
  const shown = applyMasks(text, unmasked);

  it("화면(해제한 그대로)에는 이름이 보인다", () => {
    expect(shown).toContain("홍길동");
  });

  it("분석 요청에는 이름이 가려져 서버 검사에 막히지 않는다", () => {
    const req = buildAnalyzeRequest(shown, unmasked);
    expect(req.text).not.toContain("홍길동");
    expect(req.text).toContain("에티오피아");
    expect(hasUnmaskedPii(req.text)).toBe(false);
  });

  it("인터뷰 요청의 답변에서도 해제한 이름을 가린다", () => {
    const req = buildInterviewRequest([{ q: "누가 체포됐나요?", a: "홍길동 씨요", kind: "persecution" }], [], unmasked, known);
    expect(req.history[0].a).not.toContain("홍길동");
  });
});
