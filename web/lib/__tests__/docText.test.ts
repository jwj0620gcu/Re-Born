import { describe, expect, it } from "vitest";
import { createZip } from "@/lib/submission/zip";
import { DOC_EMPTY, DOC_PASSWORD, DOC_UNREADABLE, DOC_WRONG_FORMAT, readFileText } from "@/lib/deid";

const enc = new TextEncoder();

/** deflate 방식 ZIP — createZip은 저장 방식만 만들어서, 실제 문서처럼 압축된 항목은 직접 묶는다 */
async function deflateZip(entries: { name: string; data: string }[], flags = 0): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let off = 0;
  for (const e of entries) {
    const comp = new Uint8Array(
      await new Response(new Blob([enc.encode(e.data)]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer(),
    );
    const name = enc.encode(e.name);
    const hdr = (sig: number, size: number) => {
      const b = new Uint8Array(size);
      const v = new DataView(b.buffer);
      v.setUint32(0, sig, true);
      return { b, v };
    };
    const l = hdr(0x04034b50, 30);
    l.v.setUint16(6, flags, true);
    l.v.setUint16(8, 8, true);
    l.v.setUint32(18, comp.length, true);
    l.v.setUint16(26, name.length, true);
    const c = hdr(0x02014b50, 46);
    c.v.setUint16(8, flags, true);
    c.v.setUint16(10, 8, true);
    c.v.setUint32(20, comp.length, true);
    c.v.setUint16(28, name.length, true);
    c.v.setUint32(42, off, true);
    parts.push(l.b, name, comp);
    central.push(c.b, name);
    off += 30 + name.length + comp.length;
  }
  const cdSize = central.reduce((n, b) => n + b.length, 0);
  const end = new Uint8Array(22);
  const v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, entries.length, true);
  v.setUint16(10, entries.length, true);
  v.setUint32(12, cdSize, true);
  v.setUint32(16, off, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
  let o = 0;
  for (const b of all) {
    out.set(b, o);
    o += b.length;
  }
  return out;
}

const file = (data: BlobPart, name: string) => new File([data], name);

const DOCX_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="x"><w:body>
<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>신청인 </w:t></w:r><w:r><w:t xml:space="preserve">김가상은</w:t></w:r></w:p>
<w:p><w:r><w:t>연락처</w:t><w:tab/><w:t>010-1234-5678</w:t><w:br/><w:t>A &amp; B &lt;C&gt; &#xAC00;</w:t></w:r></w:p>
<w:p/>
<w:p><w:r><w:delText>지운 글</w:delText><w:t>끝</w:t></w:r></w:p>
</w:body></w:document>`;

const DOCX_TEXT = "신청인 김가상은\n연락처\t010-1234-5678\nA & B <C> 가\n\n끝";

const HPF = `<?xml version="1.0"?><opf:package xmlns:opf="o"><opf:manifest>
<opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>
<opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>
<opf:item id="section1" href="Contents/section1.xml" media-type="application/xml"/>
</opf:manifest><opf:spine><opf:itemref idref="header" linear="no"/><opf:itemref idref="section1"/><opf:itemref idref="section0"/></opf:spine></opf:package>`;

const section = (body: string) => `<?xml version="1.0"?><hs:sec xmlns:hs="s" xmlns:hp="p">${body}</hs:sec>`;
const S0 = section(`<hp:p id="1"><hp:run><hp:t>둘째 구역</hp:t></hp:run></hp:p>`);
const S1 = section(
  `<hp:p><hp:run><hp:secPr/><hp:t>첫째</hp:t><hp:t>구역<hp:tab/>탭</hp:t></hp:run></hp:p><hp:p><hp:run><hp:t>사건 2024구합12345</hp:t></hp:run></hp:p>`,
);

describe("docx 글자 추출", () => {
  it("문단마다 줄바꿈, w:t 글자, tab·br, 엔티티를 처리하고 지운 글은 뺀다 (저장 방식 ZIP)", async () => {
    const zip = createZip([{ name: "word/document.xml", data: DOCX_XML }]);
    expect(await readFileText(file(zip, "a.docx"))).toEqual({ supported: true, text: DOCX_TEXT });
  });
  it("deflate 압축 ZIP도 브라우저 기본 DecompressionStream으로 푼다", async () => {
    const zip = await deflateZip([{ name: "word/document.xml", data: DOCX_XML }]);
    expect(await readFileText(file(zip as BlobPart, "A.DOCX"))).toEqual({ supported: true, text: DOCX_TEXT });
  });
});

describe("hwpx 글자 추출", () => {
  it("content.hpf spine 순서대로 section을 읽는다", async () => {
    const zip = await deflateZip([
      { name: "mimetype", data: "application/hwp+zip" },
      { name: "Contents/content.hpf", data: HPF },
      { name: "Contents/section0.xml", data: S0 },
      { name: "Contents/section1.xml", data: S1 },
    ]);
    expect(await readFileText(file(zip as BlobPart, "a.hwpx"))).toEqual({
      supported: true,
      text: "첫째구역\t탭\n사건 2024구합12345\n\n둘째 구역",
    });
  });
  it("content.hpf가 없으면 section 번호 순서", async () => {
    const zip = createZip([
      { name: "Contents/section10.xml", data: section(`<hp:p><hp:run><hp:t>열</hp:t></hp:run></hp:p>`) },
      { name: "Contents/section2.xml", data: S0 },
    ]);
    expect((await readFileText(file(zip, "a.hwpx"))).text).toBe("둘째 구역\n\n열");
  });
});

describe("읽지 못하는 문서 — 원인별 안내", () => {
  const fail = (reason: string) => ({ supported: false, text: "", reason });
  it("ZIP이 아닌 OLE 형식(암호 걸린 Office 문서·옛 doc) → 암호·옛 형식", async () => {
    expect(await readFileText(file(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]), "a.docx"))).toEqual(fail(DOC_PASSWORD));
  });
  it("ZIP 항목이 암호화됨 → 암호", async () => {
    const zip = await deflateZip([{ name: "word/document.xml", data: DOCX_XML }], 1);
    expect(await readFileText(file(zip as BlobPart, "a.docx"))).toEqual(fail(DOC_PASSWORD));
  });
  it("ZIP도 OLE도 아님 → 확장자와 형식이 다름", async () => {
    expect(await readFileText(file(new TextEncoder().encode("그냥 글자"), "a.docx"))).toEqual(fail(DOC_WRONG_FORMAT));
  });
  it("손상(잘린 파일) → 깨짐", async () => {
    const zip = await deflateZip([{ name: "word/document.xml", data: DOCX_XML }]);
    expect(await readFileText(file(zip.slice(0, zip.length - 30) as BlobPart, "a.docx"))).toEqual(fail(DOC_UNREADABLE));
  });
  it("글자 0자 → 글자 없음", async () => {
    const zip = createZip([{ name: "word/document.xml", data: `<w:document><w:body><w:p/></w:body></w:document>` }]);
    expect(await readFileText(file(zip, "a.docx"))).toEqual(fail(DOC_EMPTY));
  });
  it("필요한 XML이 없는 ZIP → 확장자와 형식이 다름", async () => {
    expect(await readFileText(file(createZip([{ name: "x.txt", data: "hi" }]), "a.hwpx"))).toEqual(fail(DOC_WRONG_FORMAT));
  });
});

describe("표를 행 단위로 읽기 (#79)", () => {
  const tc = (body: string, pr = "") => `<w:tc>${pr ? `<w:tcPr>${pr}</w:tcPr>` : ""}${body}</w:tc>`;
  const wp = (s: string) => `<w:p><w:r><w:t>${s}</w:t></w:r></w:p>`;
  it("docx: 행마다 칸을 ' | '로, 칸 안 줄바꿈은 공백, 가로 병합은 빈 칸, 안쪽 표는 바깥 칸에, 표 앞뒤 빈 줄", async () => {
    const xml = `<w:document xmlns:w="x"><w:body>${wp("앞 문단")}<w:tbl><w:tblPr/><w:tblGrid><w:gridCol/><w:gridCol/><w:gridCol/></w:tblGrid>
<w:tr>${tc(wp("관계"))}${tc(wp("성명"))}${tc(wp("주소"))}</w:tr>
<w:tr>${tc(wp("배우자"), `<w:gridSpan w:val="2"/>`)}${tc(wp("줄1") + wp("줄2"))}</w:tr>
<w:tr>${tc(wp("자녀"))}${tc(`<w:tbl><w:tr>${tc(wp("안1"))}${tc(wp("안2"))}</w:tr></w:tbl>${wp("")}`)}${tc(wp("끝칸"))}</w:tr>
</w:tbl>${wp("뒤 문단")}</w:body></w:document>`;
    const zip = createZip([{ name: "word/document.xml", data: xml }]);
    expect((await readFileText(file(zip, "a.docx"))).text).toBe(
      "앞 문단\n\n관계 | 성명 | 주소\n배우자 |  | 줄1 줄2\n자녀 | 안1 안2 | 끝칸\n\n뒤 문단",
    );
  });
  it("hwpx: cellAddr 열 주소대로, 세로 병합으로 빠진 칸과 모자란 끝 칸은 빈 칸", async () => {
    const cell = (col: number, s: string, span = "") =>
      `<hp:tc><hp:subList><hp:p><hp:run><hp:t>${s}</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="${col}" rowAddr="0"/>${span}</hp:tc>`;
    const body =
      `<hp:p><hp:run><hp:t>앞</hp:t></hp:run></hp:p><hp:p><hp:run><hp:tbl rowCnt="3" colCnt="3">` +
      `<hp:tr>${cell(0, "a", `<hp:cellSpan colSpan="1" rowSpan="1"/>`)}${cell(1, "b", `<hp:cellSpan colSpan="1" rowSpan="2"/>`)}${cell(2, "c")}</hp:tr>` +
      `<hp:tr>${cell(0, "d")}${cell(2, "f")}</hp:tr>` +
      `<hp:tr>${cell(0, "g", `<hp:cellSpan colSpan="2" rowSpan="1"/>`)}</hp:tr>` +
      `</hp:tbl></hp:run></hp:p><hp:p><hp:run><hp:t>뒤</hp:t></hp:run></hp:p>`;
    const zip = createZip([{ name: "Contents/section0.xml", data: section(body) }]);
    expect((await readFileText(file(zip, "a.hwpx"))).text).toBe("앞\n\na | b | c\nd |  | f\ng |  |\n\n뒤");
  });
});
