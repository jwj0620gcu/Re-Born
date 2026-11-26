/**
 * /api/research/annotate 요청 형식 (서버·브라우저 공용).
 * 조사가 끝난 뒤에도 번역·설명이 빈 근거 카드 한 장만 다시 채운다. 원문 문단은 카드에 있는 것을 그대로 쓰고 바꾸지 않는다.
 */
import { hasUnmaskedPii } from "@/lib/deid";
import { MAX_ISSUE_TEXT } from "./researchApi";
import type { EvidenceCard } from "./types";

export const ANNOTATE_ENDPOINT = "/api/research/annotate";
export const MAX_ANNOTATE_BYTES = 96 * 1024;
/** 카드 한 장의 문단 수 상한 (select.ts의 카드당 문단 상한과 같다) */
const MAX_PARAS = 8;
const MAX_PARA_TEXT = 12_000;

export interface AnnotateRequest {
  /** 비식별된 쟁점 문장 — /api/research에 보낸 것과 같은 값 */
  issue: string;
  card: Pick<EvidenceCard, "id" | "issueId"> & {
    original: { paraId: number; text: string }[];
    annotationReview: { translation: boolean; notes: boolean };
  };
}

/** 다시 채운 항목만 담는다. annotationReview가 없으면 다 채워진 것이다 */
export type AnnotatePatch = Partial<Pick<EvidenceCard, "translation" | "relevance" | "limits" | "purpose" | "highlight">>
  & Pick<EvidenceCard, "annotationReview">;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function annotateRequestFor(card: EvidenceCard, issue: string): AnnotateRequest | null {
  if (!card.annotationReview) return null;
  return {
    issue,
    card: {
      id: card.id, issueId: card.issueId, annotationReview: card.annotationReview,
      original: card.original.map(({ paraId, text }) => ({ paraId, text })),
    },
  };
}

export function parseAnnotateRequest(v: unknown): AnnotateRequest | null {
  if (!isRecord(v) || typeof v.issue !== "string" || !isRecord(v.card)) return null;
  const issue = v.issue.trim();
  const { id, issueId, original, annotationReview: review } = v.card;
  if (!issue || issue.length > MAX_ISSUE_TEXT || hasUnmaskedPii(issue)) return null;
  if (typeof id !== "string" || !id || id.length > 200 || typeof issueId !== "string" || !/^[A-Za-z0-9_-]{1,8}$/.test(issueId)) return null;
  if (!isRecord(review) || typeof review.translation !== "boolean" || typeof review.notes !== "boolean") return null;
  if (!review.translation && !review.notes) return null;
  if (!Array.isArray(original) || original.length === 0 || original.length > MAX_PARAS) return null;
  const paras: AnnotateRequest["card"]["original"] = [];
  for (const para of original) {
    if (!isRecord(para) || !Number.isInteger(para.paraId) || typeof para.text !== "string") return null;
    if (!para.text.trim() || para.text.length > MAX_PARA_TEXT) return null;
    paras.push({ paraId: para.paraId as number, text: para.text });
  }
  return { issue, card: { id, issueId, original: paras, annotationReview: { translation: review.translation, notes: review.notes } } };
}
