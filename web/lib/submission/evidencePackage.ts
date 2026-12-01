import { courtDate } from "@/lib/research/courtDate";
import { createWordDocument, type WordBlock, type WordParagraph } from "./wordDocument";
import { createZip, type ZipEntry } from "./zip";
import type { EvidenceCard } from "@/lib/research/types";

export type Judgment = "equivalent" | "partial" | "irrelevant";
export const JUDGMENT_LABEL: Record<Judgment, string> = { equivalent: "동등", partial: "부분", irrelevant: "무관" };

export function locationText(c: EvidenceCard): string {
  const pages = c.original.flatMap((o) => (o.page ? [o.page, o.pageEnd ?? o.page] : []));
  const lo = pages.length ? Math.min(...pages) : null;
  const hi = pages.length ? Math.max(...pages) : null;
  const where = lo === null ? "HTML 문서(쪽 없음)" : lo === hi ? `p.${lo}` : `pp.${lo}–${hi}`;
  return `${where} · 문단 ${c.paraIds.map((i) => `#${i}`).join(", ")}`;
}

/** 파일 이름에 쓸 수 없는 문자를 바꾼다 */
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 60);
const pad = (n: number) => String(n).padStart(2, "0");

/** 변호사가 적은 사건 구분값(사건번호·관리번호)을 파일 이름 조각으로: 쓸 수 없는 문자를 바꾸고 띄어쓰기를 없앤다 */
export function caseLabelPart(label: string | null | undefined) {
  return safe((label ?? "").replace(/[\u0000-\u001f]/g, "")).replace(/\s+/g, "").slice(0, 40);
}

export function ymd(d: Date) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

/**
 * 제출 서류 ZIP의 기본 이름(확장자 제외): 사건 구분값·국가·내보낸 시각으로 구분한다.
 * 사건 구분값은 변호사가 내보내기 창에 직접 적은 것만 쓴다 — 브라우저에서 파일을 만들 때만 쓰고 서버로 보내지 않는다.
 */
export function defaultPackageName(country: string | null, when: Date, caseLabel?: string | null) {
  const place = safe((country ?? "").replace(/\s*·\s*/g, "-")).replace(/\s+/g, "");
  return ["COI_제출서류", caseLabelPart(caseLabel), place, ymd(when), `${pad(when.getHours())}${pad(when.getMinutes())}${pad(when.getSeconds())}`].filter(Boolean).join("_");
}

/** 사용자가 고친 이름을 내려받을 파일 이름으로: 쓸 수 없는 문자를 바꾸고 .zip을 붙인다. 비어 있으면 기본 이름 */
export function packageFilename(input: string, fallback: string) {
  const name = safe(input.replace(/[\u0000-\u001f]/g, "").trim().replace(/\.zip$/i, "")).replace(/^\.+/, "").trim();
  return `${name || fallback}.zip`;
}

export interface PackageItem {
  card: EvidenceCard;
  /** 화면에 보이는 쟁점 번호·문장 (마스킹본) */
  issueLabel: string;
  judgment?: Judgment | null;
}

function block({ card: c, issueLabel, judgment }: PackageItem, no: number | string) {
  const m = c.meta;
  return [
    `[${no}] ${m.publisher ?? "발행기관 미확인"} — ${m.title ?? "제목 미확인"}`,
    `쟁점: ${issueLabel}`,
    `발행일: ${m.published ?? "미상"} / 다루는 시기: ${m.coverage ?? "미상"}`,
    `위치: ${locationText(c)}`,
    `원문 URL: ${c.finalUrl}`,
    `바로가기: ${c.links.source}`,
    `접속일시: ${c.accessedAt}`,
    `원본 SHA-256: ${c.sha256}`,
    `확인 수준: ${c.readLevel}`,
    `쟁점 타당성(추정): ${c.pct}% (${c.parts.map((p) => `${p.label} ${p.points}/${p.max}`).join(", ")})`,
    `근거 방향: ${c.assessment.stance === "limits" ? "불리·한정" : "지지"}`,
    ...(judgment === undefined ? [] : [`변호사 판정: ${judgment ? JUDGMENT_LABEL[judgment] : "미판정"}`]),
    "",
    "원문 발췌 (원본에서 도구가 추출)",
    ...c.original.map((o) => `#${o.paraId}${o.page ? ` p.${o.page}` : ""}\n${o.text}`),
    "",
    c.translation.length ? "국문 번역 (기계 초벌)" : "국문 번역 확인 필요",
    ...c.translation.map((t, k) => `#${c.original[k]?.paraId}\n${t}`),
    "",
    `쟁점 관련성: ${c.relevance || "확인 필요"}`,
    `불일치·추가 확인: ${c.limits || "확인 필요"}`,
  ].join("\n");
}

