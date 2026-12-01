/**
 * POST /api/research — 비식별된 쟁점·조건으로 COI 조사를 실행하고 진행 상황을 NDJSON으로 흘려보낸다(2.I5).
 *
 * - 서버는 사건 원본을 받지 않는다: 개인정보 후보가 남아 있으면 400, 외부로 보내지 않는다.
 * - 조사 내용·키를 로그로 남기지 않는다. 오류는 일반 코드로만 응답한다.
 * - 한 요청 안에서 끝낸다(maxDuration). 시간 예산을 넘기면 새 문서를 시작하지 않고 그때까지의 카드로 마친다.
 * - 화면에서 중지하면(연결이 끊기면) 조사도 멈춘다. Vercel은 vercel.json의 supportsCancellation을 켠 경로에만 끊김을 알려 준다.
 */
import { waitUntil } from "@vercel/functions";
import { clientKey, createRateLimiter, fail, sameOrigin } from "@/lib/server/apiGuard";
import { accessOf, requireAccess } from "@/lib/access/server";
import { archiveDocument, corpusCandidates, corpusConfig, corpusPublication } from "@/lib/research/corpus";
import { llmConfigFromEnv } from "@/lib/research/openai";
import { DEFAULT_OPTIONS, runResearch } from "@/lib/research/pipeline";
import { MAX_BODY_BYTES, hasPiiInInput, parseResearchRequest } from "@/lib/research/researchApi";
import { TRANSLATION_PROMPT_VERSION } from "@/lib/research/select";
import type { EvidenceCard, ResearchEvent } from "@/lib/research/types";
import { createUsageMeter, saveTranslations, saveUsage } from "@/lib/research/usageLog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/**
 * 플랫폼 함수 최대 실행 시간(초) — Vercel Pro의 상한. 파이프라인 시간 예산은 마무리(중복 정리·저장)를 위해 이보다 짧게 잡는다.
 * 300초/270초일 때는 찾은 문서의 절반 이상을 시간 때문에 못 읽는 조사가 대부분이었다(2026-11-24 저장 조사 5건 중 4건이 예산을 다 씀,
 * 조사당 최대 31건 누락). 변호사 PRD의 목표는 쟁점당 15분 이내다.
 */
export const maxDuration = 800;
const BUDGET_MS = 720_000;

