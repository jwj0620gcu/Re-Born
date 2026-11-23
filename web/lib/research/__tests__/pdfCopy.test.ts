import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chromePath, comparable, missingExcerpts, renderPdfCopy } from "../pdfCopy";

describe("PDF 사본 발췌 대조", () => {
  it("줄바꿈·하이픈·합자·대소문자 차이는 같은 글로 본다", () => {
    expect(comparable("The ﬁrst  arrest—\nin 2019.")).toBe(comparable("the first arrest in 2019"));
  });

  it("사본에 없는 발췌문 번호만 돌려준다", () => {
    const pdfText = "Converts from Islam face arrest. House churches are raided.";
    expect(missingExcerpts(pdfText, ["converts from Islam face arrest.", "Courts acquit most defendants.", "House churches\nare raided."])).toEqual([1]);
  });

  it("빈 발췌문은 찾지 못한 것으로 둔다", () => {
    expect(missingExcerpts("text", [" "])).toEqual([0]);
  });
});

// 실제 Chrome으로 그려 본다: PDF_OUT=/경로 를 주면 결과를 저장한다
describe.skipIf(!process.env.LIVE || !chromePath())("PDF 사본 렌더링 (LIVE)", () => {
  it("수집한 HTML 바이트를 그대로 인쇄하고 발췌문을 찾는다", async () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>t</title><style>header{position:fixed;top:0;background:#eee}p{font:16px/1.7 serif}</style></head>
      <body><header>고정 머리말</header><h1>Country report</h1>${"<p>Filler paragraph for length. </p>".repeat(80)}<p>Converts from Islam face arrest and prosecution.</p><script>document.body.innerHTML="scripted"</script></body></html>`;
    const result = await renderPdfCopy({
      html: new TextEncoder().encode(html), url: "https://example.org/report", sha256: "a".repeat(64),
      accessedAt: "2026-11-23T00:00:00.000Z", excerpts: ["Converts from Islam face arrest and prosecution.", "not in the page"],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pages).toBeGreaterThan(1);
    expect(result.missing).toEqual([1]);
    if (process.env.PDF_OUT) writeFileSync(process.env.PDF_OUT, result.pdf);
  }, 60_000);
});
