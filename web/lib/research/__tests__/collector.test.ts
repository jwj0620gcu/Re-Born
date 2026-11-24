import { afterEach, expect, it, vi } from "vitest";
import { researchCollector } from "../collector";
import { sha256 } from "../fetchDoc";

const endpoint = "https://collector.example/api/collect";
const direct = "https://www.unhcr.org/uk/sites/uk/files/legacy-pdf/3f28d5cd4.pdf";
const archive = "https://digitallibrary.un.org/record/752983/files/4f33c8d92.pdf";
const bytes = new TextEncoder().encode("%PDF-1.4 public fixture");
const uk = "https://www.gov.uk/government/publications/afghanistan-country-policy-and-information-notes/";
const unhcr = "https://www.unhcr.org/media/";
const directAndCopy = [
  [direct, archive],
  [unhcr + "guidelines-international-protection-no-1-gender-related-persecution-within-context-article", archive],
  ["https://www.unhcr.org/uk/media/guidelines-international-protection-no-2-membership-particular-social-group-within-context", archive],
  [unhcr + "guidelines-international-protection-no-4-internal-flight-or-relocation-alternative-within", archive],
  [unhcr + "guidelines-international-protection-no-6-religion-based-refugee-claims-under-article-1a-2", archive],
  [uk + "country-policy-and-information-note-fear-of-the-taliban-afghanistan-february-2026-accessible",
    "https://assets.publishing.service.gov.uk/media/69a0669cc497bac082bc7743/AFG_CPIN_Fear_of_the_Taliban.pdf"],
  [uk + "country-policy-and-information-note-humanitarian-situation-afghanistan-april-2026-accessible",
    "https://assets.publishing.service.gov.uk/media/69df8d9fa68b527bd9408ecc/AFG_CPIN_Humanitarian_situation.pdf"],
] as const;

afterEach(() => vi.unstubAllGlobals());

function pdf(url: string, digest = sha256(bytes)) {
  return new Response(bytes, {
    headers: { "Content-Type": "application/pdf", "X-Coi-Final-Url": url, "X-Coi-Sha256": digest },
  });
}

it.each(directAndCopy)("차단 응답 뒤 등록된 공식 대체본의 해시를 확인한다 (%s)", async (source, copy) => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ reason: "challenge" }, { status: 422 }))
    .mockResolvedValueOnce(pdf(copy));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  const result = await collect(source + "?unverified=value#fragment", false);
  expect(result).toMatchObject({ ok: true, finalUrl: copy, sha256: sha256(bytes), collectionMethod: "scrapling_http", publicCopy: true });
  expect(request.mock.calls.map(([url, opts]) => [url, opts?.body])).toEqual([
    [endpoint, JSON.stringify({ url: source })],
    [endpoint, JSON.stringify({ url: copy })],
  ]);
});

it("Refworld 발견 주소는 요청하지 않고, 주소가 등록된 경우에만 공식 사본을 요청한다", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(archive));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  const url = "https://www.refworld.org/policy/legalguidance/unhcr/2004/en/32412?order=desc#document";
  expect(await collect(url, true)).toMatchObject({ ok: true, url, finalUrl: archive, publicCopy: true });
  expect(await collect("https://www.refworld.org/policy/legalguidance/unhcr/2004/en/99999", true)).toMatchObject({ ok: false });
  expect(request.mock.calls.map(([address, opts]) => [address, opts?.body])).toEqual([
    [endpoint, JSON.stringify({ url: archive })],
  ]);
});

it("공식 원문이 정상 응답하면 등록된 대체본을 추가 요청하지 않는다", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(direct));
  vi.stubGlobal("fetch", request);
  expect(await researchCollector(undefined, endpoint, "test-token")(direct, true)).toMatchObject({ ok: true, publicCopy: false });
  expect(request).toHaveBeenCalledTimes(1);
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

it("공식 EUAA www 주소의 원문을 수집 경로로 전달한다", async () => {
  const target = "https://www.euaa.europa.eu/sites/default/files/publications/report.pdf";
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(target));
  vi.stubGlobal("fetch", request);
  expect(await researchCollector(undefined, endpoint, "test-token")(target, true)).toMatchObject({ ok: true, finalUrl: target });
  expect(request).toHaveBeenCalledTimes(1);
});

