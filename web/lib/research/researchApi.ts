/**
 * /api/research 요청 형식·검증과 NDJSON 스트림 해석 (서버·브라우저 공용).
 * 서버는 비식별된 값만 받는다: 개인정보 후보가 남아 있으면 거절한다.
 */
import { hasUnmaskedPii } from "@/lib/deid";
import type { ResearchEvent, ResearchInput } from "./types";

export const RESEARCH_ENDPOINT = "/api/research";
export const MAX_ISSUES = 6;
export const MAX_ISSUE_TEXT = 500;
export const MAX_FIELD_TEXT = 100;
export const MAX_BODY_BYTES = 16 * 1024;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const optText = (v: unknown): string | null | undefined => {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (s.length > MAX_FIELD_TEXT) return undefined;
  return s || null;
};

export function parseResearchRequest(v: unknown): ResearchInput | null {
  if (!isRecord(v) || !Array.isArray(v.issues)) return null;
  if (v.issues.length === 0 || v.issues.length > MAX_ISSUES) return null;
  const issues: ResearchInput["issues"] = [];
  const ids = new Set<string>();
  for (const it of v.issues) {
    if (!isRecord(it) || typeof it.id !== "string" || typeof it.text !== "string") return null;
    const id = it.id.trim();
    const text = it.text.trim();
    if (!/^[A-Za-z0-9_-]{1,8}$/.test(id) || ids.has(id) || !text || text.length > MAX_ISSUE_TEXT) return null;
    ids.add(id);
    issues.push({ id, text });
  }
  const country = optText(v.country);
  const region = optText(v.region);
  const period = optText(v.period);
  if (country === undefined || region === undefined || period === undefined) return null;
  if (!country) return null; // 국가 없이는 COI를 찾을 수 없다
  if (period !== null && !/^(?:19|20)\d{2}(?:\s*[~\-–]\s*(?:19|20)\d{2})?$/.test(period)) return null; // 연 단위만
  return { issues, country, region, period };
}

/** 외부(OpenAI·웹)로 나가는 문자열에 개인정보 후보가 남았는가 */
export function hasPiiInInput(input: ResearchInput): boolean {
  return [...input.issues.map((i) => i.text), input.country ?? "", input.region ?? ""].some(hasUnmaskedPii);
}

/** NDJSON 조각을 줄 단위로 끊어 이벤트로. 남은(아직 줄바꿈이 안 온) 부분을 돌려준다. */
export function parseNdjsonChunk(buffer: string): { events: ResearchEvent[]; rest: string } {
  const lines = buffer.split("\n");
  const rest = lines.pop() ?? "";
  const events: ResearchEvent[] = [];
  for (const line of lines) {
    const s = line.trim();
    if (!s) continue;
    try {
      const v: unknown = JSON.parse(s);
      if (isRecord(v) && typeof v.type === "string") events.push(v as unknown as ResearchEvent);
    } catch {
      // 깨진 줄은 버린다
    }
  }
  return { events, rest };
}
