import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import ResearchProgress from "@/components/research/ResearchProgress";
import type { DocRow, EvidenceCard } from "../types";

afterEach(() => vi.unstubAllGlobals());

it("다른 쟁점에서 찾은 문서와 이전 실행의 시간 초과 문서도 카드 기준으로 한 번씩 센다", () => {
  vi.stubGlobal("React", React);
  const row: DocRow = {
    docId: "first", url: "https://example.org/first", title: "첫 문서",
    issueIds: ["1"], seriesId: null, level: { kind: "read", pct: 20 },
  };
  const failed: DocRow = {
    ...row, docId: null, url: "https://example.org/late", title: "시간 초과",
    issueIds: ["2"], level: { kind: "failed", stage: "collect", reason: "시간 초과" },
  };
  const card = (docId: string, url: string, issueId: string): Pick<EvidenceCard, "docId" | "url" | "issueId" | "meta"> => ({
    docId, url, issueId, meta: { title: "카드 제목", publisher: null, published: null, coverage: null },
  });
  const html = renderToStaticMarkup(React.createElement(ResearchProgress, {
    documents: [row, { ...row, url: "https://example.org/alias" }, failed],
    cards: [card("first", row.url, "2"), card("first", row.url, "2"), card("late", failed.url, "2")],
    issues: [{ id: "2", text: "두 번째 쟁점" }],
    running: false,
    onReviewSource: () => undefined,
  }));
  expect(html).toContain("문서 2건 · 근거 3개");
  expect(html).toContain("근거 2개");
  expect(html).toContain("근거 1개");
  expect(html).not.toContain("함께 찾은 문서");
});

it("근거가 나온 문서는 칸 전체가 버튼이고, 외부 원문 링크 대신 오른쪽 근거를 연다", () => {
  vi.stubGlobal("React", React);
  const doc = (docId: string): DocRow => ({
    docId, url: `https://example.org/${docId}`, title: `문서 ${docId}`, issueIds: ["1"], seriesId: null, level: { kind: "read", pct: 20 },
  });
  const card = (docId: string): Pick<EvidenceCard, "docId" | "url" | "issueId" | "meta"> => ({
    docId, url: `https://example.org/${docId}`, issueId: "1", meta: { title: null, publisher: null, published: null, coverage: null },
  });
  const html = renderToStaticMarkup(React.createElement(ResearchProgress, {
    documents: [doc("a"), doc("b")],
    cards: [card("a"), card("b")],
    issues: [{ id: "1", text: "쟁점" }],
    running: false,
    selected: { docId: "b", issueId: "1" },
    onReviewSource: () => undefined,
  }));
  expect(html).not.toContain("href=");
  expect(html.match(/aria-pressed="false"/g)).toHaveLength(1);
  expect(html).toMatch(/aria-pressed="true"[^>]*>.*?문서 b/);
});