// 조사는 비용이 크다: IP당 1시간 6회 (메모리 방식 — 한계는 lib/server/apiGuard.ts 주석 참고)
const rateLimited = createRateLimiter(60 * 60 * 1000, 6);

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return fail(403, "forbidden");
  const denied = await requireAccess(request);
  if (denied) return denied;
  const cfg = llmConfigFromEnv();
  if (!cfg) return fail(503, "llm_unavailable");

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return fail(413, "too_large");
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return fail(413, "too_large");
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, "invalid_json");
  }
  const input = parseResearchRequest(body);
  if (!input) return fail(400, "invalid_request");
  if (hasPiiInInput(input)) return fail(400, "unmasked_pii");
  if (rateLimited(clientKey(request), Date.now())) return fail(429, "rate_limited");

  const encoder = new TextEncoder();
  const deadline = Date.now() + BUDGET_MS;
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const writer = stream.writable.getWriter();
  const stop = new AbortController();
  const signal = AbortSignal.any([request.signal, stop.signal]);
  let errorSent = false;
  const write = async (bytes: Uint8Array) => {
    if (signal.aborted) return;
    try {
      await writer.write(bytes);
    } catch {
      stop.abort();
    }
  };
  // 기록용: 보낸 카드와 마지막 결과를 따라 적는다 (조사 뒤 사용량·번역문 저장에 쓴다)
  const sentCards = new Map<string, EvidenceCard>();
  const outcome: { done: Extract<ResearchEvent, { type: "done" }> | null } = { done: null };
  const send = (event: ResearchEvent) => {
    if (event.type === "error") errorSent = true;
    else if (event.type === "card") sentCards.set(event.card.id, event.card);
    else if (event.type === "doc_meta") {
      for (const [id, card] of sentCards) {
        if (card.docId === event.docId && card.sha256 === event.sha256) sentCards.set(id, { ...card, meta: event.meta });
      }
    } else if (event.type === "card_annotations") {
      const card = sentCards.get(event.id);
      if (card && card.sha256 === event.sha256) sentCards.set(event.id, { ...card, ...event.annotations });
    } else if (event.type === "done") outcome.done = event;
    return write(encoder.encode(JSON.stringify(event) + "\n"));
  };
  // 원본은 나눠 보내고, 다음 조각은 클라이언트가 앞 조각을 읽을 때까지 기다린다.
  const preserveOriginal = async (digest: string, bytes: Uint8Array, docSignal: AbortSignal) => {
    const chunkSize = 192 * 1024;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      docSignal.throwIfAborted();
      signal.throwIfAborted();
      const base64 = Buffer.from(bytes.buffer, bytes.byteOffset + offset, Math.min(chunkSize, bytes.length - offset)).toString("base64");
      await send({ type: "original", sha256: digest, offset, total: bytes.length, base64 });
    }
    docSignal.throwIfAborted();
    signal.throwIfAborted();
  };

  const corpus = corpusConfig();
  /** 응답을 다 보낸 뒤에 끝나도 되는 저장 작업 (문서 창고·사용량·번역문) */
  const archives: Promise<unknown>[] = [];
  const meter = createUsageMeter();
  const work = (async () => {
    const heartbeat = setInterval(() => { void write(encoder.encode("\n")); }, 15_000);
    try {
      await runResearch({ ...cfg, signal, onUsage: meter.record }, input, send, {
        ...DEFAULT_OPTIONS, deadline, preserveOriginal,
        corpusCandidates: corpus?.search ? (vectors, country, targetYears) => corpusCandidates(vectors, country, corpus, undefined, targetYears) : undefined,
        publicationForOriginal: corpus ? (sha256, docSignal) => corpusPublication(corpus, sha256, docSignal) : undefined,
        archiveDocument: corpus
          ? (doc, vectors, ranked, country) => { archives.push(archiveDocument(doc, vectors, ranked, country, corpus).catch(() => 0)); }
          : undefined,
      });
    } catch {
      if (!errorSent) void send({ type: "error", code: "research_failed", message: "조사 중 오류가 났어요. 잠시 후 다시 시도해 주세요." });
      void send({ type: "done", cards: 0, docs: 0, elapsedMs: 0, keptIds: [] });
    } finally {
      // 조사가 끝나기 전에 연결이 끊겼는가 (화면에서 중지·탭 닫기). 정상 완료라면 이 시점에 연결이 살아 있다
      const cancelled = signal.aborted;
      if (corpus) {
        // 사용량 요약과 번역문을 남긴다. 쟁점 문장 같은 사건 내용은 넣지 않는다
        const done = outcome.done;
        const kept = done && done.keptIds.length > 0 ? new Set(done.keptIds) : null;
        const cards = [...sentCards.values()].filter((card) => !kept || kept.has(card.id));
        const access = accessOf(request);
        archives.push(saveUsage(corpus, {
          orgId: access?.org?.id ?? null,
          isOperator: access?.isOperator ?? false,
          country: input.country,
          issues: input.issues.length,
          docs: done?.docs ?? 0,
          cards: cards.length,
          elapsedMs: done?.elapsedMs || BUDGET_MS - (deadline - Date.now()),
          status: cancelled || !done ? "cancelled" : errorSent && cards.length === 0 ? "error" : "done",
          ...meter.summary(),
        }).catch(() => undefined));
        archives.push(saveTranslations(corpus, cards, cfg.model, TRANSLATION_PROMPT_VERSION).catch(() => undefined));
      }
      // 저장이 끝나길 잠시 기다린다 — 결과는 이미 다 보냈고, 함수 제한 시간 안에서만 기다린다
      const wait = Math.min(15_000, deadline + 20_000 - Date.now());
      if (archives.length > 0 && wait > 0) {
        await Promise.race([Promise.allSettled(archives), new Promise((resolve) => setTimeout(resolve, wait))]);
      }
      clearInterval(heartbeat);
      await writer.close().catch(() => {});
    }
  })();
  // 연결이 끊기면 플랫폼이 함수를 끝낸다 — 조사를 멈춘 뒤의 마무리 저장(사용량·번역문·창고)이 끝날 때까지 살려 둔다
  waitUntil(work);

  return new Response(stream.readable, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
