/**
 * 배포 후 스모크 테스트 — 배포된 주소가 실제로 응답하는지만 본다. `SMOKE_URL=https://… npm run test:smoke`
 *
 * AI 호출을 만들지 않는다: 로그인 토큰 없이 빈 요청만 보내므로 모든 API가 OpenAI에 닿기 전에 거절한다.
 * 그래서 "서버 함수가 뜨고 보호 장치가 살아 있다"까지만 확인한다. 모델 이름·키가 맞는지는 여기서 알 수 없다.
 */
import { describe, expect, it } from "vitest";

const BASE = (process.env.SMOKE_URL ?? "").replace(/\/+$/, "");
const API_ROUTES = ["/api/interview", "/api/research", "/api/analyze"];

/** 배포 직후에는 도메인 연결이 몇 초 늦을 수 있어 연결 실패·5xx는 잠깐 기다렸다 다시 본다 */
async function request(path: string, init?: RequestInit): Promise<Response> {
  let last: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 5_000));
    try {
      const res = await fetch(`${BASE}${path}`, { ...init, signal: AbortSignal.timeout(15_000) });
      if (res.status < 500 || attempt === 3) return res;
      await res.body?.cancel();
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error("request_failed");
}

async function errorCode(res: Response): Promise<unknown> {
  const body: unknown = await res.json().catch(() => null);
  return typeof body === "object" && body !== null && "error" in body ? body.error : null;
}

describe.skipIf(!BASE)("배포 스모크", () => {
  it("첫 화면이 열린다", async () => {
    const res = await request("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toContain("text/html");
    expect(await res.text()).toContain("<html");
  }, 60_000);

  it.each(API_ROUTES)("%s — 다른 출처의 요청은 거절한다", async (route) => {
    const res = await request(route, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("forbidden");
  }, 60_000);

  it.each(API_ROUTES)("%s — 로그인 없는 빈 요청은 AI를 부르지 않고 거절한다", async (route) => {
    const res = await request(route, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE },
      body: "{}",
    });
    // 접근 제한이 켜져 있으면 401, 꺼져 있으면 빈 요청이라 400. 5xx면 서버 함수가 깨진 것이다.
    expect([400, 401]).toContain(res.status);
    expect(typeof (await errorCode(res))).toBe("string");
  }, 60_000);
});
