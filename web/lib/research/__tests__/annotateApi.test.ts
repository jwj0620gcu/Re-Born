import { expect, it } from "vitest";
import { annotateRequestFor, parseAnnotateRequest } from "../annotateApi";
import type { EvidenceCard } from "../types";

const card = {
  id: "d:1:3", issueId: "1", sha256: "sha", translation: [], relevance: "", limits: "",
  original: [{ paraId: 3, page: 2, pageEnd: null, text: "Opposition members were detained.", fragment: false }],
  annotationReview: { translation: true, notes: false },
} as unknown as EvidenceCard;

it("빈칸이 있는 카드는 원문 문단과 빈칸 표시만 보낸다", () => {
  const body = annotateRequestFor(card, "야당 당원이 구금될 위험");
  expect(body?.card).toEqual({
    id: "d:1:3", issueId: "1", annotationReview: { translation: true, notes: false },
    original: [{ paraId: 3, text: "Opposition members were detained." }],
  });
  expect(parseAnnotateRequest(JSON.parse(JSON.stringify(body)))).toEqual(body);
  expect(annotateRequestFor({ ...card, annotationReview: undefined }, "쟁점")).toBeNull();
});

it("형식이 어긋나거나 채울 것이 없는 요청은 받지 않는다", () => {
  const body = annotateRequestFor(card, "야당 당원이 구금될 위험")!;
  expect(parseAnnotateRequest({ ...body, issue: " " })).toBeNull();
  expect(parseAnnotateRequest({ ...body, issue: "연락처 010-1234-5678" })).toBeNull();
  expect(parseAnnotateRequest({ ...body, card: { ...body.card, original: [] } })).toBeNull();
  expect(parseAnnotateRequest({ ...body, card: { ...body.card, annotationReview: { translation: false, notes: false } } })).toBeNull();
  expect(parseAnnotateRequest({ ...body, card: { ...body.card, original: Array.from({ length: 9 }, (_, paraId) => ({ paraId, text: "x" })) } })).toBeNull();
});
