/**
 * POST /api/research — 비식별된 쟁점·조건으로 COI 조사를 실행하고 진행 상황을 NDJSON으로 흘려보낸다(2.I5).
 *
 * - 서버는 사건 원본을 받지 않는다: 개인정보 후보가 남아 있으면 400, 외부로 보내지 않는다.
 * - 조사 내용·키를 로그로 남기지 않는다. 오류는 일반 코드로만 응답한다.
 * - 한 요청 안에서 끝낸다(maxDuration). 시간 예산을 넘기면 새 문서를 시작하지 않고 그때까지의 카드로 마친다.
 */
import { clientKey, createRateLimiter, fail, sameOrigin } from "@/lib/apiGuard";
import { requireAccess } from "@/lib/access/server";
import { archiveDocument, corpusCandidates, corpusConfig } from "@/lib/research/corpus";
import { llmConfigFromEnv } from "@/lib/research/openai";
import { DEFAULT_OPTIONS, runResearch } from "@/lib/research/pipeline";
import { MAX_BODY_BYTES, hasPiiInInput, parseResearchRequest } from "@/lib/research/researchApi";
import type { ResearchEvent } from "@/lib/research/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/**
 * 플랫폼 함수 최대 실행 시간(초) — Vercel Pro의 상한. 파이프라인 시간 예산은 마무리(중복 정리·저장)를 위해 이보다 짧게 잡는다.
 * 300초/270초일 때는 찾은 문서의 절반 이상을 시간 때문에 못 읽는 조사가 대부분이었다(2026-11-24 저장 조사 5건 중 4건이 예산을 다 씀,
 * 조사당 최대 31건 누락). 변호사 PRD의 목표는 쟁점당 15분 이내다.
 */
export const maxDuration = 800;
const BUDGET_MS = 720_000;

// 조사는 비용이 크다: IP당 1시간 6회 (메모리 방식 — 한계는 lib/apiGuard.ts 주석 참고)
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
  const send = (event: ResearchEvent) => {
    if (event.type === "error") errorSent = true;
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
  const archives: Promise<number>[] = [];
  void (async () => {
    const heartbeat = setInterval(() => { void write(encoder.encode("\n")); }, 15_000);
    try {
      await runResearch({ ...cfg, signal }, input, send, {
        ...DEFAULT_OPTIONS, deadline, preserveOriginal,
        corpusCandidates: corpus?.search ? (vectors, country) => corpusCandidates(vectors, country, corpus) : undefined,
        archiveDocument: corpus
          ? (doc, vectors, ranked, country) => { archives.push(archiveDocument(doc, vectors, ranked, country, corpus).catch(() => 0)); }
          : undefined,
      });
    } catch {
      if (!errorSent) void send({ type: "error", code: "research_failed", message: "조사 중 오류가 났어요. 잠시 후 다시 시도해 주세요." });
      void send({ type: "done", cards: 0, docs: 0, elapsedMs: 0, keptIds: [] });
    } finally {
      // 문서 창고 저장이 끝나길 잠시 기다린다 — 결과는 이미 다 보냈고, 함수 제한 시간 안에서만 기다린다
      const wait = Math.min(15_000, deadline + 20_000 - Date.now());
      if (archives.length > 0 && wait > 0) {
        await Promise.race([Promise.allSettled(archives), new Promise((resolve) => setTimeout(resolve, wait))]);
      }
      clearInterval(heartbeat);
      await writer.close().catch(() => {});
    }
  })();

  return new Response(stream.readable, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
