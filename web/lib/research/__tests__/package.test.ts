import { describe, expect, it } from "vitest";
import { buildEvidenceZip } from "@/components/research/evidencePackage";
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
