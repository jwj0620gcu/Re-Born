/**
 * 사건과 조사 결과 저장 (브라우저 → Supabase). 기관 구성원으로 들어온 경우에만 쓴다.
 *
 * 저장하는 것: 확정 쟁점(가려진 것) · 조사 조건 · 찾은 문서 목록 · 근거 카드 · 채택 여부 · 제출 정보 보완값 ·
 *              조사에서 받은 근거의 원문 파일(공개 COI 문서 — 나중에 채택해도 제출 서류에 넣을 수 있게 전부).
 * 저장하지 않는 것: 올린 사건 자료 · 가리기 전 텍스트 · 가림 설정 · 인터뷰 대화.
 * 접근은 DB의 행 단위 규칙이 같은 기관 구성원으로 제한한다.
 */
import { getSupabase } from "@/lib/access/client";
import type { ExhibitNumbering } from "@/components/research/evidencePackage";
import type { SubmissionCorrection } from "@/lib/research/submissionMetadata";
import type { DocRow, EvidenceCard } from "@/lib/research/types";

export interface CaseConditionsInput {
  country: string | null;
  region: string | null;
  period: string | null;
}

export interface CaseSummary {
  id: string;
  title: string;
  country: string | null;
  updatedAt: string;
}

export interface Review {
  corrections: Record<string, SubmissionCorrection>;
  numbering: ExhibitNumbering | null;
}

export interface StoredRun {
  caseId: string;
  runId: string;
  issues: string[];
  conditions: CaseConditionsInput;
  status: "done" | "stopped" | "error";
  docs: DocRow[];
  cards: EvidenceCard[];
  /** 채택한 카드 id */
  adoptedCardIds: string[];
  error: { code: string; message: string } | null;
  elapsedMs: number | null;
  review: Review;
}

const ORIGINALS = "case-originals";
export const MAX_TITLE = 120;

/** 목록에 보일 제목: 국가 + 첫 쟁점. 조사에 보낸(가려진) 값으로만 만든다 */
export function caseTitle(issues: readonly string[], conditions: CaseConditionsInput): string {
  const first = (issues[0] ?? "").replace(/\s+/g, " ").trim();
  const title = [conditions.country, first].filter(Boolean).join(" · ") || "제목 없는 사건";
  return title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title;
}

const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

function parseConditions(v: unknown): CaseConditionsInput {
  const o = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  return { country: text(o.country), region: text(o.region), period: text(o.period) };
}

function parseReview(v: unknown): Review {
  const o = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  const corrections = (typeof o.corrections === "object" && o.corrections !== null ? o.corrections : {}) as Review["corrections"];
  const n = o.numbering as Partial<ExhibitNumbering> | null | undefined;
  const numbering = n && typeof n.start === "string" && typeof n.overrides === "object" && n.overrides !== null
    ? { start: n.start, overrides: n.overrides as ExhibitNumbering["overrides"] }
    : null;
  return { corrections, numbering };
}

const CASES_PER_PAGE = 30;

export interface CasePage {
  cases: CaseSummary[];
  nextOffset: number | null;
}

/** 기관의 실제 저장된 결과를 최근 검토한 순서로 읽는다. */
export async function listCases(orgId: string, offset = 0): Promise<CasePage> {
  const { data, error } = await getSupabase()
    .from("cases")
    .select("id, title, conditions, updated_at, research_runs!inner()")
    .eq("org_id", orgId)
    .order("updated_at", { ascending: false })
    .order("id")
    .range(offset, offset + CASES_PER_PAGE);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  return {
    cases: rows.slice(0, CASES_PER_PAGE).map((row) => ({
      id: row.id as string,
      title: row.title as string,
      country: parseConditions(row.conditions).country,
      updatedAt: row.updated_at as string,
    })),
    nextOffset: rows.length > CASES_PER_PAGE ? offset + CASES_PER_PAGE : null,
  };
}

/** 사건을 만들고 id를 돌려준다 */
export async function createCase(orgId: string, issues: readonly string[], conditions: CaseConditionsInput): Promise<string> {
  const { data, error } = await getSupabase()
    .from("cases")
    .insert({ org_id: orgId, title: caseTitle(issues, conditions), issues, conditions })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

export interface RunToSave {
  status: StoredRun["status"];
  docs: readonly DocRow[];
  cards: readonly EvidenceCard[];
  adoptedCardIds: ReadonlySet<string>;
  error: StoredRun["error"];
  elapsedMs: number | null;
  review: Review;
}

/** 끝난 조사 한 번을 새 실행으로 저장하고 실행 id를 돌려준다 */
export async function saveRun(orgId: string, caseId: string, run: RunToSave): Promise<string> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("research_runs")
    .insert({ case_id: caseId, org_id: orgId, status: run.status, docs: run.docs, error: run.error, elapsed_ms: run.elapsedMs, review: run.review })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const runId = data.id as string;
  if (run.cards.length > 0) {
    const rows = run.cards.map((card, position) => ({
      run_id: runId,
      case_id: caseId,
      org_id: orgId,
      card_id: card.id,
      issue_id: card.issueId,
      sha256: card.sha256,
      position,
      card,
      adopted: run.adoptedCardIds.has(card.id),
    }));
    const { error: cardError } = await supabase.from("evidence_cards").insert(rows);
    if (cardError) {
      // 카드 없는 실행이 남지 않게 되돌린다
      await supabase.from("research_runs").delete().eq("id", runId);
      throw new Error(cardError.message);
    }
  }
  return runId;
}