/**
 * 채택한 근거 카드를 ZIP 하나로 묶는다 (브라우저 안에서만, 서버 전송 없음).
 * - 00_채택_근거_목록.txt : 전체 목록 (조사 쟁점 포함)
 * - 01_발행기관_p쪽.txt …  : 카드마다 한 파일
 */
export function buildEvidenceZip(items: PackageItem[], issues: string[], when = new Date()) {
  const BOM = "﻿"; // 메모장 등에서 한글이 깨지지 않게
  const sep = "\n\n" + "─".repeat(40) + "\n\n";
  const header = [
    "COI 근거 문단 — 채택 목록",
    `만든 날: ${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`,
    `채택한 근거: ${items.length}개`,
    "타당성 %는 에이전트가 고른 조건 범주를 고정 가중치로 합산한 추정치입니다. 난민 인정 가능성이 아닙니다.",
    "",
    "조사 쟁점",
    ...(issues.length ? issues.map((it, i) => `  ${i + 1}. ${it}`) : ["  (따로 정한 쟁점 없음)"]),
    "",
    "─".repeat(40),
    "",
  ].join("\n");

  const entries: ZipEntry[] = [
    { name: "00_채택_근거_목록.txt", data: BOM + header + items.map((it, i) => block(it, i + 1)).join(sep) + "\n" },
    ...items.map((it, i) => {
      const page = it.card.original[0]?.page;
      return {
        name: `${pad(i + 1)}_${safe(it.card.meta.publisher ?? it.card.docId)}${page ? `_p${page}` : ""}.txt`,
        data: BOM + block(it, i + 1) + "\n",
      };
    }),
  ];

  return { blob: createZip(entries, when), filename: `COI_근거문단_${ymd(when)}.zip` };
}

export interface ExhibitNumbering {
  start: string;
  overrides: Readonly<Record<string, string>>;
}

export const DEFAULT_EXHIBIT_NUMBERING: ExhibitNumbering = { start: "1", overrides: {} };
const WHOLE_NUMBER = /^[1-9][0-9]{0,8}$/;
const EXHIBIT_NUMBER = /^[1-9][0-9]{0,8}(?:-[1-9][0-9]{0,8})?$/;

export function checkExhibitNumbering(items: readonly PackageItem[], numbering: ExhibitNumbering): string | null {
  if (!WHOLE_NUMBER.test(numbering.start.trim())) return "시작 번호를 양의 정수로 입력해 주세요.";
  const digests = new Set(items.map(({ card }) => card.sha256));
  const used = new Set<string>();
  for (const digest of digests) {
    const value = numbering.overrides[digest]?.trim();
    if (!value) continue;
    if (!EXHIBIT_NUMBER.test(value)) return "호증 번호를 7 또는 7-2 형식으로 입력해 주세요.";
    if (used.has(value)) return "같은 호증 번호가 두 원문에 지정되었습니다.";
    used.add(value);
  }
  return null;
}

export type Exhibit = ReturnType<typeof numberExhibits>[number];

