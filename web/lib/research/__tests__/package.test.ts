import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildEvidenceStatement, buildEvidenceStatementRows, buildEvidenceZip, buildExhibitZip, buildSubmissionDraft, numberExhibits } from "@/components/research/evidencePackage";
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
    expect(withSubmissionCorrection(card, { published: "9999" }).meta.published).toBeNull();
    expect(checkSubmissionMetadata([{ ...card, meta: { ...card.meta, published: "발행 미상 (9999)" } }]).status).toBe("blocked");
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

describe("갑호증 ZIP", () => {
  const original = new Uint8Array([37, 80, 68, 70, 255, 0, 10]);
  const digest = createHash("sha256").update(original).digest("hex");
  const first = { card: { ...card, sha256: digest }, issueLabel: "1. 쟁점", judgment: null };
  const second = { card: { ...first.card, id: "alias:2:3", issueId: "2", docId: "alias" }, issueLabel: "2. 별도 쟁점", judgment: null };
  const other = { card: { ...card, issueId: "3" }, issueLabel: "3. 다른 문서", judgment: null };

  it("같은 해시는 주소·쟁점이 달라도 공유하고 채택 취소 후 현재 묶음 기준으로 번호를 다시 매긴다", () => {
    const exhibits = numberExhibits([other, second, first]);
    expect(exhibits.map(exhibit => [exhibit.label, exhibit.items.length])).toEqual([["갑 제1호증", 2], ["갑 제2호증", 1]]);
    expect(numberExhibits([other, second, first])).toEqual(numberExhibits([first, other, second]));
    expect(numberExhibits([other]).map(exhibit => [exhibit.label, exhibit.digest])).toEqual([["갑 제1호증", other.card.sha256]]);
  });

  it("원본 파일을 바이트 그대로 한 번만 담고 같은 번호로 두 쟁점의 발췌와 번역을 담는다", async () => {
    const result = await buildExhibitZip([first, second], { [digest]: new Blob([original]) }, new Date("2026-11-20T09:00:00"));
    expect(result.status).toBe("download");
    if (result.status !== "download") return;
    expect(result.filename).toBe("COI_갑호증_20261120.zip");
    const bytes = await result.blob.arrayBuffer();
    const view = new DataView(bytes);
    const files = new Map<string, Uint8Array>();
    const decode = new TextDecoder();
    for (let offset = 0; view.getUint32(offset, true) === 0x04034b50;) {
      const size = view.getUint32(offset + 18, true);
      const nameLength = view.getUint16(offset + 26, true);
      const name = decode.decode(new Uint8Array(bytes, offset + 30, nameLength));
      const dataOffset = offset + 30 + nameLength + view.getUint16(offset + 28, true);
      files.set(name, new Uint8Array(bytes, dataOffset, size));
      offset = dataOffset + size;
    }
    expect([...files.keys()]).toEqual(["00_갑호증_목록.txt", "갑 제1호증_Report_원문.pdf", "갑 제1호증_Report_발췌·번역.txt"]);
    expect(files.get("갑 제1호증_Report_원문.pdf")).toEqual(original);
    const excerpts = decode.decode(files.get("갑 제1호증_Report_발췌·번역.txt"));
    for (const text of ["1. 쟁점", "2. 별도 쟁점", "Original paragraph.", "원문 문단."]) expect(excerpts).toContain(text);
    expect(decode.decode(files.get("00_갑호증_목록.txt"))).toContain(digest);
  });

  it("서면 초벌도 같은 원본에 ZIP과 같은 호증 번호를 사용한다", async () => {
    const result = buildSubmissionDraft([other, second, first], {
      [digest]: { published: "2019" },
      [other.card.sha256]: { published: "2020" },
    });
    expect(result.status).toBe("download");
    if (result.status !== "download") return;
    const text = await result.blob.text();
    expect(text.match(/갑 제1호증/g)).toHaveLength(2);
    expect(text.match(/갑 제2호증/g)).toHaveLength(1);
    expect(text).not.toContain("정식 호증 번호는 검토 후 작성");
  });

  it("원본 누락과 SHA-256 불일치를 구분하고 조각만 들어간 ZIP은 만들지 않는다", async () => {
    const result = await buildExhibitZip([first, other], { [digest]: new Blob([new Uint8Array([0])]) });
    expect(result.status).toBe("blocked");
    if (result.status !== "blocked") return;
    expect(result.problems.map(problem => [problem.exhibit.label, problem.reason])).toEqual([
      ["갑 제2호증", "missing"], ["갑 제1호증", "mismatch"],
    ]);
    expect(result).not.toHaveProperty("blob");
  });
});