it("4 MiB를 넘는 스트림도 원본 해시를 대조한 뒤 넘긴다", async () => {
  const target = "https://www.euaa.europa.eu/sites/default/files/publications/report.pdf";
  const body = new Uint8Array(5 * 1024 * 1024);
  body.set(bytes);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(body.subarray(0, 3 * 1024 * 1024));
      controller.enqueue(body.subarray(3 * 1024 * 1024));
      controller.close();
    },
  });
  const headers = { "Content-Type": "application/pdf", "X-Coi-Final-Url": target, "X-Coi-Sha256": sha256(body) };
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(stream, { headers })));
  const result = await researchCollector(undefined, endpoint, "test-token")(target, true);
  expect(result).toMatchObject({ ok: true, sha256: sha256(body) });
  if (result.ok) expect(result.bytes.byteLength).toBe(body.byteLength);
});

it("검색에서 확인된 새 공개 출처는 주소의 쿼리를 떼고 수집기로 넘긴다", async () => {
  const target = "https://reports.example.org/election/report.pdf";
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(target));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  expect(await collect(target + "?tracking=value#page=7", false)).toMatchObject({ ok: false });
  expect(await collect(target + "?tracking=value#page=7", true)).toMatchObject({
    ok: true, finalUrl: target, collectionMethod: "public_http", sha256: sha256(bytes),
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][1]?.body).toBe(JSON.stringify({ url: target }));
});

it("새 수집 경로에서도 발견 전용 출처에 요청하지 않는다", async () => {
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  for (const host of ["www.ecoi.net", "amnesty.org", "other.amnesty.org", "refworld.org", "reliefweb.int"]) {
    expect(await collect(`https://${host}/public-document`, true)).toMatchObject({ ok: false });
  }
  expect(request).not.toHaveBeenCalled();
});

it("허락받은 Amnesty 공개 호스트는 확인된 문서만 요청한다", async () => {
  const document = "https://www.amnesty.org/en/documents/pol10/0320/2026/en/";
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(document));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  expect(await collect(document, false)).toMatchObject({ ok: false });
  expect(await collect(document + "?tracking=1", true)).toMatchObject({
    ok: true, finalUrl: document, collectionMethod: "public_http",
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][1]?.body).toBe(JSON.stringify({ url: document }));
});

it("UNHCR 합본을 한 번 수집하고 지침마다 다른 쪽 범위를 사용한다", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(pdf(archive));
  vi.stubGlobal("fetch", request);
  const collect = researchCollector(undefined, endpoint, "test-token");
  const results = await Promise.all([
    collect("https://www.refworld.org/policy/legalguidance/unhcr/2004/en/32412", true),
    collect("https://www.refworld.org/policy/legalguidance/unhcr/2006/en/38446", true),
  ]);
  expect(results).toMatchObject([
    { ok: true, scopedCopy: { id: "unhcr-gip-2004-6", range: { from: 130, to: 139 } } },
    { ok: true, scopedCopy: { id: "unhcr-gip-2006-7", range: { from: 140, to: 153 } } },
  ]);
  expect(request).toHaveBeenCalledTimes(1);
});

it("미 국무부 구판 수집이 실패하면 GovInfo의 가나 장을 사용한다", async () => {
  const state = "https://2009-2017.state.gov/j/drl/rls/hrrpt/2008/af/119004.htm";
  const govinfo = "https://www.govinfo.gov/content/pkg/CPRT-111JPRT62930/pdf/CPRT-111JPRT62930.pdf";
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ reason: "robots_invalid" }, { status: 422 }))
    .mockResolvedValueOnce(pdf(govinfo));
  vi.stubGlobal("fetch", request);
  expect(await researchCollector(undefined, endpoint, "test-token")(state, true)).toMatchObject({
    ok: true, finalUrl: govinfo, publicCopy: true, scopedCopy: { range: { from: 302, to: 318 }, headings: { start: "GHANA", end: "GUINEA" } },
  });
});
