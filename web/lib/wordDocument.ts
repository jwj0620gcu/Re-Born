import { createZip } from "./zip";

export type WordParagraph = { text: string; style?: "title" | "heading" | "right" | "center" | "evidence" };
const xml = (value: string) => Array.from(value).filter(char => {
  const code = char.codePointAt(0)!;
  return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) || code >= 0x10000;
}).join("").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function renderParagraph({ text, style }: WordParagraph): string {
  const align = style === "title" || style === "center" ? "center" : style === "right" ? "right" : "left";
  const bold = style === "title" || style === "heading";
  const size = style === "title" ? 40 : style === "heading" ? 26 : style === "evidence" ? 21 : 24;
  const properties = `<w:pPr>${bold ? "<w:keepNext/>" : ""}<w:keepLines/><w:spacing w:after="150" w:line="360" w:lineRule="auto"/><w:jc w:val="${align}"/></w:pPr>`;
  const runProperties = `<w:rPr><w:rFonts w:ascii="Malgun Gothic" w:hAnsi="Malgun Gothic" w:eastAsia="맑은 고딕"/>${bold ? "<w:b/>" : ""}<w:sz w:val="${size}"/></w:rPr>`;
  const content = text.replace(/\r\n?/g, "\n").split("\n").map(line => `<w:t xml:space="preserve">${xml(line)}</w:t>`).join("<w:br/>");
  return `<w:p>${properties}<w:r>${runProperties}${content}</w:r></w:p>`;
}

const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const twips = (millimeters: number) => Math.round(millimeters * 1440 / 25.4);

export function createWordDocument(
  paragraphs: readonly WordParagraph[],
  when = new Date(),
  margins = { left: 25, right: 25, top: 25, bottom: 25 },
): Blob {
  const document = `${HEADER}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>${paragraphs.map(renderParagraph).join("")}
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="${twips(margins.top)}" w:right="${twips(margins.right)}" w:bottom="${twips(margins.bottom)}" w:left="${twips(margins.left)}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>
</w:body></w:document>`;
  const archive = createZip([
    { name: "[Content_Types].xml", data: `${HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>` },
    { name: "_rels/.rels", data: `${HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>` },
    { name: "word/document.xml", data: document },
  ], when);
  return new Blob([archive], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}
