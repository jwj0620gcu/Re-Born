/**
 * 서버 함수(/api/*) 보호: 기관 구성원이나 운영자의 요청만 받는다.
 * 요청의 로그인 토큰으로 DB의 current_access()를 불러 확인한다 — 토큰 검증과 코드 차단·만료 판단을 모두 DB가 한다.
 */
import { fail } from "@/lib/server/apiGuard";
import { ACCESS_ENABLED, SUPABASE_ANON_KEY, SUPABASE_URL } from "./config";
import { parseAccess, type Access } from "./codes";

/** 같은 토큰을 매 요청마다 다시 묻지 않는다. 코드를 차단하면 길어도 이 시간 뒤에는 막힌다 */
const CACHE_MS = 60_000;
const allowedUntil = new Map<string, number>();
/** 통과한 토큰의 접근 상태 (사용량 기록에 기관을 남기는 데 쓴다) */
const accessByToken = new Map<string, Access>();

export function bearerToken(request: Request): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "");
  return m ? m[1] : null;
}

interface Options {
  enabled?: boolean;
  now?: number;
  fetchImpl?: typeof fetch;
}

/** 통과면 null, 아니면 돌려줄 오류 응답 */
export async function requireAccess(request: Request, opts: Options = {}): Promise<Response | null> {
  const { enabled = ACCESS_ENABLED, now = Date.now(), fetchImpl = fetch } = opts;
  if (!enabled) return null;

  const token = bearerToken(request);
  if (!token) return fail(401, "unauthorized");
  if ((allowedUntil.get(token) ?? 0) > now) return null;

  let res: Response;
  try {
    res = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/current_access`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    return fail(503, "access_check_unavailable");
  }
  if (res.status === 401 || res.status === 403) return fail(401, "unauthorized");
  if (!res.ok) return fail(503, "access_check_unavailable");

  const access = parseAccess(await res.json().catch(() => null));
  if (!access.isOperator && !access.org) return fail(403, "no_access");

  allowedUntil.set(token, now + CACHE_MS);
  accessByToken.set(token, access);
  if (allowedUntil.size > 2000) {
    for (const [k, until] of allowedUntil) {
      if (until <= now) {
        allowedUntil.delete(k);
        accessByToken.delete(k);
      }
    }
  }
  return null;
}

/** requireAccess를 통과한 요청의 접근 상태. 접근 제어가 꺼져 있거나 기억에 없으면 null */
export function accessOf(request: Request): Access | null {
  const token = bearerToken(request);
  return token ? accessByToken.get(token) ?? null : null;
}

/** 테스트용: 기억해 둔 통과 기록을 비운다 */
export function clearAccessCache(): void {
  allowedUntil.clear();
  accessByToken.clear();
}