describe("증거설명서 초안", () => {
  const sourceBytes = new TextEncoder().encode("<p>First source</p>");
  const otherBytes = new TextEncoder().encode("<p>Second source</p>");
  const sha256 = createHash("sha256").update(sourceBytes).digest("hex");
  const otherDigest = createHash("sha256").update(otherBytes).digest("hex");
  const first = {
    card: { ...card, sha256, kind: "html" as const, meta: { ...card.meta, title: "A & B <Report>", published: "2019" } },
    issueLabel: "1. 과거 쟁점",
    judgment: "equivalent" as const,
  };
  const second = {
    card: { ...first.card, issueId: "2", id: "d:2:3", relevance: "제도와 집행의 차이", limits: "전국 일반화 어려움",
      assessment: { ...first.card.assessment, stance: "limits" as const } },
    issueLabel: "2. 귀국 위험",
    judgment: "partial" as const,
  };
  const other = {
    card: { ...first.card, id: "other:3:3", issueId: "3", sha256: otherDigest, meta: { ...first.card.meta, title: "Other report" } },
    issueLabel: "3. 다른 쟁점",
    judgment: null,
  };

  it("원문당 한 행에 쟁점·발췌 위치·판정을 모으고 지정한 입증취지만 보완한다", async () => {
    const inputs = [second, first, other];
    const [row] = buildEvidenceStatementRows(inputs, {});
    expect(row.issues.map(issue => issue.issueLabel)).toEqual([first.issueLabel, second.issueLabel]);
    const key = row.issues[1].entries[0].key;
    const edits = { [key]: "<공개 자료> & 검토값\n두 번째 줄" };
    const rows = buildEvidenceStatementRows(inputs, edits);
    expect(rows.map(r => r.label)).toEqual(["갑 제1호증", "갑 제2호증"]);
    expect(rows[0].issues[0].entries[0].purpose).toBe(first.card.relevance);
    expect(rows[0].issues[1].entries[0]).toMatchObject({ purpose: edits[key], limits: second.card.limits });
    const result = buildEvidenceStatement(inputs, edits, new Date("2026-11-20T09:00:00"));
    expect(result.status).toBe("download");
    if (result.status !== "download") return;
    expect(result.filename).toBe("COI_증거설명서_초안_20261120.html");
    const html = await result.blob.text();
    expect(html.match(/<th scope="row">/g)).toHaveLength(2);
    for (const value of ["A &amp; B &lt;Report&gt;", "&lt;공개 자료&gt; &amp; 검토값\n두 번째 줄", "판정 부분", "불리·한정 근거", "전국 일반화 어려움"]) {
      expect(html).toContain(value);
    }
  });

  it("채택을 취소한 뒤 세 산출물에서 남은 원문 번호가 같고 취소한 입증취지는 빠진다", async () => {
    const [row] = buildEvidenceStatementRows([first, second, other], {});
    const edits = { [row.issues[0].entries[0].key]: "채택 취소한 문구" };
    const statement = buildEvidenceStatement([other], edits);
    const draft = buildSubmissionDraft([other], {});
    const zip = await buildExhibitZip([other], { [otherDigest]: new Blob([otherBytes]) });
    if (statement.status !== "download" || draft.status !== "download" || zip.status !== "download") {
      throw new Error("expected all three downloads");
    }
    for (const blob of [statement.blob, draft.blob, zip.blob]) {
      const contents = await blob.text();
      expect(contents).toContain("갑 제1호증");
      expect(contents).toContain(other.card.meta.title);
      expect(contents).not.toContain("갑 제2호증");
      expect(contents).not.toContain("채택 취소한 문구");
    }
  });

  it("채택 근거가 없거나 입증취지가 비어 있으면 파일을 만들지 않는다", () => {
    expect(buildEvidenceStatement([], {})).toEqual({ status: "empty" });
    const [row] = buildEvidenceStatementRows([first], {});
    expect(buildEvidenceStatement([first], { [row.issues[0].entries[0].key]: "   " })).toEqual({ status: "incomplete" });
  });
});
