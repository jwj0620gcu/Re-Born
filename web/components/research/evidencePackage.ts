import { createZip, type ZipEntry } from "@/lib/zip";
import type { EvidenceCard } from "@/lib/research/types";
import { JUDGMENT_LABEL, locationText, type Judgment } from "./EvidenceCard";

/** 파일 이름에 쓸 수 없는 문자를 바꾼다 */
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 60);
const pad = (n: number) => String(n).padStart(2, "0");

export function ymd(d: Date) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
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
    "국문 번역 (기계 초벌)",
    ...c.translation.map((t, k) => `#${c.original[k]?.paraId}\n${t}`),
    "",
    `쟁점 관련성: ${c.relevance}`,
    `불일치·추가 확인: ${c.limits}`,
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

export type ExhibitProblem = { exhibit: Exhibit; reason: "missing" | "mismatch" };

export async function buildExhibitZip(
  items: readonly PackageItem[],
  originals: Readonly<Record<string, Blob>>,
  when = new Date(),
  numbering = DEFAULT_EXHIBIT_NUMBERING,
) {
  if (checkExhibitNumbering(items, numbering)) return { status: "invalid-numbering" as const };
  const exhibits = numberExhibits(items, numbering);
  if (!exhibits.length) return { status: "empty" as const };
  const problems: ExhibitProblem[] = exhibits
    .filter(exhibit => !originals[exhibit.digest])
    .map(exhibit => ({ exhibit, reason: "missing" }));
  const entries: ZipEntry[] = [];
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
    const prefix = `${label}_${safe(title)}`;
    const sourceFile = `${prefix}_원문.${kind}`;
    const excerptFile = `${prefix}_발췌·번역.txt`;
    entries.push(
      { name: sourceFile, data: new Uint8Array(bytes) },
      { name: excerptFile, data: "\uFEFF" + [label, ...exhibit.items.map((item, index) => block(item, index + 1))].join("\n\n") },
    );
    manifest.push(`${label} | ${title}\n원문 파일: ${sourceFile}\n발췌·번역: ${excerptFile}\nSHA-256: ${digest}`);
  }
  if (problems.length) return { status: "blocked" as const, problems };
  entries.unshift({ name: "00_갑호증_목록.txt", data: "\uFEFF" + manifest.join("\n\n") + "\n" });
  return { status: "download" as const, blob: createZip(entries, when), filename: `COI_갑호증_${ymd(when)}.zip` };
}

export type EvidencePurposeEdits = Readonly<Record<string, string>>;

export function buildEvidenceStatementRows(items: readonly PackageItem[], edits: EvidencePurposeEdits, numbering = DEFAULT_EXHIBIT_NUMBERING) {
  return numberExhibits(items, numbering).map(({ digest, label, title, items: evidence }) => {
    const issues = new Map<string, { key: string; purpose: string; context: string; limits: string }[]>();
    for (const { card, issueLabel, judgment } of evidence) {
      const key = JSON.stringify([digest, card.issueId, card.paraIds]);
      const entries = issues.get(issueLabel) ?? [];
      entries.push({
        key,
        purpose: edits[key] ?? card.relevance.trim(),
        context: [locationText(card), judgment && `판정 ${JUDGMENT_LABEL[judgment]}`,
          card.assessment.stance === "limits" && "불리·한정 근거"].filter(Boolean).join(" · "),
        limits: card.limits.trim(),
      });
      issues.set(issueLabel, entries);
    }
    return { digest, label, title, issues: [...issues].map(([issueLabel, entries]) => ({ issueLabel, entries })) };
  });
}

export type EvidenceStatementRows = ReturnType<typeof buildEvidenceStatementRows>;

function htmlText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function buildEvidenceStatement(
  items: readonly PackageItem[],
  edits: EvidencePurposeEdits,
  when = new Date(),
  numbering = DEFAULT_EXHIBIT_NUMBERING,
) {
  if (checkExhibitNumbering(items, numbering)) return { status: "invalid-numbering" as const };
  const rows = buildEvidenceStatementRows(items, edits, numbering);
  if (!rows.length) return { status: "empty" as const };
  if (rows.some(row => row.issues.some(issue => issue.entries.some(entry => !entry.purpose.trim())))) {
    return { status: "incomplete" as const };
  }
  const body = rows.map(row => `<tr><th scope="row">${htmlText(row.label)}</th><td>${htmlText(row.title)}</td><td>${
    row.issues.map(issue => `<section><h2>${htmlText(issue.issueLabel)}</h2><ul>${
      issue.entries.map(entry => `<li><p>${htmlText(entry.purpose.trim())}</p><p class="context">${htmlText(entry.context)}</p>${
        entry.limits ? `<p class="context">한계: ${htmlText(entry.limits)}</p>` : ""
      }</li>`).join("")
    }</ul></section>`).join("")
  }</td></tr>`).join("\n");
  const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>증거설명서 초안</title>
<style>
body { margin: 2rem auto; max-width: 58rem; padding: 0 1rem; font: 1rem/1.55 system-ui, sans-serif; color: #202124; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #999; padding: .65rem; vertical-align: top; text-align: left; overflow-wrap: anywhere; }
thead { background: #f3f4f6; }
tbody th { width: 6.5em; }
tbody td:nth-child(2) { width: 24%; }
h2, p { font-size: inherit; margin: 0 0 .3em; white-space: pre-wrap; }
ul { margin: .2em 0 .65em; padding-inline-start: 1.2em; }
li + li { margin-top: .65em; }
.context { color: #4b5563; font-size: .9em; }
@media print { body { max-width: none; } thead { display: table-header-group; } }
</style>
</head>
<body>
<h1>증거설명서 초안</h1>
<p>변호사 검토용</p>
<table>
<thead><tr><th scope="col">호증번호</th><th scope="col">문서 제목</th><th scope="col">입증취지</th></tr></thead>
<tbody>
${body}
</tbody>
</table>
</body>
</html>
`;
  return {
    status: "download" as const,
    blob: new Blob([html], { type: "text/html;charset=utf-8" }),
    filename: `COI_증거설명서_초안_${ymd(when)}.html`,
  };
}
