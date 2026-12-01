import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildEvidenceStatement, buildEvidenceStatementRows, buildEvidenceZip, buildExhibitZip, checkExhibitNumbering, defaultPackageName, numberExhibits, packageFilename } from "@/lib/submission/evidencePackage";
import { buildSubmissionCitationReview, buildSubmissionDraft } from "@/lib/submission/submissionDraft";
import { checkSubmissionMetadata, withSubmissionCorrection } from "@/lib/research/submissionMetadata";
import type { EvidenceCard } from "@/lib/research/types";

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
    expect(result.filename).toBe("COI_준비서면_초안_20261118.docx");
    const text = await result.blob.text();
    expect(text).not.toContain("문단 #3");
    expect(text).not.toContain("원문 대조 보완");
    const review = buildSubmissionCitationReview([item], { [card.sha256]: { published: "2019" } });
    expect(review.get("1")?.[0]).toMatchObject({ label: "갑 제1호증", location: "p.7 · 문단 #3", corrected: ["발행일 2019"] });
    for (const value of ["(1) 쟁점", "Agency · 2019",
      "갑 제1호증, 7쪽", "자료의 한계: 한계", "[이 쟁점에 관한 주장 작성]"]) {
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
    // 제출 파일은 원문(의1)과 발췌번역문(의2) 한 쌍이고, 나머지는 보관용 폴더에 둔다
    expect([...files.keys()]).toEqual(["갑 제1호증의1_Report.pdf", "갑 제1호증의2_위 발췌번역문.docx",
      "보관용(제출 제외)/00_원본·해시_목록.txt", "보관용(제출 제외)/갑 제1호증_검토메모.txt"]);
    expect(files.get("갑 제1호증의1_Report.pdf")).toEqual(original);
    const translation = decode.decode(files.get("갑 제1호증의2_위 발췌번역문.docx"));
    for (const text of ["Report", "Agency", "https://a.org/r.pdf", "7쪽", "Original paragraph.", "원문 문단."]) expect(translation).toContain(text);
    // 두 쟁점에 채택한 같은 문단은 한 번만 싣고, 검토용 정보는 싣지 않는다
    expect(translation.match(/Original paragraph\./g)).toHaveLength(1);
    for (const text of ["쟁점", "타당성", "한계", digest]) expect(translation).not.toContain(text);
    const notes = decode.decode(files.get("보관용(제출 제외)/갑 제1호증_검토메모.txt"));
    for (const text of ["1. 쟁점", "2. 별도 쟁점", "Original paragraph.", "원문 문단."]) expect(notes).toContain(text);
    expect(decode.decode(files.get("보관용(제출 제외)/00_원본·해시_목록.txt"))).toContain(digest);
  });

  it("서면 초벌도 같은 원본에 ZIP과 같은 호증 번호를 사용한다", async () => {
    const result = buildSubmissionDraft([other, second, first], {
      [digest]: { published: "2019" },
      [other.card.sha256]: { published: "2020" },
    });
    expect(result.status).toBe("download");
    if (result.status !== "download") return;
    const text = await result.blob.text();
    expect(text.match(/갑 제1호증,/g)).toHaveLength(2);
    expect(text.match(/갑 제2호증,/g)).toHaveLength(1);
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
    const formal = buildEvidenceStatementRows([{ ...first, card: { ...first.card, purpose: "당국이 구금한 사실" } }], {});
    expect(formal[0].issues[0].entries[0].purpose).toBe("당국이 구금한 사실");
    expect(rows[0].issues[1].entries[0]).toMatchObject({ purpose: edits[key], limits: second.card.limits });
    const result = buildEvidenceStatement(inputs, edits, new Date("2026-11-20T09:00:00"));
    expect(result.status).toBe("download");
    if (result.status !== "download") return;
    // 변호사가 고쳐 쓸 수 있도록 표가 들어간 Word 문서로 낸다
    expect(result.filename).toBe("COI_증거설명서_초안_20261120.docx");
    expect(result.blob.type).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    const docx = await result.blob.text();
    expect(docx.match(/<w:tr>/g)).toHaveLength(3); // 머리글 + 호증 두 건
    expect(docx.match(/<w:tblHeader\/>/g)).toHaveLength(1);
    for (const value of ["증 거 설 명 서", "갑 제1호증의 1, 2", "갑 제2호증의 1, 2", "A &amp; B &lt;Report&gt;", "2019.", "Agency", "작성일자", "입증취지",
      "- &lt;공개 자료&gt; &amp; 검토값</w:t><w:br/><w:t xml:space=\"preserve\">두 번째 줄 (7쪽)"]) {
      expect(docx).toContain(value);
    }
    // 검토용 메모와 조사용 쟁점 문장은 법원 제출 서식에 싣지 않는다
    for (const value of ["판정 부분", "불리·한정 근거", "전국 일반화 어려움", "과거 쟁점", "귀국 위험"]) expect(docx).not.toContain(value);
  });

  it("사건 구분값을 증거설명서의 사건 칸과 파일 이름에 넣는다", async () => {
    const result = buildEvidenceStatement([first], {}, new Date("2026-11-20T09:00:00"), undefined, "2025구단12345");
    if (result.status !== "download") throw new Error("expected download");
    expect(result.filename).toBe("COI_증거설명서_초안_2025구단12345_20261120.docx");
    expect(await result.blob.text()).toContain("사 건  2025구단12345");
    const blank = buildEvidenceStatement([first], {}, new Date("2026-11-20T09:00:00"));
    if (blank.status !== "download") throw new Error("expected download");
    expect(await blank.blob.text()).not.toContain("사 건  ");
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

describe("준비서면 Word 출력과 호증 번호", () => {
  const bytes = new TextEncoder().encode("First source");
  const extraBytes = new TextEncoder().encode("Second source");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const extraDigest = createHash("sha256").update(extraBytes).digest("hex");
  const first = { card: { ...card, sha256: digest, meta: { ...card.meta, published: "2019" } }, issueLabel: "1. 쟁점", judgment: null };
  const second = { ...first, card: { ...first.card, id: "other", sha256: extraDigest } };

  it("사용자 본문과 미채택 쟁점을 포함하고 가지번호를 세 파일에 반영한다", async () => {
    const numbering = { start: "7", overrides: { [digest]: "7-2" } };
    const items = [first, second];
    expect(checkExhibitNumbering(items, numbering)).toBeNull();
    expect(numberExhibits(items, numbering).map(row => row.label)).toEqual(["갑 제7호증의 2", "갑 제8호증"]);
    const draft = buildSubmissionDraft(items, {}, undefined, {
      fields: { caseNumber: "가상 사건", court: "가상법원", background: "A & B" },
      claims: { "1": "서면에 넣은 문장 <검토>" },
      issues: [{ id: "1", label: "쟁점" }, { id: "2", label: "다른 쟁점" }],
    }, numbering);
    const statement = buildEvidenceStatement(items, {}, undefined, numbering);
    const zip = await buildExhibitZip(items, { [digest]: new Blob([bytes]), [extraDigest]: new Blob([extraBytes]) }, undefined, numbering);
    if (draft.status !== "download" || statement.status !== "download" || zip.status !== "download") throw new Error("파일을 생성하지 못했습니다");
    expect(draft.blob.type).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    for (const value of ["word/document.xml", "사건   가상 사건", "A &amp; B", "서면에 넣은 문장 &lt;검토&gt;", "갑 제7호증의 2, 7쪽",
      "가상법원 귀중", "[채택 근거 없음 · 변호사 확인 필요]", "서명 또는 날인", "상대방 주장에 대한 답변"]) {
      expect(await draft.blob.text()).toContain(value);
    }
    for (const file of [statement.blob, zip.blob]) {
      expect(await file.text()).toContain("갑 제7호증의 2");
      expect(await file.text()).toContain("갑 제8호증");
    }
    // 가지번호를 직접 지정한 호증은 그 번호를 그대로 쓰고, 자동 번호만 의1·의2로 나눈다
    expect(await statement.blob.text()).not.toContain("갑 제7호증의 2의 1, 2");
    expect(await statement.blob.text()).toContain("갑 제8호증의 1, 2");
    expect(await zip.blob.text()).not.toContain(".html");
    for (const name of ["갑 제7호증의 2_Report.pdf", "갑 제7호증의 2_위 발췌번역문.docx", "갑 제8호증의1_Report.pdf", "갑 제8호증의2_위 발췌번역문.docx"]) {
      expect(await zip.blob.text()).toContain(name);
    }
  });

  it("쪽번호가 없는 웹 문서에는 호증 번호만 쓰고 문단 ID는 검토 화면에 남긴다", async () => {
    const item = { ...first, card: { ...first.card, kind: "html" as const,
      original: first.card.original.map(paragraph => ({ ...paragraph, page: null, pageEnd: null })) } };
    const result = buildSubmissionDraft([item], {});
    if (result.status !== "download") throw new Error("파일을 생성하지 못했습니다");
    const contents = await result.blob.text();
    expect(contents).toContain("(갑 제1호증)");
    expect(contents).not.toContain("문단 #3");
    expect(contents).toContain('w:top="1134" w:right="1701" w:bottom="850" w:left="1701"');
    expect(buildSubmissionCitationReview([item], {}).get("1")?.[0].location).toBe("HTML 문서(쪽 없음) · 문단 #3");
  });

  it("중복 번호, 잘못된 시작 번호를 차단한다", async () => {
    const items = [first, second];
    const duplicate = { start: "1", overrides: { [digest]: "7-2", [extraDigest]: "7-2" } };
    expect(checkExhibitNumbering(items, duplicate)).toContain("같은");
    expect(checkExhibitNumbering(items, { start: "0", overrides: {} })).toContain("시작 번호");
    expect(buildSubmissionDraft(items, {}, undefined, {}, duplicate).status).toBe("invalid-numbering");
    expect(buildEvidenceStatement(items, {}, undefined, duplicate).status).toBe("invalid-numbering");
    expect((await buildExhibitZip(items, {}, undefined, duplicate)).status).toBe("invalid-numbering");
  });
});

describe("제출 서류 ZIP의 PDF 사본", () => {
  const bytes = new TextEncoder().encode("<p>Original paragraph.</p>");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const page = { ...card, kind: "html" as const, sha256: digest };
  const item = { card: page, issueLabel: "1. 쟁점" };
  const text = async (blob: Blob) => new TextDecoder().decode(await blob.arrayBuffer());

  it("웹페이지는 PDF 사본을 원문 파일로 넣고 HTML 원본은 보관용 폴더에 둔다", async () => {
    const out = await buildExhibitZip([item], { [digest]: new Blob([bytes]) }, new Date("2026-11-18T09:00:00"), undefined,
      { pdfCopies: { [digest]: { bytes: new TextEncoder().encode("%PDF-copy"), pages: 3, missing: 0 } } });
    expect(out.status).toBe("download");
    if (out.status !== "download") return;
    const zip = await text(out.blob);
    for (const s of ["갑 제1호증의1_Report.pdf", "보관용(제출 제외)/갑 제1호증_Report_원본.html", "%PDF-copy", "인용 문단이 모두 사본에 있음", digest]) expect(zip).toContain(s);
    expect(zip).not.toContain("갑 제1호증의1_Report.html");
  });

  it("사본을 만들지 못했거나 문단이 빠졌으면 목록에 그대로 적는다", async () => {
    const failed = await buildExhibitZip([item], { [digest]: new Blob([bytes]) }, undefined, undefined, { pdfCopies: { [digest]: null } });
    const partial = await buildExhibitZip([item], { [digest]: new Blob([bytes]) }, undefined, undefined,
      { pdfCopies: { [digest]: { bytes: new Uint8Array(1), pages: 1, missing: 2 } } });
    if (failed.status !== "download" || partial.status !== "download") throw new Error("ZIP 실패");
    expect(await text(failed.blob)).toContain("PDF 사본: 만들지 못함");
    expect(await text(failed.blob)).toContain("갑 제1호증의1_Report.html");
    expect(await text(failed.blob)).not.toContain("갑 제1호증의1_Report.pdf");
    expect(await text(partial.blob)).toContain("인용 문단 2개를 사본에서 찾지 못함");
  });
});

describe("제출 서류 파일 이름", () => {
  it("국가와 내보낸 시각을 넣어 같은 날 두 번 받아도 이름이 다르다", () => {
    const first = defaultPackageName("이란", new Date(2026, 10, 26, 15, 7, 4));
    expect(first).toBe("COI_제출서류_이란_20261126_150704");
    expect(defaultPackageName("이란", new Date(2026, 10, 26, 15, 9, 30))).not.toBe(first);
    expect(defaultPackageName("이란 · 이라크", new Date(2026, 10, 26, 15, 7, 4))).toBe("COI_제출서류_이란-이라크_20261126_150704");
    expect(defaultPackageName(null, new Date(2026, 10, 26, 15, 7, 4))).toBe("COI_제출서류_20261126_150704");
  });

  it("사건 구분값을 적으면 맨 앞에 넣는다 (쓸 수 없는 문자·띄어쓰기는 정리)", () => {
    const when = new Date(2026, 10, 26, 15, 7, 4);
    expect(defaultPackageName("이란", when, "2025구단12345")).toBe("COI_제출서류_2025구단12345_이란_20261126_150704");
    expect(defaultPackageName("이란", when, " 2025구단 1/2 ")).toBe("COI_제출서류_2025구단1_2_이란_20261126_150704");
    expect(defaultPackageName("이란", when, "   ")).toBe("COI_제출서류_이란_20261126_150704");
  });

  it("고친 이름은 쓸 수 없는 문자를 바꾸고 .zip을 한 번만 붙인다", () => {
    expect(packageFilename("  1차 제출.zip ", "기본")).toBe("1차 제출.zip");
    expect(packageFilename("a/b:c", "기본")).toBe("a_b_c.zip");
    expect(packageFilename("   ", "기본")).toBe("기본.zip");
    expect(packageFilename("..", "기본")).toBe("기본.zip");
  });
});
