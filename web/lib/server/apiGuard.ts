/**
 * API 라우트 공용 보호: 같은 출처 확인, 메모리 방식 횟수 제한, 오류 응답.
 *
 * shortcut: 메모리 방식 횟수 제한. 서버리스에서는 인스턴스끼리 메모리를 공유하지 않고 콜드 스타트마다 초기화되며,
 * 인스턴스가 늘면 한도도 늘어난다. x-forwarded-for는 위조할 수 있다.
 * 로그인(PRD 전제)이나 외부 저장소 기반 제한이 생기면 그쪽으로 바꾼다.
 */

export function createRateLimiter(windowMs: number, max: number) {
  const hits = new Map<string, number[]>();
  return function rateLimited(key: string, now: number): boolean {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    const limited = recent.length >= max;
    if (!limited) recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) {
      for (const [k, ts] of hits) if (!ts.some((t) => now - t < windowMs)) hits.delete(k);
    }
    return limited;
  };
}

export function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "unknown";
}

/** 같은 출처의 브라우저 요청만 받는다 (curl 등은 못 막음 — 남용 방지의 보조 수단) */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function fail(status: number, error: string): Response {
  return Response.json({ error }, { status });
}
