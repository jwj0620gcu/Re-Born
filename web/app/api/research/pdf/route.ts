/**
 * POST /api/research/pdf — 수집한 웹페이지 원문(HTML)을 제출용 PDF 사본으로 만든다.
 *
 * 받는 것은 공개 COI 문서의 HTML과 거기서 잘라낸 발췌문뿐이다(사건 정보 없음). 내용·주소를 로그로 남기지 않는다.
 * 응답: { pdf(base64), pages, missing } — missing은 사본에서 찾지 못한 발췌문 번호.
 */
import { clientKey, createRateLimiter, fail, sameOrigin } from "@/lib/server/apiGuard";
import { requireAccess } from "@/lib/access/server";
import { MAX_HTML_BYTES, renderPdfCopy } from "@/lib/research/pdfCopy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const rateLimited = createRateLimiter(60 * 60 * 1000, 120);
const MAX_EXCERPTS = 60;

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return fail(403, "forbidden");
  const denied = await requireAccess(request);
  if (denied) return denied;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_HTML_BYTES + 512 * 1024) return fail(413, "too_large");
  if (rateLimited(clientKey(request), Date.now())) return fail(429, "rate_limited");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail(400, "invalid_request");
  }
  const file = form.get("file");
  const url = form.get("url");
  const sha256 = form.get("sha256");
  const accessedAt = form.get("accessedAt");
  if (!(file instanceof Blob) || typeof url !== "string" || typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) return fail(400, "invalid_request");
  if (file.size === 0 || file.size > MAX_HTML_BYTES) return fail(413, "too_large");
  let excerpts: string[] = [];
  try {
    const parsed: unknown = JSON.parse(String(form.get("excerpts") ?? "[]"));
    if (!Array.isArray(parsed) || parsed.length > MAX_EXCERPTS || !parsed.every(item => typeof item === "string")) return fail(400, "invalid_request");
    excerpts = parsed;
  } catch {
    return fail(400, "invalid_request");
  }
  const result = await renderPdfCopy({
    html: new Uint8Array(await file.arrayBuffer()), url, sha256, excerpts,
    accessedAt: typeof accessedAt === "string" ? accessedAt.slice(0, 40) : undefined,
  });
  if (!result.ok) return fail(result.reason === "no_browser" ? 503 : result.reason === "bad_url" ? 400 : 502, `pdf_${result.reason}`);
  return Response.json({ pdf: Buffer.from(result.pdf).toString("base64"), pages: result.pages, missing: result.missing });
}