/** 쟁점 순서를 따르고, 같은 쟁점 안에서는 수집 완료 순서와 무관하게 번호를 정한다. */
export function numberExhibits(items: readonly PackageItem[], numbering = DEFAULT_EXHIBIT_NUMBERING) {
  const byDigest = new Map<string, PackageItem[]>();
  const ordered = [...items].sort((a, b) =>
    Number(a.card.issueId) - Number(b.card.issueId) ||
    a.card.sha256.localeCompare(b.card.sha256) ||
    a.card.id.localeCompare(b.card.id),
  );
  for (const item of ordered) {
    const group = byDigest.get(item.card.sha256);
    if (group) group.push(item);
    else byDigest.set(item.card.sha256, [item]);
  }
  const reserved = new Set([...byDigest.keys()].flatMap(digest => {
    const override = numbering.overrides[digest]?.trim();
    return override && EXHIBIT_NUMBER.test(override) ? [override.split("-")[0]] : [];
  }));
  let next = Number(numbering.start) || 1;
  return [...byDigest].map(([digest, group]) => {
    const { card } = group[0];
    const override = numbering.overrides[digest]?.trim();
    let number: string;
    if (override && EXHIBIT_NUMBER.test(override)) number = override;
    else {
      while (reserved.has(String(next))) next += 1;
      number = String(next++);
    }
    const [main, sub] = number.split("-");
    const label = `갑 제${main}호증${sub ? `의 ${sub}` : ""}`;
    const title = card.meta.title?.trim() || card.docId;
    return { digest, items: group, label, title, kind: card.kind, mainNumber: Number(main), subNumber: Number(sub ?? 0) };
  }).sort((a, b) => a.mainNumber - b.mainNumber || a.subNumber - b.subNumber);
}

/** 제출하지 않는 파일(웹페이지 원본·해시 목록·검토 메모)을 모아 두는 폴더 */
const ARCHIVE = "보관용(제출 제외)/";

/** 서면 인용용 쪽 표기 — 쪽이 없는 웹 문서는 빈 문자열 */
function citedPages(card: PackageItem["card"]): string {
  const pages = card.original.flatMap(o => (o.page ? [o.page, o.pageEnd ?? o.page] : []));
  if (!pages.length) return "";
  const lo = Math.min(...pages), hi = Math.max(...pages);
  return lo === hi ? `${lo}쪽` : `${lo}~${hi}쪽`;
}

/**
 * 위 발췌번역문(Word): 문서 제목·발행 정보·주소 → 발췌마다 쪽 표시·원문·번역.
 * 검토용 정보(타당성 %, 한계, 판정, 해시)는 싣지 않는다. 여러 쟁점에 채택한 같은 문단은 한 번만 싣는다.
 */
function excerptTranslation(exhibit: Exhibit, when: Date): Blob {
  const { meta, finalUrl } = exhibit.items[0].card;
  const seen = new Set<string>();
  const cards = exhibit.items.map(item => item.card)
    .filter(card => {
      const key = card.paraIds.join(",");
      return seen.has(key) ? false : Boolean(seen.add(key));
    })
    .sort((a, b) => (a.original[0]?.page ?? 0) - (b.original[0]?.page ?? 0) || (a.paraIds[0] ?? 0) - (b.paraIds[0] ?? 0));
  const source = [meta.publisher?.trim(), meta.published?.trim() && courtDate(meta.published)].filter(Boolean).join(", ");
  const paragraphs: WordParagraph[] = [
    { text: exhibit.title, style: "heading" },
    ...(source ? [{ text: source }] : []),
    { text: finalUrl },
    { text: "발췌번역문", style: "heading" },
  ];
  cards.forEach((card, index) => {
    paragraphs.push({ text: citedPages(card) || `발췌 ${index + 1}`, style: "heading" });
    card.original.forEach((original, k) => {
      paragraphs.push({ text: original.text, style: "evidence" }, { text: card.translation[k]?.trim() || "[번역 확인 필요]" });
    });
  });
  return createWordDocument(paragraphs, when);
}

export type PdfCopy = { bytes: Uint8Array; pages: number; missing: number };
export type PdfCopies = Readonly<Record<string, PdfCopy | null>>;
export type ExhibitProblem = { exhibit: Exhibit; reason: "missing" | "mismatch" };

