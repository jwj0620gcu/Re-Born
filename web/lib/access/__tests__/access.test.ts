import { beforeEach, describe, expect, it, vi } from "vitest";
import { CODE_LENGTH, accessLink, generateCode, isCodeShape, normalizeCode, parseAccess } from "../codes";
import { bearerToken, clearAccessCache, requireAccess } from "../server";

describe("접근 코드", () => {
  it("COI로 시작하는 12자리이고 헷갈리는 글자를 쓰지 않는다", () => {
    for (let i = 0; i < 200; i++) {
      const code = generateCode();
      expect(code).toHaveLength(CODE_LENGTH);
      expect(code.startsWith("COI")).toBe(true);
      expect(isCodeShape(code)).toBe(true);
      expect(code.slice(3)).not.toMatch(/[01OI]/);
    }
  });

  it("붙여넣은 코드의 공백·줄표·소문자를 정리한다", () => {
    expect(normalizeCode(" coi-abcd 2345-x ")).toBe("COIABCD2345X");
    expect(isCodeShape("COIABCD2345")).toBe(false);
  });

  it("전달용 링크에 기관과 코드를 담는다", () => {
    expect(accessLink("https://example.test", "apil", "COIABCDEFGHJ")).toBe("https://example.test/?org=apil&code=COIABCDEFGHJ");
  });

  it("형식이 다른 응답은 권한 없음으로 본다", () => {
    expect(parseAccess(null)).toEqual({ isOperator: false, org: null });
    expect(parseAccess({ isOperator: "yes", org: { id: 1 } })).toEqual({ isOperator: false, org: null });
    expect(parseAccess({ isOperator: false, org: { id: "a", slug: "apil", name: "어필" } }).org?.slug).toBe("apil");
  });
});

describe("서버 함수 보호", () => {
  const req = (auth?: string) => new Request("https://example.test/api/analyze", { method: "POST", headers: auth ? { authorization: auth } : {} });
  const answering = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  beforeEach(() => clearAccessCache());

  it("설정 전에는 그대로 통과시킨다", async () => {
    expect(await requireAccess(req(), { enabled: false })).toBeNull();
  });

  it("토큰이 없으면 401", async () => {
    expect(bearerToken(req("Basic abc"))).toBeNull();
    const res = await requireAccess(req(), { enabled: true, fetchImpl: answering(200, {}) });
    expect(res?.status).toBe(401);
  });

  it("구성원이나 운영자면 통과, 아니면 403", async () => {
    const member = answering(200, { isOperator: false, org: { id: "a", slug: "apil", name: "어필" } });
    expect(await requireAccess(req("Bearer t1"), { enabled: true, fetchImpl: member })).toBeNull();
    const operator = answering(200, { isOperator: true, org: null });
    expect(await requireAccess(req("Bearer t2"), { enabled: true, fetchImpl: operator })).toBeNull();
    const nobody = answering(200, { isOperator: false, org: null });
    expect((await requireAccess(req("Bearer t3"), { enabled: true, fetchImpl: nobody }))?.status).toBe(403);
  });

  it("만료된 토큰은 401, 확인 서버가 응답하지 않으면 503", async () => {
    expect((await requireAccess(req("Bearer old"), { enabled: true, fetchImpl: answering(401, {}) }))?.status).toBe(401);
    const down = vi.fn(async () => { throw new Error("down"); }) as unknown as typeof fetch;
    expect((await requireAccess(req("Bearer t4"), { enabled: true, fetchImpl: down }))?.status).toBe(503);
  });

  it("통과한 토큰은 1분 동안 다시 묻지 않고, 그 뒤에는 다시 확인한다", async () => {
    const member = answering(200, { isOperator: false, org: { id: "a", slug: "apil", name: "어필" } });
    await requireAccess(req("Bearer t5"), { enabled: true, fetchImpl: member, now: 1_000 });
    await requireAccess(req("Bearer t5"), { enabled: true, fetchImpl: member, now: 30_000 });
    expect(member).toHaveBeenCalledTimes(1);
    const revoked = answering(200, { isOperator: false, org: null });
    expect((await requireAccess(req("Bearer t5"), { enabled: true, fetchImpl: revoked, now: 62_000 }))?.status).toBe(403);
  });
});
