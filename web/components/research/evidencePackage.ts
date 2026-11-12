import { createZip, type ZipEntry } from "@/lib/zip";
import type { Evidence } from "./mockEvidence";

/** 파일 이름에 쓸 수 없는 문자를 바꾼다 */
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, " ").trim();
const pad = (n: number) => String(n).padStart(2, "0");

function ymd(d: Date) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

function block(ev: Evidence, no: number) {
  return [
    `[${no}] ${ev.doc} · p.${ev.page}`,
    `일치도(에이전트 판단): ${ev.match}%`,
    "",
    "원문",
    ev.en,
    "",
    "번역",
    ev.ko,
  ].join("\n");
}

/**
 * 채택한 근거 문단을 ZIP 하나로 묶는다.
 * - 00_채택_근거_목록.txt : 전체 목록 (조사 쟁점 포함)
 * - 01_출처_p쪽.txt …      : 문단마다 한 파일
 */
export function buildEvidenceZip(adopted: Evidence[], issues: string[], when = new Date()) {
  const BOM = "﻿"; // 메모장 등에서 한글이 깨지지 않게
  const header = [
    "COI 근거 문단 — 채택 목록",
    `만든 날: ${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`,
    `채택한 문단: ${adopted.length}개`,
    "",
    "조사 쟁점",
    ...(issues.length ? issues.map((it, i) => `  ${i + 1}. ${it}`) : ["  (따로 정한 쟁점 없음)"]),
    "",
    "─".repeat(40),
    "",
  ].join("\n");

  const entries: ZipEntry[] = [
    { name: "00_채택_근거_목록.txt", data: BOM + header + adopted.map((ev, i) => block(ev, i + 1)).join("\n\n" + "─".repeat(40) + "\n\n") + "\n" },
    ...adopted.map((ev, i) => ({
      name: `${pad(i + 1)}_${safe(ev.doc)}_p${ev.page}.txt`,
      data: BOM + block(ev, i + 1) + "\n",
    })),
  ];

  return { blob: createZip(entries, when), filename: `COI_근거문단_${ymd(when)}.zip` };
}
