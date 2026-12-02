/**
 * POST /api/research/annotate — 조사가 끝난 뒤에도 번역·설명이 빈 근거 카드 한 장을 다시 채운다.
 *
 * - 원문 문단은 요청에 담긴 것을 그대로 쓰고 응답에 싣지 않는다: 화면의 카드 원문은 바뀌지 않는다.
 * - 조사 때와 같은 검사(문단 수 일치·자리표시자 금지)를 통과한 항목만 돌려준다. 하나도 못 채우면 502.
 * - 쟁점 문장은 비식별된 값만 받는다(개인정보 후보가 남으면 400). 내용을 로그로 남기지 않는다.
 */
import { clientKey, createRateLimiter, fail, sameOrigin } from "@/lib/server/apiGuard";
import { requireAccess } from "@/lib/access/server";
import { MAX_ANNOTATE_BYTES, parseAnnotateRequest, type AnnotatePatch } from "@/lib/research/annotateApi";
import { llmConfigFromEnv } from "@/lib/research/openai";
import { repairAnnotations } from "@/lib/research/select";
import type { EvidenceCard } from "@/lib/research/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// 카드 한 장씩 누르는 요청: IP당 10분 40회 (메모리 방식 — 한계는 lib/server/apiGuard.ts 주석 참고)
const rateLimited = createRateLimiter(10 * 60 * 1000, 40);

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return fail(403, "forbidden");
  const denied = await requireAccess(request);
  if (denied) return denied;
  const cfg = llmConfigFromEnv();
  if (!cfg) return fail(503, "llm_unavailable");

  if (Number(request.headers.get("content-length") ?? 0) > MAX_ANNOTATE_BYTES) return fail(413, "too_large");
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_ANNOTATE_BYTES) return fail(413, "too_large");
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, "invalid_json");
  }
  const input = parseAnnotateRequest(body);
  if (!input) return fail(400, "invalid_request");
  if (rateLimited(clientKey(request), Date.now())) return fail(429, "rate_limited");

  const pending = input.card.annotationReview;
  // repairAnnotations는 원문·쟁점·pending만 읽는다. 나머지 칸은 쓰지 않으므로 비워 둔다
  const card = {
    id: input.card.id, issueId: input.card.issueId, annotationReview: pending,
    original: input.card.original.map(para => ({ ...para, page: null, pageEnd: null, fragment: false })),
    translation: [], relevance: "", limits: "",
  } as unknown as EvidenceCard;
  let filled: EvidenceCard | undefined;
  try {
    [filled] = await repairAnnotations({ ...cfg, signal: request.signal }, [card], [{ issueId: card.issueId, englishIssue: input.issue }]);
  } catch {
    return fail(502, "annotation_failed");
  }
  if (!filled) return fail(502, "annotation_failed");

  const review = filled.annotationReview;
  const patch: AnnotatePatch = {
    ...(pending.translation && !review?.translation && { translation: filled.translation, highlight: filled.highlight }),
    ...(pending.notes && !review?.notes && { relevance: filled.relevance, limits: filled.limits, purpose: filled.purpose }),
    annotationReview: review,
  };
  return Response.json({ annotations: patch }, { headers: { "Cache-Control": "no-store" } });
}