/** 조사 뒤 번역·설명을 다시 채운 카드 한 장을 저장된 실행에 반영한다 */
export async function saveCard(runId: string, card: EvidenceCard): Promise<void> {
  const { error } = await getSupabase().from("evidence_cards").update({ card }).eq("run_id", runId).eq("card_id", card.id);
  if (error) throw new Error(error.message);
}

/** 채택 여부와 제출 정보 보완값을 저장한다 */
export async function saveReview(runId: string, adoptedCardIds: ReadonlySet<string>, review: Review): Promise<void> {
  const supabase = getSupabase();
  const ids = [...adoptedCardIds];
  const results = await Promise.all([
    supabase.from("research_runs").update({ review }).eq("id", runId),
    ids.length > 0
      ? supabase.from("evidence_cards").update({ adopted: false }).eq("run_id", runId).eq("adopted", true).not("card_id", "in", `(${ids.map((id) => JSON.stringify(id)).join(",")})`)
      : supabase.from("evidence_cards").update({ adopted: false }).eq("run_id", runId).eq("adopted", true),
    ids.length > 0
      ? supabase.from("evidence_cards").update({ adopted: true }).eq("run_id", runId).eq("adopted", false).in("card_id", ids)
      : Promise.resolve({ error: null }),
  ]);
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
}

/** 사건의 가장 최근 조사 결과를 불러온다. 조사 결과가 없으면 null */
export async function loadLatestRun(caseId: string): Promise<StoredRun | null> {
  const supabase = getSupabase();
  const { data: found, error } = await supabase.from("cases").select("id, issues, conditions").eq("id", caseId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!found) return null;
  const { data: run, error: runError } = await supabase
    .from("research_runs")
    .select("id, status, docs, error, elapsed_ms, review")
    .eq("case_id", caseId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (runError) throw new Error(runError.message);
  if (!run) return null;
  const { data: cards, error: cardError } = await supabase
    .from("evidence_cards")
    .select("card, adopted")
    .eq("run_id", run.id)
    .order("position");
  if (cardError) throw new Error(cardError.message);
  const rows = cards ?? [];
  return {
    caseId,
    runId: run.id as string,
    issues: Array.isArray(found.issues) ? (found.issues as unknown[]).filter((v): v is string => typeof v === "string") : [],
    conditions: parseConditions(found.conditions),
    status: run.status as StoredRun["status"],
    docs: (run.docs ?? []) as DocRow[],
    cards: rows.map((row) => row.card as EvidenceCard),
    adoptedCardIds: rows.filter((row) => row.adopted).map((row) => (row.card as EvidenceCard).id),
    error: (run.error ?? null) as StoredRun["error"],
    elapsedMs: (run.elapsed_ms ?? null) as number | null,
    review: parseReview(run.review),
  };
}

/** 사건과 그 조사 결과를 지운다 (원문 파일은 다른 사건이 같이 쓸 수 있어 남긴다) */
export async function deleteCase(caseId: string): Promise<void> {
  const { error } = await getSupabase().from("cases").delete().eq("id", caseId);
  if (error) throw new Error(error.message);
}

const originalPath = (orgId: string, sha256: string) => `${orgId}/${sha256}`;

async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 근거의 원문을 기관 보관소에 올린다. 이미 있으면 그대로 둔다 */
export async function uploadOriginal(orgId: string, sha256: string, blob: Blob): Promise<void> {
  const { error } = await getSupabase().storage.from(ORIGINALS).upload(originalPath(orgId, sha256), blob, {
    contentType: blob.type || "application/octet-stream",
    upsert: false,
  });
  // 같은 원문이 이미 올라가 있으면(409) 성공으로 본다
  if (error && !/exist|duplicate|409/i.test(error.message)) throw new Error(error.message);
}

/** 보관한 원문을 받는다. 받은 파일의 해시가 다르면 쓰지 않는다(원문 봉인) */
export async function downloadOriginal(orgId: string, sha256: string): Promise<Blob | null> {
  const { data, error } = await getSupabase().storage.from(ORIGINALS).download(originalPath(orgId, sha256));
  if (error || !data) return null;
  return (await sha256Hex(data)) === sha256 ? data : null;
}
