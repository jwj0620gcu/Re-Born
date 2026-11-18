import { createZip, type ZipEntry } from "@/lib/zip";
import type { EvidenceCard } from "@/lib/research/types";
import { JUDGMENT_LABEL, locationText, type Judgment } from "./EvidenceCard";

/** 파일 이름에 쓸 수 없는 문자를 바꾼다 */
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 60);
const pad = (n: number) => String(n).padStart(2, "0");

function ymd(d: Date) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

export interface PackageItem {
  card: EvidenceCard;
  /** 화면에 보이는 쟁점 번호·문장 (마스킹본) */
  issueLabel: string;
  judgment: Judgment | null;
}

function block({ card: c, issueLabel, judgment }: PackageItem, no: number) {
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
    `변호사 판정: ${judgment ? JUDGMENT_LABEL[judgment] : "미판정"}`,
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
