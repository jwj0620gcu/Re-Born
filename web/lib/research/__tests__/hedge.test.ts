import { describe, expect, it } from "vitest";
import { hedged } from "../openai";

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new Error("aborted"));
    });
  });

describe("헤지 요청", () => {
  it("첫 요청이 빠르면 두 번째를 보내지 않는다", async () => {
    let calls = 0;
    const v = await hedged(async (s) => {
      calls += 1;
      await wait(10, s);
      return "a";
    }, 100);
    expect(v).toBe("a");
    expect(calls).toBe(1);
  });

  it("첫 요청이 느리면 두 번째를 보내 먼저 끝난 쪽을 쓰고 느린 쪽은 취소한다", async () => {
    const aborted: number[] = [];
    let n = 0;
    const t0 = Date.now();
    const v = await hedged(async (s) => {
      const me = ++n;
      s.addEventListener("abort", () => aborted.push(me));
      await wait(me === 1 ? 5000 : 20, s);
      return `leg${me}`;
    }, 50);
    expect(v).toBe("leg2");
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(aborted).toContain(1);
  });

  it("첫 요청이 바로 실패하면 기다리지 않고 다시 보낸다", async () => {
    let n = 0;
    const v = await hedged(async () => {
      n += 1;
      if (n === 1) throw new Error("boom");
      return "ok";
    }, 10_000);
    expect(v).toBe("ok");
  });

  it("둘 다 실패하면 오류", async () => {
    await expect(hedged(async () => { throw new Error("x"); }, 10)).rejects.toThrow("x");
  });

  it("바깥 취소 신호가 오면 바로 멈춘다", async () => {
    const outer = new AbortController();
    const p = hedged((s) => wait(5000, s).then(() => "late"), 50, outer.signal);
    setTimeout(() => outer.abort(), 20);
    await expect(p).rejects.toThrow("cancelled");
  });
});
