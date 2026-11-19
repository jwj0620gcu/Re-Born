import { afterEach, expect, it, vi } from "vitest";
import { researchCollector } from "../collector";
import { sha256 } from "../fetchDoc";

const endpoint = "https://collector.example/api/collect";
const direct = "https://www.unhcr.org/uk/sites/uk/files/legacy-pdf/3f28d5cd4.pdf";
const archive = "https://digitallibrary.un.org/record/752983/files/4f33c8d92.pdf";
const bytes = new TextEncoder().encode("%PDF-1.4 public fixture");

afterEach(() => vi.unstubAllGlobals());

function pdf(url: string, digest = sha256(bytes)) {
  return new Response(bytes, {
    headers: { "Content-Type": "application/pdf", "X-Coi-Final-Url": url, "X-Coi-Sha256": digest },
  });
}

it("차단 응답을 근거로 사용하지 않고 등록된 공식 게재본의 원본 해시를 확인한다", async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ reason: "challenge" }, { status: 422 }))
    .mockResolvedValueOnce(pdf(archive));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  const result = await collect(direct + "?unverified=value#fragment", false);
  expect(result).toMatchObject({ ok: true, finalUrl: archive, sha256: sha256(bytes), collectionMethod: "scrapling_http", publicCopy: true });
  expect(request.mock.calls.map(([url, opts]) => [url, opts?.body])).toEqual([
    [endpoint, JSON.stringify({ url: direct })],
    [endpoint, JSON.stringify({ url: archive })],
  ]);
});

it("발견 전용 출처를 요청하지 않고 약관 미확인 출처당 한 문서만 시도한다", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ reason: "http_403" }, { status: 422 }));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  expect(await collect("https://www.refworld.org/document", true)).toMatchObject({ ok: false });
  expect(await collect("https://www.uscirf.gov/first.pdf", true)).toMatchObject({ ok: false });
  expect(await collect("https://uscirf.gov/second.pdf", true)).toMatchObject({ ok: false });
  expect(request).toHaveBeenCalledTimes(1);
});

it("응답의 해시 또는 최종 호스트가 다르면 추출로 넘기지 않는다", async () => {
  const target = "https://www.gov.uk/public-report";
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(target, "wrong")).mockResolvedValueOnce(pdf(archive));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  expect(await collect(target, true)).toMatchObject({ ok: false, reason: expect.stringContaining("해시") });
  expect(await collect(target, true)).toMatchObject({ ok: false, reason: expect.stringContaining("최종 URL") });
});
