import { describe, expect, it, vi } from "vitest";
import { canonUrl, detectKind, docIdFor, fetchDocument, isPublicAddress, sha256, urlProblem } from "../fetchDoc";
import { sourceLinks, textFragment } from "../links";

const enc = (s: string) => new TextEncoder().encode(s);
const publicDns = async () => ["93.184.216.34"];

describe("SSRF 방어", () => {
  it("사설·루프백·메타데이터 주소를 막는다", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    expect(isPublicAddress("8.8.8.8")).toBe(true);
    expect(isPublicAddress("2606:4700::1111")).toBe(true);
  });
  it("URL 형식 검사", () => {
    expect(urlProblem("file:///etc/passwd")).toMatch(/http/);
    expect(urlProblem("http://localhost/x")).toMatch(/내부/);
    expect(urlProblem("http://169.254.169.254/latest")).toMatch(/내부/);
    expect(urlProblem("https://user:pw@example.org/")).toMatch(/계정/);
    expect(urlProblem("https://example.org:8080/")).toMatch(/포트/);
    expect(urlProblem("https://www.hrw.org/report")).toBeNull();
  });
  it("DNS가 내부 주소로 풀리면 요청하지 않는다", async () => {
    let called = false;
    const r = await fetchDocument("https://evil.example/", { resolve: async () => ["10.0.0.5"], fetchImpl: (async () => { called = true; return new Response(""); }) as typeof fetch });
    expect(r.ok).toBe(false);
    expect(called).toBe(false);
  });
  it("리다이렉트 대상도 다시 검사한다", async () => {
    const fetchImpl = (async (u: string | URL | Request) =>
      String(u).includes("start") ? new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } }) : new Response("x")) as typeof fetch;
    const r = await fetchDocument("https://ok.example/start", { resolve: publicDns, fetchImpl });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/내부/);
  });
});

describe("수집", () => {
  it.each([
    { body: "<html>Archive home</html>", type: "text/html", reason: "robots_invalid" },
    { body: "User-agent: *\nDisallow: /report.pdf", type: "text/plain", reason: "robots_denied" },
  ])("등록 경로의 수집 규칙을 적용한다 ($reason)", async ({ body, type, reason }) => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(body, { headers: { "content-type": type } }));
    const r = await fetchDocument("https://public.example/report.pdf", { resolve: publicDns, fetchImpl: request, respectRobots: true });
    expect(r).toMatchObject({ ok: false, reason });
    expect(request.mock.calls.map(([url]) => url)).toEqual(["https://public.example/robots.txt"]);
  });

  it("PDF 바이트를 받아 SHA-256을 남긴다", async () => {
    const body = enc("%PDF-1.4 fake");
    const fetchImpl = (async () => new Response(body, { headers: { "content-type": "application/octet-stream" } })) as typeof fetch;
    const r = await fetchDocument("https://ok.example/a.pdf", { resolve: publicDns, fetchImpl });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.kind).toBe("pdf");
      expect(r.sha256).toBe(sha256(body));
      expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });
  it("CAPTCHA·봇 차단 화면은 우회하지 않고 실패", async () => {
    const fetchImpl = (async () => new Response("<html><title>Just a moment...</title></html>", { headers: { "content-type": "text/html" } })) as typeof fetch;
    const r = await fetchDocument("https://ok.example/", { resolve: publicDns, fetchImpl });
    expect(r.ok).toBe(false);
  });
  it("로그인 필요(401)는 실패로 기록", async () => {
    const fetchImpl = (async () => new Response("no", { status: 401 })) as typeof fetch;
    const r = await fetchDocument("https://ok.example/", { resolve: publicDns, fetchImpl });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/로그인/);
  });
  it("형식 판별", () => {
    expect(detectKind(enc("%PDF-1.7"), "")).toBe("pdf");
    expect(detectKind(enc("<!DOCTYPE html><p>x"), "")).toBe("html");
    expect(detectKind(enc("hello"), "application/zip")).toBeNull();
    expect(detectKind(enc("<html>"), "application/pdf")).toBeNull(); // 확장자만 PDF인 HTML 오류 페이지
  });
  it("canon/docId는 coi.py와 같은 규칙", () => {
    expect(canonUrl("https://www.Example.org/a/b/?x=1")).toBe("example.org/a/b?x=1");
    expect(docIdFor("https://www.state.gov/x/")).toMatch(/^state-gov-[0-9a-f]{8}$/);
    expect(docIdFor("https://www.state.gov/x/")).toBe(docIdFor("https://state.gov/x"));
  });
});

describe("원문 바로가기 링크 (3.I2)", () => {
  it("PDF는 쪽 번호로 연다", () => {
    expect(sourceLinks({ finalUrl: "https://a.org/r.pdf#x", kind: "pdf", page: 12, texts: ["t"] })).toEqual({ source: "https://a.org/r.pdf#page=12", pdfPage: "https://a.org/r.pdf#page=12" });
  });
  it("HTML은 텍스트 조각으로 해당 문단을 강조한다", () => {
    const l = sourceLinks({ finalUrl: "https://a.org/r", kind: "html", page: null, texts: ["Authorities arrested members of the opposition, during the period under review in 2019.", "Last para ends here - indeed."] });
    expect(l.source.startsWith("https://a.org/r#:~:text=")).toBe(true);
    expect(l.source).toContain("Authorities%20arrested%20members%20of%20the%20opposition%2C");
    expect(l.source).toContain(",Last%20para%20ends%20here%20%2D%20indeed.");
  });
  it("짧은 단일 문단은 문단 전체를 쓴다", () => {
    expect(textFragment(["Short sentence here."])).toBe(":~:text=Short%20sentence%20here.");
  });
});
