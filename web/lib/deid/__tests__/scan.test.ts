import { describe, expect, it, vi } from "vitest";
import { readFileText, sameFiles } from "@/lib/deid";

// 쪽마다 글자 하나("1")뿐인 2쪽짜리 PDF — 스캔본처럼 글자가 거의 없다
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 2,
      getPage: async () => ({
        getTextContent: async () => ({ items: [{ str: "1", transform: [10, 0, 0, 10, 0, 0], width: 5, hasEOL: false }] }),
      }),
      destroy: async () => {},
    }),
  }),
}));

const pdf = (name: string) => new File([new Uint8Array([1])], name, { type: "application/pdf" });

describe("스캔 PDF", () => {
  it("글자가 적은 PDF는 오류가 아니라 scan으로 통과한다", async () => {
    const res = await readFileText(pdf("a.pdf"));
    expect(res).toEqual({ supported: true, scan: true, text: "" });
  });
});

describe("자료 변경 판정 (IntakeFlow)", () => {
  it("스캔본을 다른 스캔본으로 바꾸면 바뀐 것으로 본다 — 둘 다 텍스트는 비어 있다", () => {
    const a = pdf("a.pdf");
    const b = pdf("b.pdf");
    expect(sameFiles([a], [b])).toBe(false);
  });
  it("같은 파일 목록으로 돌아오면 그대로로 본다", () => {
    const a = pdf("a.pdf");
    const b = pdf("b.pdf");
    expect(sameFiles([a, b], [a, b])).toBe(true);
    expect(sameFiles([a, b], [a])).toBe(false);
  });
});
