"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import BrandMark from "@/components/brand/BrandMark";
import { OUTLINE_BTN, SOFT_BTN } from "@/components/ui/outlineButton";
import { fetchAccess, getSupabase } from "@/lib/access/client";
import { ACCESS_ENABLED } from "@/lib/access/config";
import { accessLink, generateCode } from "@/lib/access/codes";

interface Org {
  id: string;
  name: string;
  slug: string;
}

interface CodeRow {
  id: string;
  org_id: string;
  code: string;
  holder_name: string | null;
  holder_email: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  use_count: number;
  last_used_at: string | null;
  created_at: string;
}

type Stage = "checking" | "signedOut" | "notOperator" | "ready";

const FIELD =
  "min-w-0 rounded-lg border border-gray-200 bg-white px-3 py-2 text-[0.9rem] text-gray-800 placeholder:text-gray-400 focus:border-brand-blue focus:outline-none";
const DAY_MS = 24 * 60 * 60 * 1000;

function fmtDate(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit" }) : "—";
}

function codeStatus(row: CodeRow, now: number): { label: string; tone: string } {
  if (row.revoked_at) return { label: "차단됨", tone: "bg-gray-100 text-gray-500" };
  if (row.expires_at && new Date(row.expires_at).getTime() <= now) return { label: "기간 지남", tone: "bg-amber-50 text-amber-700" };
  return { label: "사용 가능", tone: "bg-secondary-50 text-brand-blue" };
}

/**
 * 운영자 화면: 기관을 만들고, 사람마다 접근 코드를 발급해 링크로 전달한다.
 * 운영자는 이메일·비밀번호로 로그인하고, 운영자 여부는 DB(profiles.is_operator)가 정한다 — 접근 코드로는 들어올 수 없다.
 * 표 읽기·쓰기는 브라우저에서 바로 하고, DB의 행 단위 규칙이 운영자만 허용한다.
 */
