import type { EvidenceCard } from "./types";

/** 쟁점과 전체 원문이 같은 카드만 출처 주소가 달라도 같은 검토 대상으로 본다. */
export function evidenceIdentity(card: Pick<EvidenceCard, "issueId" | "original">): string {
  const text = card.original.map(paragraph => paragraph.text.toLowerCase().replace(/\s+/g, " ").trim());
  return JSON.stringify([card.issueId, ...text]);
}