export async function buildExhibitZip(
  items: readonly PackageItem[],
  originals: Readonly<Record<string, Blob>>,
  when = new Date(),
  numbering = DEFAULT_EXHIBIT_NUMBERING,
  options: {
    /** 같은 ZIP에 함께 넣을 파일(예: 증거설명서 초안) */
    extra?: readonly ZipEntry[];
    filename?: string;
    /** 웹페이지 원문의 PDF 사본 (원본 SHA-256별). 있으면 사본을 원문 파일로 넣고 HTML 원본은 보관용 폴더에 둔다. null이면 만들지 못한 것 — HTML 원본을 원문 파일로 넣는다 */
    pdfCopies?: PdfCopies;
  } = {},
) {
  if (checkExhibitNumbering(items, numbering)) return { status: "invalid-numbering" as const };
  const exhibits = numberExhibits(items, numbering);
  if (!exhibits.length) return { status: "empty" as const };
  const problems: ExhibitProblem[] = exhibits
    .filter(exhibit => !originals[exhibit.digest])
    .map(exhibit => ({ exhibit, reason: "missing" }));
  const entries: ZipEntry[] = [];
  const kept: ZipEntry[] = [];
  const manifest: string[] = [];
  for (const exhibit of exhibits) {
    const { digest, label, title, kind } = exhibit;
    const original = originals[digest];
    if (!original) continue;
    const bytes = await original.arrayBuffer();
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    const hex = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
    if (hex !== digest) {
      problems.push({ exhibit, reason: "mismatch" });
      continue;
    }
    // 제출 파일: 원문은 '의1', 발췌번역문은 '의2'. 가지번호를 직접 지정한 호증은 그 번호를 그대로 쓴다.
    const [first, second] = exhibit.subNumber ? [label, label] : [`${label}의1`, `${label}의2`];
    const copy = kind === "html" ? options.pdfCopies?.[digest] : undefined;
    const sourceFile = `${first}_${safe(title)}.${copy ? "pdf" : kind}`;
    const translationFile = `${second}_위 발췌번역문.docx`;
    entries.push({ name: sourceFile, data: copy ? copy.bytes : new Uint8Array(bytes) });
    entries.push({ name: translationFile, data: new Uint8Array(await excerptTranslation(exhibit, when).arrayBuffer()) });
    const lines = [`${label} | ${title}`, `원문 파일: ${sourceFile}`];
    if (copy) {
      const originalFile = `${ARCHIVE}${label}_${safe(title)}_원본.html`;
      kept.push({ name: originalFile, data: new Uint8Array(bytes) });
      lines.push(`웹페이지 원본: ${originalFile}`,
        `PDF 사본: ${copy.pages}쪽, 원본 HTML을 인쇄한 것 — 해시는 원본 HTML 기준`,
        copy.missing ? `PDF 사본 확인 필요: 인용 문단 ${copy.missing}개를 사본에서 찾지 못함 — 원본 HTML과 대조할 것` : "PDF 사본 확인: 인용 문단이 모두 사본에 있음");
    } else if (kind === "html" && options.pdfCopies) {
      lines.push("PDF 사본: 만들지 못함 — 원본 HTML을 원문 파일로 넣음");
    }
    const notesFile = `${ARCHIVE}${label}_검토메모.txt`;
    kept.push({ name: notesFile, data: "﻿" + [label, ...exhibit.items.map((item, index) => block(item, index + 1))].join("\n\n") });
    manifest.push([...lines, `발췌번역문: ${translationFile} (번역은 기계 초벌 — 제출 전 확인)`, `검토 메모: ${notesFile}`, `SHA-256: ${digest}`].join("\n"));
  }
  if (problems.length) return { status: "blocked" as const, problems };
  entries.push({ name: `${ARCHIVE}00_원본·해시_목록.txt`, data: "﻿" + manifest.join("\n\n") + "\n" }, ...kept);
  entries.push(...(options.extra ?? []));
  return { status: "download" as const, blob: createZip(entries, when), filename: options.filename ?? `COI_갑호증_${ymd(when)}.zip` };
}

export type EvidencePurposeEdits = Readonly<Record<string, string>>;

export function buildEvidenceStatementRows(items: readonly PackageItem[], edits: EvidencePurposeEdits, numbering = DEFAULT_EXHIBIT_NUMBERING) {
  return numberExhibits(items, numbering).map(({ digest, label, title, subNumber, items: evidence }) => {
    const issues = new Map<string, { key: string; pages: string; purpose: string; context: string; limits: string }[]>();
    for (const { card, issueLabel, judgment } of evidence) {
      const key = JSON.stringify([digest, card.issueId, card.paraIds]);
      const entries = issues.get(issueLabel) ?? [];
      entries.push({
        key,
        pages: citedPages(card),
        purpose: edits[key] ?? card.purpose?.trim() ?? card.relevance.trim(),
        context: [locationText(card), judgment && `판정 ${JUDGMENT_LABEL[judgment]}`,
          card.assessment.stance === "limits" && "불리·한정 근거"].filter(Boolean).join(" · "),
        limits: card.limits.trim(),
      });
      issues.set(issueLabel, entries);
    }
    const { meta } = evidence[0].card;
    return { digest, label, title, /** 원문(의1)과 발췌번역문(의2)으로 나뉘는가 — 가지번호를 직접 지정한 호증은 아니다 */ paired: !subNumber, publisher: meta.publisher?.trim() || "미상", published: meta.published?.trim() ? courtDate(meta.published) : "미상", issues: [...issues].map(([issueLabel, entries]) => ({ issueLabel, entries })) };
  });
}

