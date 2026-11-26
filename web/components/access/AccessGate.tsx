"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import BrandMark from "@/components/brand/BrandMark";
import { OUTLINE_BTN } from "@/components/ui/outlineButton";
import { fetchAccess, getSupabase } from "@/lib/access/client";
import { ACCESS_ENABLED } from "@/lib/access/config";
import { CODE_LENGTH, isCodeShape, normalizeCode, parseOrg } from "@/lib/access/codes";

type Gate = "checking" | "locked" | "open";

/** 사용 방법 안내(Arcade 데모). 접근 코드를 넣기 전에 한 번 보여 준다 */
const INTRO_SRC = "https://demo.arcade.software/ptaR4JVUyXVeLhWjzsiR?embed=";
const INTRO_SEEN_KEY = "record.introSeen";

/**
 * 입장 화면. 운영자에게 받은 접근 코드를 넣으면 그 기관 구성원으로 들어온다(계정·비밀번호 없음).
 * 받은 링크(?org=…&code=…)로 열면 코드가 미리 채워진다.
 * 이 브라우저에서 처음이면 코드 입력 전에 사용 방법 안내를 화면 가득 먼저 보여 준다.
 * Supabase가 설정되지 않은 환경에서는 그대로 통과시킨다.
 */
export default function AccessGate({ children }: { children: ReactNode }) {
  const [gate, setGate] = useState<Gate>(ACCESS_ENABLED ? "checking" : "open");
  const [code, setCode] = useState("");
  const [intro, setIntro] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(async () => {
    try {
      const access = await fetchAccess();
      setGate(access.isOperator || access.org ? "open" : "locked");
    } catch {
      setGate("locked");
    }
  }, []);

  useEffect(() => {
    if (!ACCESS_ENABLED) return;
    // 이 브라우저에서 처음일 때만 사용 방법을 먼저 보여 준다
    setIntro(window.localStorage.getItem(INTRO_SEEN_KEY) !== "1");
    const fromLink = new URLSearchParams(window.location.search).get("code");
    if (fromLink) setCode(normalizeCode(fromLink).slice(0, CODE_LENGTH));
    void check();
    // 다른 탭에 있다 돌아오면 다시 확인한다 (그사이 코드가 차단·만료됐을 수 있다)
    const onFocus = () => void check();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [check]);

  async function redeem(e: FormEvent) {
    e.preventDefault();
    const normalized = normalizeCode(code);
    if (!isCodeShape(normalized)) {
      setError(`접근 코드는 영문·숫자 ${CODE_LENGTH}자리예요. 받은 코드를 다시 확인해 주세요.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const supabase = getSupabase();
      const { data: current } = await supabase.auth.getSession();
      // 코드는 익명 로그인에만 붙는다 — 운영자 계정으로 로그인돼 있으면 먼저 나간다
      if (current.session && !current.session.user.is_anonymous) await supabase.auth.signOut();
      if (!current.session || !current.session.user.is_anonymous) {
        const { error: signInError } = await supabase.auth.signInAnonymously();
        if (signInError) throw new Error("sign_in_failed");
      }
      const { data, error: rpcError } = await supabase.rpc("redeem_access_code", { input_code: normalized });
      if (rpcError) {
        setError(
          rpcError.message.includes("too_many_attempts")
            ? "여러 번 틀려서 잠시 막혔어요. 15분 뒤에 다시 시도해 주세요."
            : "지금은 확인할 수 없어요. 잠시 뒤 다시 시도해 주세요.",
        );
        return;
      }
      if (!parseOrg(data)) {
        setError("코드가 맞지 않거나 기간이 지났어요. 코드를 준 담당자에게 확인해 주세요.");
        return;
      }
      // 주소창에 코드가 남지 않게 지운다
      window.history.replaceState(null, "", window.location.pathname);
      setGate("open");
    } catch {
      setError("지금은 확인할 수 없어요. 잠시 뒤 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  }

  function closeIntro() {
    window.localStorage.setItem(INTRO_SEEN_KEY, "1");
    setIntro(false);
  }

  if (gate === "open") return <>{children}</>;

  if (gate === "locked" && intro) {
    return (
      <div className="flex h-dvh flex-col bg-white">
        <div className="flex flex-none justify-end px-[clamp(1rem,4vw,2.5rem)] pt-5">
          <button type="button" onClick={closeIntro} className={OUTLINE_BTN}>
            접근 코드 입력하기
          </button>
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center px-[clamp(1rem,4vw,2.5rem)] py-6">
          <iframe
            src={INTRO_SRC}
            title="Re:Cord 사용 방법"
            allow="clipboard-write; fullscreen"
            allowFullScreen
            className="aspect-video w-full max-w-[min(1200px,calc((100dvh-9.5rem)*16/9))] rounded-2xl border border-gray-100 shadow-[0_24px_60px_-28px_rgb(15_27_61/0.35)]"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-clip bg-white px-[clamp(1rem,4vw,2.5rem)] py-10">
      <div
        aria-hidden="true"
        className="hero-glow pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_48%_30%_at_24%_0%,rgb(37_99_235/0.17),transparent_72%),radial-gradient(ellipse_34%_28%_at_74%_0%,rgb(255_216_96/0.42),transparent_74%)]"
      />
      <div className="relative z-[1] flex w-full max-w-[420px] flex-col items-center text-center">
        <BrandMark className="!w-[128px]" />
        {gate === "checking" ? (
          <p className="mt-10 text-[0.95rem] text-gray-500" role="status">
            확인하는 중이에요…
          </p>
        ) : (
          <form onSubmit={redeem} className="rise-in mt-10 flex w-full flex-col gap-4">
            <h1 className="text-[clamp(1.35rem,3vw,1.7rem)] font-normal leading-[1.35] tracking-[-0.03em] text-[#0f1b3d] [word-break:keep-all]">
              받은 <strong className="font-bold text-brand-blue">접근 코드</strong>를 입력해 주세요
            </h1>
            <p className="text-[0.92rem] leading-relaxed text-gray-500 [word-break:keep-all]">
              담당자에게 받은 링크로 들어오면 코드가 자동으로 채워져요.
            </p>
            <input
              value={code}
              onChange={(e) => setCode(normalizeCode(e.target.value).slice(0, CODE_LENGTH))}
              aria-label="접근 코드"
              aria-invalid={error ? true : undefined}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              data-keep-size
              placeholder="COI•••••••••"
              className="w-full rounded-2xl border-[1.5px] border-brand-blue bg-white px-5 py-4 text-center font-mono text-[1.25rem] tracking-[0.18em] text-[#0f1b3d] placeholder:tracking-[0.1em] placeholder:text-gray-300 focus:shadow-[0_0_0_4px_rgb(37_99_235/0.12)] focus:outline-none"
            />
            {error && (
              <p role="alert" className="text-[0.88rem] font-medium text-amber-700 [word-break:keep-all]">
                {error}
              </p>
            )}
            <button type="submit" disabled={busy || code.length === 0} className={OUTLINE_BTN}>
              {busy ? "확인하는 중…" : "들어가기"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
