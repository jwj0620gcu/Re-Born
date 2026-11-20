import { checkSubmissionMetadata, SUBMISSION_FIELD_LABELS, withSubmissionCorrection, type SubmissionCorrection } from "@/lib/research/submissionMetadata";
import { createWordDocument, type WordParagraph } from "@/lib/wordDocument";
import { locationText } from "./EvidenceCard";
import { checkExhibitNumbering, DEFAULT_EXHIBIT_NUMBERING, numberExhibits, ymd, type PackageItem } from "./evidencePackage";

export const PLEADING_FIELDS = {
  caseNumber: "사건 표시(사건번호·사건명)",
  plaintiff: "원고",
  plaintiffAddress: "원고 주소",
  defendant: "피고",
  defendantAddress: "피고 주소",
  representative: "제출자 또는 소송대리인",
  representativeAddress: "소송대리인 주소",
  court: "제출 법원",
  date: "작성일",
  background: "사건 경위",
  response: "상대방 주장에 대한 답변",
  conclusion: "결론",
} as const;

export type PleadingDraft = {
  fields?: Partial<Record<keyof typeof PLEADING_FIELDS, string>>;
  claims?: Readonly<Record<string, string>>;
  issues?: readonly { id: string; label: string }[];
};

function citationPages(card: PackageItem["card"]): string {
  const pages = [...new Set(card.original.flatMap(paragraph => {
    if (paragraph.page === null) return [];
    return paragraph.pageEnd && paragraph.pageEnd !== paragraph.page
      ? [`${paragraph.page}–${paragraph.pageEnd}쪽`]
      : [`${paragraph.page}쪽`];
  }))];
  return pages.join(", ");
}

export function buildSubmissionCitationReview(
  items: readonly PackageItem[],
  corrections: Readonly<Record<string, SubmissionCorrection>>,
  numbering = DEFAULT_EXHIBIT_NUMBERING,
) {
  const review = new Map<string, { id: string; label: string; location: string; corrected: string[] }[]>();
  for (const exhibit of numberExhibits(items, numbering)) {
    for (const { card } of exhibit.items) {
      const corrected = withSubmissionCorrection(card, corrections[card.sha256]);
      const fields = (["title", "publisher", "published"] as const)
        .filter(key => card.meta[key] !== corrected.meta[key])
        .map(key => `${SUBMISSION_FIELD_LABELS[key]} ${corrected.meta[key]}`);
      const list = review.get(card.issueId) ?? [];
      list.push({ id: card.id, label: exhibit.label, location: locationText(card), corrected: fields });
      review.set(card.issueId, list);
    }
  }
  return review;
}

export type SubmissionCitationReview = ReturnType<typeof buildSubmissionCitationReview>;

export function buildSubmissionDraft(
  originalItems: readonly PackageItem[],
  corrections: Readonly<Record<string, SubmissionCorrection>>,
  when = new Date(),
  draft: PleadingDraft = {},
  numbering = DEFAULT_EXHIBIT_NUMBERING,
) {
  const items = originalItems.map(item => ({ ...item, card: withSubmissionCorrection(item.card, corrections[item.card.sha256]) }));
  const check = checkSubmissionMetadata(items.map(item => item.card));
  if (check.status !== "ready") return check;
  if (checkExhibitNumbering(items, numbering)) return { status: "invalid-numbering" as const };

  const exhibits = numberExhibits(items, numbering);
  const labels = new Map(exhibits.map(exhibit => [exhibit.digest, exhibit.label]));
  const issues = new Map(draft.issues?.map(({ id, label }) => [id, { label, indexes: [] as number[] }]));
  items.forEach((item, index) => {
    const id = item.card.issueId;
    const issue = issues.get(id) ?? { label: item.issueLabel, indexes: [] };
    issue.indexes.push(index);
    issues.set(id, issue);
  });

  const field = (key: keyof typeof PLEADING_FIELDS) => draft.fields?.[key]?.trim() || `[${PLEADING_FIELDS[key]} 입력]`;
  const paragraphs: WordParagraph[] = [
    { text: "준비서면", style: "title" },
    { text: `사건   ${field("caseNumber")}` },
    { text: `원고   ${field("plaintiff")}\n주소   ${field("plaintiffAddress")}` },
    { text: `피고   ${field("defendant")}\n주소   ${field("defendantAddress")}` },
    { text: "위 사건에 관하여 다음과 같이 변론을 준비합니다." },
    { text: "다 음", style: "center" },
    { text: "1. 사건 경위", style: "heading" },
    { text: field("background") },
    { text: "2. 쟁점별 주장", style: "heading" },
  ];

  let issueNumber = 1;
  for (const [id, issue] of issues) {
    const label = issue.label.replace(/^\d+\.\s*/, "");
    paragraphs.push(
      { text: `(${issueNumber++}) ${label}`, style: "heading" },
      { text: draft.claims?.[id]?.trim() || "[이 쟁점에 관한 주장 작성]" },
    );
    if (!issue.indexes.length) paragraphs.push({ text: "[채택 근거 없음 · 변호사 확인 필요]", style: "evidence" });
    for (const index of issue.indexes) {
      const { card } = items[index];
      const reference = [labels.get(card.sha256), citationPages(card)].filter(Boolean).join(", ");
      const relevance = card.relevance.trim();
      const limits = card.limits.trim();
      paragraphs.push({ text: `${relevance} (${reference})` });
      if (limits) paragraphs.push({ text: `자료의 한계: ${limits}`, style: "evidence" });
    }
  }

  paragraphs.push(
    { text: "3. 상대방 주장에 대한 답변", style: "heading" },
    { text: field("response") },
    { text: "4. 결론", style: "heading" },
    { text: field("conclusion") },
    { text: "첨부서류", style: "heading" },
    { text: "증거설명서 및 아래 호증 원문", style: "evidence" },
    ...exhibits.map(exhibit => ({
      text: `${exhibit.label}  ${exhibit.title}\n${exhibit.items[0].card.meta.publisher} · ${exhibit.items[0].card.meta.published}\n원문: ${exhibit.items[0].card.finalUrl}`,
      style: "evidence" as const,
    })),
    { text: field("date"), style: "right" },
    { text: `${field("representative")}   (서명 또는 날인)\n${field("representativeAddress")}`, style: "right" },
    { text: `${field("court")} 귀중`, style: "center" },
  );

  return {
    status: "download" as const,
    blob: createWordDocument(paragraphs, when, { left: 30, right: 30, top: 20, bottom: 15 }),
    filename: `COI_준비서면_초안_${ymd(when)}.docx`,
  };
}
