import { afterEach, expect, it, vi } from "vitest";
import type { Candidate } from "../discover";
import { ecoiIrbNumber, findIrbOriginals, matchesIrbOriginal } from "../irbOriginal";
import type { Paragraph } from "../types";

const mirror = "https://www.ecoi.net/en/document/1160814.html";
const official = "https://www.irb-cisr.gc.ca/en/country-information/rir/Pages/index.aspx?doc=454978&pls=1";
const number = "GHA104689.E";
const candidate: Candidate = {
  url: mirror, title: `Ghana: NPP members [${number}]`, query: "", issueIds: ["1"],
  seriesId: null, targetCovers: null, verified: true, priority: 0,
};
const cfg = { apiKey: "test", model: "test", embeddingModel: "test" };
afterEach(() => vi.unstubAllGlobals());

it("검색으로 확인한 ecoi 목록에서 고유한 IRB 문서번호만 사용한다", () => {
  expect(ecoiIrbNumber(candidate)).toBe(number);
  expect(ecoiIrbNumber({ ...candidate, verified: false })).toBeNull();
  expect(ecoiIrbNumber({ ...candidate, url: "https://example.org/document/1160814.html" })).toBeNull();
  expect(ecoiIrbNumber({ ...candidate, title: candidate.title + " GHA105550.E" })).toBeNull();
});

it("관찰된 IRB 원문 URL을 문서번호로 연결한다", async () => {
  const other = official.replace("454978", "456543");
  const fake = official.replace("www.irb-cisr.gc.ca", "example.org");
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
    output: [
      { type: "web_search_call", action: { sources: [{ url: official }, { url: fake }] } },
      { type: "message", content: [{ type: "output_text", text: JSON.stringify({ documents: [
        { number, url: fake }, { number, url: other }, { number, url: official },
      ] }) }] },
    ],
  }));
  vi.stubGlobal("fetch", request);
  const originals = await findIrbOriginals(cfg, [candidate], Date.now() + 30_000);
  expect([...originals.values()]).toEqual([{ url: official, number }]);
  expect(JSON.parse(JSON.parse(String(request.mock.calls[0][1]?.body)).input)).toEqual([
    { number, search: expect.stringContaining(`"${number}"`) },
  ]);
});

it("발행기관의 실제 원문에서 동일 문서번호를 확인해야 한다", () => {
  const paragraph = (text: string): Paragraph => ({
    text, paraId: 1, page: null, pageEnd: null, fragment: false, heading: true, footnote: false,
  });
  const original = { url: official, number };
  expect(matchesIrbOriginal(original, official, [paragraph(number)])).toBe(true);
  expect(matchesIrbOriginal(original, official, [paragraph("GHA105550.E")])).toBe(false);
  expect(matchesIrbOriginal(original, official.replace("454978", "456543"), [paragraph(number)])).toBe(false);
});

it("공식 목록만 검색된 경우에도 IRB 문서 본문 확인을 위한 원문 후보를 만든다", async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
    output: [
      { type: "web_search_call", action: { sources: [{ url: "https://irb.gc.ca/en/country-information/ndp/Pages/index.aspx?pid=7946" }] } },
      { type: "message", content: [{ type: "output_text", text: JSON.stringify({ documents: [{ number, url: official }] }) }] },
    ],
  })));
  expect((await findIrbOriginals(cfg, [candidate], Date.now() + 30_000)).get(number)).toEqual({ number, url: official });
});

it("확인된 가나 보고서는 검색 호출 없이 공식 IRB 주소를 재사용한다", async () => {
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", request);
  const known = { ...candidate, title: "Ghana NPP report [GHA104685.E]" };
  const originals = await findIrbOriginals(cfg, [known], Date.now());
  expect(originals.get("GHA104685.E")?.url).toContain("doc=454978");
  expect(request).not.toHaveBeenCalled();
});
