import type { DocMeta, EvidenceCard } from "./types";

export const SUBMISSION_FIELD_LABELS = {
  title: "문서 제목",
  publisher: "발행기관",
  published: "발행일",
  finalUrl: "원문 URL",
} as const;

type SubmissionField = keyof typeof SUBMISSION_FIELD_LABELS;
type SourceCard = Pick<EvidenceCard, "id" | "meta" | "finalUrl">;
export type SubmissionCorrection = Partial<Pick<DocMeta, "title" | "publisher" | "published">>;

interface MetadataIssue<Card extends SourceCard> {
  card: Card;
  fields: SubmissionField[];
  sourceUrl: string | null;
}

type MetadataCheck<Card extends SourceCard> =
  | { status: "empty" }
  | { status: "ready" }
  | { status: "blocked"; issues: MetadataIssue<Card>[] };

function isKnown(value: string | null): boolean {
  const text = value?.trim();
  if (!text) return false;
  return !/^(?:(?:제목|문서 제목|발행기관|발행일|출처)\s*[:：]?\s*)?(?:미상|미확인|알 수 없음|없음|해당 없음|확인 불가|unknown|undated|not available|n\/?a|n\.?\s*d\.?|null|[-–—]+)[.!]?$/i.test(text);
}

function hasMetadata(field: keyof SubmissionCorrection, value: string | null): boolean {
  if (!isKnown(value)) return false;
  if (field !== "published") return true;
  const years = value?.match(/(?<!\d)\d{4}(?!\d)/g);
  const currentYear = new Date().getFullYear();
  return Boolean(years?.length && years.every(year => Number(year) >= 1000 && Number(year) <= currentYear));
}

function sourceUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** 서면용 확인값은 빈 필드만 보완한다. 수집 당시 메타데이터와 원문 주소는 보존한다. */
export function withSubmissionCorrection<Card extends SourceCard>(card: Card, correction?: SubmissionCorrection): Card {
  if (!correction || !sourceUrl(card.finalUrl)) return card;
  const meta = { ...card.meta };
  for (const field of ["title", "publisher", "published"] as const) {
    const value = correction[field]?.trim();
    if (!hasMetadata(field, meta[field]) && value && hasMetadata(field, value)) meta[field] = value;
  }
  return { ...card, meta };
}

/** 서면에 인용할 채택 근거의 필수 정보만 검사한다. 원문에 없는 값은 채우지 않는다. */
export function checkSubmissionMetadata<Card extends SourceCard>(cards: readonly Card[]): MetadataCheck<Card> {
  if (cards.length === 0) return { status: "empty" };
  const issues = cards.flatMap(card => {
    const fields: SubmissionField[] = [];
    for (const field of ["title", "publisher", "published"] as const) {
      if (!hasMetadata(field, card.meta[field])) fields.push(field);
    }
    const url = sourceUrl(card.finalUrl);
    if (!url) fields.push("finalUrl");
    return fields.length ? [{ card, fields, sourceUrl: url }] : [];
  });
  return issues.length ? { status: "blocked", issues } : { status: "ready" };
}
