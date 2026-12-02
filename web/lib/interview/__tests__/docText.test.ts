import { describe, expect, it } from "vitest";
import { detectMasks, applyMasks, hasUnmaskedPii } from "@/lib/deid";
import {
  MAX_BODY_BYTES,
  MAX_DOC_BODY,
  buildInterviewRequest,
  byteLength,
  cutDocText,
  parseInterviewRequest,
} from "@/lib/interview/api";

// 가짜 데이터만 쓴다
const known = { country: null, region: null, period: null, profile: null };
const raw = "성명: 홍길동\n신청인은 2019년 3월 14일 오로미아주 아무개마을에서 경찰에 체포되었다. 야당 청년 조직에서 집회를 조직했다.";

describe("인터뷰 AI가 가린 자료 본문을 읽는다 (docText)", () => {
  const masks = detectMasks(raw);
  const shown = applyMasks(raw, masks);

  it("요청에 가린 본문이 들어가고, 날짜는 연도만·마을은 [장소]로 나간다", () => {
    const req = buildInterviewRequest([], [], masks, known, [], [], shown);
    expect(req.docText).toContain("야당 청년 조직");
    expect(req.docText).toContain("오로미아주");
    expect(req.docText).not.toContain("홍길동");
    expect(req.docText).not.toContain("3월 14일");
    expect(req.docText).not.toContain("아무개마을");
    expect(req.docTruncated).toBe(false);
    expect(hasUnmaskedPii(req.docText)).toBe(false);
  });

  it("자료 없이 시작하면 빈 문자열", () => {
    const req = buildInterviewRequest([], [], [], known);
    expect(req).toMatchObject({ docText: "", docTruncated: false });
  });

  it("긴 자료는 MAX_DOC_BODY자 안에서 낱말 경계로 자르고 본문 한도를 지킨다", () => {
    const long = "가나다라 ".repeat(5000);
    const req = buildInterviewRequest(
      Array.from({ length: 12 }, () => ({ q: "질문".repeat(400), a: "답".repeat(1000), kind: "open" as const })),
      [],
      [],
      known,
      [],
      [],
      long,
    );
    expect(req.docText.length).toBeLessThanOrEqual(MAX_DOC_BODY);
    expect(req.docText.endsWith("가나다라")).toBe(true);
    expect(req.docTruncated).toBe(true);
    expect(byteLength(JSON.stringify(req))).toBeLessThanOrEqual(MAX_BODY_BYTES);
  });

  it("자리표시자 중간에서 자르지 않는다", () => {
    const t = `${"가".repeat(9)} [이름1]`;
    expect(cutDocText(t, 13).text).toBe("가".repeat(9));
  });

  it("서버 검증: docText는 선택 필드, 너무 길거나 모양이 틀리면 거절", () => {
    const base = { history: [], issues: [] };
    expect(parseInterviewRequest(base)).toMatchObject({ docText: "", docTruncated: false });
    expect(parseInterviewRequest({ ...base, docText: "본문", docTruncated: true })).toMatchObject({ docText: "본문", docTruncated: true });
    expect(parseInterviewRequest({ ...base, docText: "가".repeat(MAX_DOC_BODY + 1) })).toBeNull();
    expect(parseInterviewRequest({ ...base, docText: 3 })).toBeNull();
    expect(parseInterviewRequest({ ...base, docTruncated: "yes" })).toBeNull();
  });
});
