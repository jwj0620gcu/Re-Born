/**
 * 조사 기록 (서버 전용): 조사 한 번의 AI 사용량 요약과, 근거 카드에 들어간 번역문.
 *
 * 무엇이 비용을 쓰는지(선별·번역·추론·중복 요청)와 같은 문단이 사건 사이에 얼마나 다시 번역되는지를
 * 숫자로 보기 위한 기록이다. 조사 동작은 바꾸지 않는다. 사건 내용(쟁점 문장)은 남기지 않는다.
 */
import { archivable, rpc, type StoreConfig } from "./corpus";
import type { UsageEvent } from "./openai";
import type { EvidenceCard } from "./types";

export interface UsageTotals {
  calls: number;
  failed: number;
  hedged: number;
  input: number;
  cached: number;
  output: number;
  reasoning: number;
  webSearches: number;
  ms: number;
}

const zero = (): UsageTotals => ({ calls: 0, failed: 0, hedged: 0, input: 0, cached: 0, output: 0, reasoning: 0, webSearches: 0, ms: 0 });

function add(into: UsageTotals, e: UsageEvent): void {
  into.calls += 1;
  if (e.failed) into.failed += 1;
  if (e.hedged) into.hedged += 1;
  into.input += e.input;
  into.cached += e.cached;
  into.output += e.output;
  into.reasoning += e.reasoning;
  into.webSearches += e.webSearches;
  into.ms += e.ms;
}

/** 조사 한 번 동안의 AI 호출 사용량을 종류별로 모은다 */
export function createUsageMeter() {
  const total = zero();
  const byKind: Record<string, UsageTotals> = {};
  return {
    record(event: UsageEvent): void {
      add(total, event);
      add((byKind[event.kind] ??= zero()), event);
    },
    summary: () => ({ total, byKind }),
  };
}

export interface UsageRow {
  orgId: string | null;
  isOperator: boolean;
  country: string | null;
  issues: number;
  docs: number;
  cards: number;
  elapsedMs: number;
  status: "done" | "error" | "cancelled";
  total: UsageTotals;
  byKind: Record<string, UsageTotals>;
}

export async function saveUsage(cfg: StoreConfig, row: UsageRow, signal: AbortSignal = AbortSignal.timeout(10_000)): Promise<void> {
  await rpc(cfg, "log_research_usage", {
    row: {
      org_id: row.orgId, is_operator: row.isOperator, country: row.country, issues: row.issues, docs: row.docs, cards: row.cards,
      elapsed_ms: row.elapsedMs, status: row.status, total: row.total, by_kind: row.byKind,
    },
  }, signal);
}

export interface TranslationRow {
  sha256: string;
  para_id: number;
  translation: string;
}

/** 카드들의 문단 번역을 (문서 해시, 문단 번호)로 모은다. 같은 문단이 여러 카드에 있으면 한 번만, 발견 전용 출처는 뺀다 */
export function translationRows(cards: readonly EvidenceCard[]): TranslationRow[] {
  const rows = new Map<string, TranslationRow>();
  for (const card of cards) {
    if (card.translation.length !== card.original.length || !archivable(card.finalUrl, "translation")) continue;
    card.original.forEach((paragraph, i) => {
      const translation = card.translation[i]?.trim();
      const key = `${card.sha256}:${paragraph.paraId}`;
      if (translation && !rows.has(key)) rows.set(key, { sha256: card.sha256, para_id: paragraph.paraId, translation });
    });
  }
  return [...rows.values()];
}

/** 번역문을 저장한다. 이미 있는 문단은 다시 번역된 횟수만 올린다. { added, repeated }를 돌려준다 */
export async function saveTranslations(
  cfg: StoreConfig,
  cards: readonly EvidenceCard[],
  model: string,
  promptVersion: string,
  signal: AbortSignal = AbortSignal.timeout(15_000),
): Promise<{ added: number; repeated: number }> {
  const rows = translationRows(cards);
  if (rows.length === 0) return { added: 0, repeated: 0 };
  const result = await rpc(cfg, "save_coi_translations", { model, prompt_version: promptVersion, rows }, signal);
  const r = (typeof result === "object" && result !== null ? result : {}) as Record<string, unknown>;
  return { added: typeof r.added === "number" ? r.added : 0, repeated: typeof r.repeated === "number" ? r.repeated : 0 };
}
