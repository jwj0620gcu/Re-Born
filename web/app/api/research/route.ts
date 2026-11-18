/**
 * POST /api/research — 비식별된 쟁점·조건으로 COI 조사를 실행하고 진행 상황을 NDJSON으로 흘려보낸다(2.I5).
 *
 * - 서버는 원문을 받지 않는다: 개인정보 후보가 남아 있으면 400, 외부로 보내지 않는다.
 * - 조사 내용·키를 로그로 남기지 않는다. 오류는 일반 코드로만 응답한다.
 * - 한 요청 안에서 끝낸다(maxDuration). 시간 예산을 넘기면 새 문서를 시작하지 않고 그때까지의 카드로 마친다.
 */
import { clientKey, createRateLimiter, fail, sameOrigin } from "@/lib/apiGuard";
import { llmConfigFromEnv } from "@/lib/research/openai";
import { DEFAULT_OPTIONS, runResearch } from "@/lib/research/pipeline";
import { MAX_BODY_BYTES, hasPiiInInput, parseResearchRequest } from "@/lib/research/researchApi";
import type { ResearchEvent } from "@/lib/research/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** 플랫폼 함수 최대 실행 시간(초). 파이프라인 시간 예산은 이보다 짧게 잡는다. */
export const maxDuration = 300;
const BUDGET_MS = 270_000;

// 조사는 비용이 크다: IP당 1시간 6회 (메모리 방식 — 한계는 lib/apiGuard.ts 주석 참고)
const rateLimited = createRateLimiter(60 * 60 * 1000, 6);

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return fail(403, "forbidden");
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
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let errorSent = false;
      const send = (e: ResearchEvent) => {
        if (e.type === "error") errorSent = true;
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        } catch {
          closed = true; // 브라우저가 연결을 끊음
        }
      };
      // 프록시가 유휴 연결을 끊지 않게 15초마다 빈 줄
      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode("\n"));
        } catch {
          closed = true;
        }
      }, 15_000);
      try {
        // 브라우저가 연결을 끊으면(화면 이탈) 진행 중인 호출까지 멈춘다
        await runResearch({ ...cfg, signal: request.signal }, input, send, { ...DEFAULT_OPTIONS, deadline });
      } catch {
        // 내용은 남기지 않는다. 파이프라인이 구체적인 오류를 이미 보냈으면 그것을 둔다
        if (!errorSent) send({ type: "error", code: "research_failed", message: "조사 중 오류가 났어요. 잠시 후 다시 시도해 주세요." });
        send({ type: "done", cards: 0, docs: 0, elapsedMs: 0, keptIds: [] });
      } finally {
        clearInterval(heartbeat);
        if (!closed) controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