export type EvidenceStatementRows = ReturnType<typeof buildEvidenceStatementRows>;

export function buildEvidenceStatement(
  items: readonly PackageItem[],
  edits: EvidencePurposeEdits,
  when = new Date(),
  numbering = DEFAULT_EXHIBIT_NUMBERING,
  /** 사건 구분값 — "사 건" 칸과 파일 이름에 넣는다. 비우면 칸을 비워 둔다 */
  caseLabel?: string | null,
) {
  if (checkExhibitNumbering(items, numbering)) return { status: "invalid-numbering" as const };
  const rows = buildEvidenceStatementRows(items, edits, numbering);
  if (!rows.length) return { status: "empty" as const };
  if (rows.some(row => row.issues.some(issue => issue.entries.some(entry => !entry.purpose.trim())))) {
    return { status: "incomplete" as const };
  }
  // 법원 제출 서식: 호증번호 · 증거명칭 · 작성일자 · 작성자 · 입증취지. 검토용 메모(판정·한계)는 싣지 않는다.
  // 변호사가 사건 표시를 채우고 입증취지를 고쳐야 하므로 편집할 수 있는 Word 문서로 낸다.
  const blocks: WordBlock[] = [
    { text: "증 거 설 명 서", style: "title" },
    { text: `사 건${caseLabel?.trim() ? `  ${caseLabel.trim()}` : ""}\n원 고\n피 고` },
    { table: {
      widths: [13, 21, 12, 14, 40],
      header: ["호증번호", "증거명칭", "작성일자", "작성자", "입증취지"],
      rows: rows.map(row => [
        row.paired ? `${row.label}의 1, 2` : row.label,
        row.title,
        row.published,
        row.publisher,
        // 쟁점 문장은 조사용 질문이라 싣지 않고 입증취지만 적는다
        row.issues.flatMap(issue => issue.entries).map((entry, _, all) =>
          `${all.length > 1 ? "- " : ""}${entry.purpose.trim().replace(/[.。]+$/, "")}${entry.pages ? ` (${entry.pages})` : ""}`).join("\n"),
      ]),
    } },
    { text: "초안입니다. 제출 전에 사건·당사자 표시를 채우고 입증취지를 원문과 대조하여 확인하여 주시기 바랍니다.", style: "evidence" },
  ];
  return {
    status: "download" as const,
    blob: createWordDocument(blocks, when, { left: 20, right: 20, top: 25, bottom: 20 }),
    filename: ["COI_증거설명서_초안", caseLabelPart(caseLabel), ymd(when)].filter(Boolean).join("_") + ".docx",
  };
}

/**
 * 제출 서류를 ZIP 하나로: 호증별 원문(의1)·발췌번역문(의2) + 증거설명서 초안 + 보관용 폴더(제출 제외).
 * 원문이 없거나 해시가 다르면(blocked), 입증취지가 비었으면(incomplete) 만들지 않는다.
 */
export async function buildSubmissionZip(
  items: readonly PackageItem[],
  originals: Readonly<Record<string, Blob>>,
  edits: EvidencePurposeEdits,
  when = new Date(),
  numbering = DEFAULT_EXHIBIT_NUMBERING,
  pdfCopies?: PdfCopies,
  caseLabel?: string | null,
) {
  const statement = buildEvidenceStatement(items, edits, when, numbering, caseLabel);
  if (statement.status !== "download") return statement;
  const label = caseLabelPart(caseLabel);
  return buildExhibitZip(items, originals, when, numbering, {
    extra: [{ name: label ? `증거설명서_초안_${label}.docx` : "증거설명서_초안.docx", data: new Uint8Array(await statement.blob.arrayBuffer()) }],
    filename: `COI_제출서류_${ymd(when)}.zip`,
    pdfCopies,
  });
}