export default function AdminApp() {
  const [stage, setStage] = useState<Stage>(ACCESS_ENABLED ? "checking" : "signedOut");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [codes, setCodes] = useState<CodeRow[]>([]);
  const [now, setNow] = useState(0);
  const [confirming, setConfirming] = useState<string | null>(null);

  const [orgName, setOrgName] = useState("");
  const [orgSlug, setOrgSlug] = useState("");
  const [codeOrg, setCodeOrg] = useState("");
  const [holderName, setHolderName] = useState("");
  const [holderEmail, setHolderEmail] = useState("");
  const [days, setDays] = useState("90");

  const load = useCallback(async () => {
    const supabase = getSupabase();
    const [o, c] = await Promise.all([
      supabase.from("organizations").select("id, name, slug").order("created_at"),
      supabase
        .from("access_codes")
        .select("id, org_id, code, holder_name, holder_email, expires_at, revoked_at, use_count, last_used_at, created_at")
        .order("created_at", { ascending: false }),
    ]);
    if (o.error || c.error) {
      setNotice("목록을 불러오지 못했어요. 새로고침해 주세요.");
      return;
    }
    setOrgs(o.data as Org[]);
    setCodes(c.data as CodeRow[]);
    setNow(Date.now());
  }, []);

  const check = useCallback(async () => {
    try {
      const { data } = await getSupabase().auth.getSession();
      if (!data.session || data.session.user.is_anonymous) return setStage("signedOut");
      const access = await fetchAccess();
      if (!access.isOperator) return setStage("notOperator");
      setStage("ready");
      await load();
    } catch {
      setStage("signedOut");
    }
  }, [load]);

  useEffect(() => {
    if (ACCESS_ENABLED) void check();
  }, [check]);

  async function signIn(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const { error } = await getSupabase().auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    setPassword("");
    if (error) return setNotice("이메일이나 비밀번호가 맞지 않아요.");
    await check();
  }

  async function signOut() {
    await getSupabase().auth.signOut();
    setOrgs([]);
    setCodes([]);
    setStage("signedOut");
  }

  async function createOrg(e: FormEvent) {
    e.preventDefault();
    const name = orgName.trim();
    const slug = orgSlug.trim().toLowerCase();
    if (!name || !/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) {
      return setNotice("기관 이름과 주소용 이름(영문 소문자·숫자·줄표 3~40자)을 확인해 주세요.");
    }
    setBusy(true);
    const { error } = await getSupabase().from("organizations").insert({ name, slug });
    setBusy(false);
    if (error) return setNotice(error.code === "23505" ? "이미 쓰고 있는 주소용 이름이에요." : "기관을 만들지 못했어요.");
    setOrgName("");
    setOrgSlug("");
    setNotice(`기관 "${name}"을 만들었어요.`);
    await load();
  }

  async function issueCode(e: FormEvent) {
    e.preventDefault();
    const dayCount = days.trim() === "" ? null : Number(days);
    const mail = holderEmail.trim().toLowerCase();
    if (!codeOrg) return setNotice("기관을 골라 주세요.");
    if (!holderName.trim()) return setNotice("받는 사람 이름을 적어 주세요.");
    if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(mail)) return setNotice("이메일 형식을 확인해 주세요.");
    if (dayCount !== null && (!Number.isInteger(dayCount) || dayCount <= 0 || dayCount > 3650)) {
      return setNotice("유효 기간은 1 이상의 날짜 수로 적어 주세요. 비우면 만료 없이 발급돼요.");
    }
    setBusy(true);
    const supabase = getSupabase();
    const { data: session } = await supabase.auth.getSession();
    let failed = true;
    // 코드가 우연히 겹치면(유일 제약 위반) 새로 뽑아 다시 넣는다
    for (let attempt = 0; attempt < 5 && failed; attempt++) {
      const { error } = await supabase.from("access_codes").insert({
        org_id: codeOrg,
        code: generateCode(),
        holder_name: holderName.trim(),
        holder_email: mail || null,
        expires_at: dayCount === null ? null : new Date(Date.now() + dayCount * DAY_MS).toISOString(),
        created_by: session.session?.user.id ?? null,
      });
      if (!error) failed = false;
      else if (error.code !== "23505") break;
    }
    setBusy(false);
    if (failed) return setNotice("코드를 발급하지 못했어요. 다시 시도해 주세요.");
    setHolderName("");
    setHolderEmail("");
    setNotice("코드를 발급했어요. 목록에서 링크를 복사해 전달하세요.");
    await load();
  }

  async function revoke(row: CodeRow) {
    const who = row.holder_name ?? "이 코드";
    // 한 번 더 눌러야 차단한다 (되돌릴 수 없으므로)
    if (confirming !== row.id) return setConfirming(row.id);
    setConfirming(null);
    const { error } = await getSupabase().from("access_codes").update({ revoked_at: new Date().toISOString() }).eq("id", row.id);
    setNotice(error ? "차단하지 못했어요." : `${who}의 접근을 차단했어요.`);
    await load();
  }

  async function copyLink(row: CodeRow) {
    const org = orgs.find((o) => o.id === row.org_id);
    if (!org) return;
    try {
      await navigator.clipboard.writeText(accessLink(window.location.origin, org.slug, row.code));
      setNotice(`${row.holder_name ?? "코드"} 링크를 복사했어요.`);
    } catch {
      setNotice("복사하지 못했어요. 코드를 직접 선택해 복사해 주세요.");
    }
  }

  const shell = (body: React.ReactNode) => (
    <div className="min-h-dvh bg-gray-50 px-[clamp(1rem,4vw,2.5rem)] py-6">
      <header className="mx-auto flex max-w-[1080px] items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <BrandMark className="!w-[112px]" />
          <span className="rounded-full bg-[#0f1b3d] px-2.5 py-1 text-[0.72rem] font-bold text-white">운영자</span>
        </div>
        {stage === "ready" && (
          <button type="button" onClick={signOut} className="cursor-pointer text-[0.85rem] font-medium text-gray-500 hover:text-gray-800">
            로그아웃
          </button>
        )}
      </header>
      <main className="mx-auto mt-8 flex max-w-[1080px] flex-col gap-6">
        {notice && (
          <p role="status" className="rounded-xl border border-secondary-200 bg-secondary-50 px-4 py-3 text-[0.9rem] font-medium text-brand-blue">
            {notice}
          </p>
        )}
        {body}
      </main>
    </div>
  );

  if (!ACCESS_ENABLED) {
    return shell(
      <p className="rounded-xl bg-white p-6 text-[0.95rem] text-gray-600">
        Supabase가 설정되지 않았어요. <code>NEXT_PUBLIC_SUPABASE_URL</code>과 <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code>를 넣은 뒤 다시 열어 주세요.
      </p>,
    );
  }

  if (stage === "checking") return shell(<p className="text-[0.95rem] text-gray-500">확인하는 중이에요…</p>);

  if (stage === "notOperator") {
    return shell(
      <div className="rounded-xl bg-white p-6">
        <p className="text-[0.95rem] text-gray-700">이 계정에는 운영자 권한이 없어요.</p>
        <button type="button" onClick={signOut} className={`mt-4 ${SOFT_BTN}`}>
          다른 계정으로 로그인
        </button>
      </div>,
    );
  }

  if (stage === "signedOut") {
    // 로그인만 있는 화면이라 머리줄 없이 카드 하나를 화면 가운데에 크게 둔다
    const loginField =
      "w-full rounded-xl border border-gray-200 bg-white px-4 py-3.5 text-[1.05rem] text-gray-800 placeholder:text-gray-400 focus:border-brand-blue focus:shadow-[0_0_0_4px_rgb(37_99_235/0.12)] focus:outline-none";
    return (
      <div className="flex min-h-dvh items-center justify-center bg-gray-50 px-[clamp(1rem,4vw,2.5rem)] py-10">
        <form
          onSubmit={signIn}
          className="flex w-full max-w-[480px] flex-col gap-4 rounded-3xl bg-white p-[clamp(1.75rem,5vw,2.75rem)] shadow-[0_20px_60px_-24px_rgb(15_27_61/0.25)]"
        >
          <div className="mb-2 flex items-center gap-3">
            <BrandMark className="!w-[128px]" />
            <span className="rounded-full bg-[#0f1b3d] px-2.5 py-1 text-[0.75rem] font-bold text-white">운영자</span>
          </div>
          <h1 className="text-[1.6rem] font-bold tracking-[-0.02em] text-[#0f1b3d]">운영자 로그인</h1>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="이메일" aria-label="이메일" autoComplete="username" className={loginField} />
          <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="비밀번호" aria-label="비밀번호" autoComplete="current-password" className={loginField} />
          {notice && (
            <p role="alert" className="text-[0.92rem] font-medium text-amber-700">
              {notice}
            </p>
          )}
          <button type="submit" disabled={busy} className={`${OUTLINE_BTN} mt-1 py-4 text-[1.05rem]`}>
            {busy ? "로그인하는 중…" : "로그인"}
          </button>
        </form>
      </div>
    );
  }

  return shell(
    <>
      <section className="rounded-2xl bg-white p-6">
        <h2 className="text-[1.05rem] font-bold text-[#0f1b3d]">기관</h2>
        <form onSubmit={createOrg} className="mt-4 flex flex-wrap items-center gap-2">
          <input value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="기관 이름 (예: 공익법센터 어필)" aria-label="기관 이름" className={`${FIELD} w-full sm:w-auto sm:flex-1`} />
          <input value={orgSlug} onChange={(e) => setOrgSlug(e.target.value)} placeholder="주소용 이름 (예: apil)" aria-label="주소용 이름" className={`${FIELD} w-full sm:w-[200px]`} />
          <button type="submit" disabled={busy} className={SOFT_BTN}>
            기관 만들기
          </button>
        </form>
        {orgs.length === 0 ? (
          <p className="mt-4 text-[0.9rem] text-gray-500">아직 기관이 없어요. 먼저 기관을 만들어 주세요.</p>
        ) : (
          <ul className="mt-4 flex flex-wrap gap-2">
            {orgs.map((o) => (
              <li key={o.id} className="rounded-full border border-gray-200 px-3 py-1.5 text-[0.86rem] text-gray-700">
                {o.name} <span className="text-gray-400">· {o.slug}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl bg-white p-6">
        <h2 className="text-[1.05rem] font-bold text-[#0f1b3d]">접근 코드</h2>
        <p className="mt-1 text-[0.86rem] text-gray-500">사람마다 하나씩 발급해 링크로 전달해요. 차단하면 그 코드로 들어온 사람은 바로 쓸 수 없어요.</p>
        <form onSubmit={issueCode} className="mt-4 flex flex-wrap items-center gap-2">
          <select value={codeOrg} onChange={(e) => setCodeOrg(e.target.value)} aria-label="기관" className={`${FIELD} w-full sm:w-[200px]`}>
            <option value="">기관 선택</option>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <input value={holderName} onChange={(e) => setHolderName(e.target.value)} placeholder="받는 사람 이름" aria-label="받는 사람 이름" maxLength={60} className={`${FIELD} w-full sm:w-[160px]`} />
          <input value={holderEmail} onChange={(e) => setHolderEmail(e.target.value)} placeholder="이메일 (메모용, 선택)" aria-label="이메일" className={`${FIELD} w-full sm:w-auto sm:flex-1`} />
          <input value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" placeholder="기간(일)" aria-label="유효 기간(일)" className={`${FIELD} w-full sm:w-[90px]`} />
          <button type="submit" disabled={busy || orgs.length === 0} className={SOFT_BTN}>
            코드 발급
          </button>
        </form>

        {codes.length === 0 ? (
          <p className="mt-4 text-[0.9rem] text-gray-500">발급한 코드가 없어요.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-[0.86rem]">
              <thead>
                <tr className="border-b border-gray-200 text-[0.78rem] text-gray-500">
                  <th className="py-2 pr-3 font-medium">받는 사람</th>
                  <th className="py-2 pr-3 font-medium">기관</th>
                  <th className="py-2 pr-3 font-medium">코드</th>
                  <th className="py-2 pr-3 font-medium">상태</th>
                  <th className="py-2 pr-3 font-medium">만료</th>
                  <th className="py-2 pr-3 font-medium">사용</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {codes.map((row) => {
                  const status = codeStatus(row, now);
                  const usable = status.label === "사용 가능";
                  return (
                    <tr key={row.id} className="border-b border-gray-100 align-middle">
                      <td className="py-2.5 pr-3">
                        <span className="font-semibold text-[#0f1b3d]">{row.holder_name ?? "—"}</span>
                        {row.holder_email && <span className="block text-[0.78rem] text-gray-400">{row.holder_email}</span>}
                      </td>
                      <td className="py-2.5 pr-3 text-gray-600">{orgs.find((o) => o.id === row.org_id)?.name ?? "—"}</td>
                      <td className="py-2.5 pr-3 font-mono tracking-wider text-gray-700">{row.code}</td>
                      <td className="py-2.5 pr-3">
                        <span className={`rounded-full px-2 py-0.5 text-[0.76rem] font-bold ${status.tone}`}>{status.label}</span>
                      </td>
                      <td className="py-2.5 pr-3 text-gray-600">{row.expires_at ? fmtDate(row.expires_at) : "없음"}</td>
                      <td className="py-2.5 pr-3 text-gray-600">
                        {row.use_count}회{row.last_used_at && <span className="block text-[0.78rem] text-gray-400">{fmtDate(row.last_used_at)}</span>}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        {usable && (
                          <>
                            <button type="button" onClick={() => copyLink(row)} className={SOFT_BTN}>
                              링크 복사
                            </button>
                            <button type="button" onClick={() => revoke(row)} className="ml-2 cursor-pointer text-[0.82rem] font-medium text-red-500 hover:text-red-700">
                              {confirming === row.id ? "정말 차단" : "차단"}
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>,
  );
}
