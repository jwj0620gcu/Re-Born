import { describe, expect, it } from "vitest";
import { buildEvidenceZip, buildSubmissionDraft } from "@/components/research/evidencePackage";
import { checkSubmissionMetadata, withSubmissionCorrection } from "../submissionMetadata";
import type { EvidenceCard } from "../types";

const card: EvidenceCard = {
  id: "d:1:3",
  issueId: "1",
  docId: "d",
  url: "https://a.org/r.pdf",
  finalUrl: "https://a.org/r.pdf",
  kind: "pdf",
  sha256: "f".repeat(64),
  accessedAt: "2026-11-18T00:00:00.000Z",
  meta: { publisher: "Agency", title: "Report", published: null, coverage: "2019" },
  paraIds: [3],
  original: [{ paraId: 3, page: 7, pageEnd: 7, text: "Original paragraph.", fragment: false }],
  translation: ["원문 문단."],
  relevance: "관련",
  limits: "한계",
  assessment: { issue_fit: "direct", time: "match", region: "national", group: "match", activity_level: "match", risk_type: "match", source_tier: "gov_io", specificity: "concrete", stance: "supports" },
  pct: 95,
  parts: [{ key: "issue_fit", label: "쟁점 적합", value: "직접", points: 34, max: 34 }],
  readLevel: "원문 일부 20%",
  links: { source: "https://a.org/r.pdf#page=7", pdfPage: "https://a.org/r.pdf#page=7" },
};

describe("채택 ZIP", () => {
  it("원문·번역·출처·해시·판정·미상 표기를 담는다", async () => {
    const { blob, filename } = buildEvidenceZip([{ card, issueLabel: "1. 쟁점", judgment: "equivalent" }], ["쟁점"], new Date("2026-11-18T09:00:00"));
    expect(filename).toBe("COI_근거문단_20261118.zip");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const text = new TextDecoder().decode(bytes);
    for (const s of ["Original paragraph.", "원문 문단.", "#page=7", "f".repeat(64), "변호사 판정: 동등", "발행일: 미상", "01_Agency_p7.txt"]) expect(text).toContain(s);
  });
});

describe("준비서면 메타데이터 게이트", () => {
  const dated = { ...card, meta: { ...card.meta, published: "2019", coverage: null } };

  it("채택 근거가 없을 때와 필수 정보가 있을 때를 구분한다", () => {
    expect(checkSubmissionMetadata([])).toEqual({ status: "empty" });
    expect(checkSubmissionMetadata([dated])).toEqual({ status: "ready" });
  });

  it("발행일이 없는 카드만 보류 사유에 넣고 다루는 시기로 대체하지 않는다", () => {
    expect(checkSubmissionMetadata([{ ...dated, id: "ready" }, card])).toEqual({
      status: "blocked", issues: [{ card, fields: ["published"], sourceUrl: card.finalUrl }],
    });
  });

  it("빈 메타데이터, 미상 표기, 위험한 URL을 필수 정보로 인정하지 않는다", () => {
    const incomplete = { ...card, meta: { ...card.meta, title: " ", publisher: "발행기관 미확인", published: "n.d." },
      finalUrl: "https://user:password@example.org/report" };
    expect(checkSubmissionMetadata([incomplete])).toEqual({
      status: "blocked", issues: [{ card: incomplete, fields: ["title", "publisher", "published", "finalUrl"], sourceUrl: null }],
    });
    expect(checkSubmissionMetadata([{ ...dated, finalUrl: "javascript:void(0)" }]).status).toBe("blocked");
  });

  it("원문을 대조한 값으로 빠진 항목만 채운다", () => {
    const updated = withSubmissionCorrection(card, { published: " 2019 ", publisher: "다른 기관" });
    expect(updated.meta).toEqual({ ...card.meta, published: "2019" });
    expect(updated.original).toBe(card.original);
    expect(card.meta.published).toBeNull();
    expect(withSubmissionCorrection(card, { published: "미상" }).meta.published).toBeNull();
    expect(withSubmissionCorrection(card, { published: "확인 예정" }).meta.published).toBeNull();
  });

  it("다운로드 생성 단계에서 누락을 재검사하고 보완한 값과 원문을 초벌에 넣는다", async () => {
    const item = { card, issueLabel: "1. 쟁점", judgment: "equivalent" as const };
    expect(buildSubmissionDraft([], {})).toEqual({ status: "empty" });
    expect(buildSubmissionDraft([item], {}).status).toBe("blocked");
    const result = buildSubmissionDraft([item], { [card.sha256]: { published: "2019" } }, new Date("2026-11-18T09:00:00"));
    expect(result.status).toBe("download");
    if (result.status !== "download") return;
    expect(result.filename).toBe("COI_준비서면_초벌_20261118.txt");
    const text = await result.blob.text();
    for (const value of ["1. 쟁점", "발행일: 2019", "원문 대조 보완 항목: 발행일",
      "Original paragraph.", "원문 문단.", "불일치·추가 확인: 한계", "[사건 사실 및 이 쟁점에 관한 주장 작성]"]) {
      expect(text).toContain(value);
    }
  });
});
