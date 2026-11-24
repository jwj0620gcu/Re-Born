"use client";

import { useCallback, useEffect, useState } from "react";
import { deleteCase, listCases, loadLatestRun, type CaseSummary, type StoredRun } from "@/lib/caseStore/store";
import { useCaseOrg } from "@/lib/caseStore/useCaseOrg";
import { countryFlagCode } from "@/lib/countryFlags";
import "flag-icons/css/flag-icons.min.css";

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ko-KR", { month: "long", day: "numeric" });
}

/**
 * 첫 화면의 저장된 사건 목록. 기관 구성원으로 들어온 경우에만 보이고, 같은 기관 사건만 나온다.
 * 열면 저장해 둔 조사 결과(근거 카드·채택)로 바로 이어서 검토한다.
 */
export default function SavedCases({ onOpen }: { onOpen: (run: StoredRun) => void }) {
  const org = useCaseOrg();
  const [cases, setCases] = useState<CaseSummary[] | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (orgId: string) => {
    try {
      setCases(await listCases(orgId));
    } catch {
      setNotice("저장된 사건을 불러오지 못했어요.");
    }
  }, []);

  useEffect(() => {
    if (org) void load(org.id);
  }, [org, load]);

  if (!org || !cases || cases.length === 0) {
    return notice ? <p role="alert" className="text-center text-[0.84rem] text-amber-700">{notice}</p> : null;
  }

  async function open(id: string) {
    setOpening(id);
    setNotice(null);
    try {
      const run = await loadLatestRun(id);
      if (run) onOpen(run);
      else setNotice("이 사건에는 저장된 조사 결과가 없어요.");
    } catch {
      setNotice("사건을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    } finally {
      setOpening(null);
    }
  }

  async function remove(id: string) {
    // 한 번 더 눌러야 지운다 (되돌릴 수 없으므로)
    if (confirming !== id) return setConfirming(id);
    setConfirming(null);
    try {
      await deleteCase(id);
      setCases((current) => current?.filter((c) => c.id !== id) ?? null);
    } catch {
      setNotice("지우지 못했어요.");
    }
  }

  return (
    <section aria-labelledby="saved-cases-title" className="rise-in [--rise-delay:270ms] text-left">
      <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
        <h2 id="saved-cases-title" className="text-[0.92rem] font-bold text-[#0f1b3d]">이어서 검토하기</h2>
        <p className="text-[0.76rem] text-gray-400">{org.name}에 저장된 조사 결과</p>
      </div>
      {notice && <p role="alert" className="mb-2 px-1 text-[0.84rem] text-amber-700">{notice}</p>}
      <ul className="flex flex-col gap-2">
        {cases.map((c) => {
          const code = c.country ? countryFlagCode(c.country.split(/\s*·\s*/)[0]) : null;
          return (
            <li key={c.id} className="flex items-center gap-2 rounded-2xl border border-gray-200 bg-white pr-3 transition-colors hover:border-brand-blue">
              <button
                type="button"
                onClick={() => open(c.id)}
                disabled={opening !== null}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-2xl px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-wait"
              >
                {code && <span aria-hidden="true" className={`fi fi-${code} flex-none rounded-sm text-xl ring-1 ring-gray-200`} />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[0.95rem] font-semibold text-[#0f1b3d]">{c.title}</span>
                  <span className="block text-[0.78rem] text-gray-500">{opening === c.id ? "여는 중…" : `${fmtDate(c.updatedAt)} 저장`}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => remove(c.id)}
                onBlur={() => setConfirming((current) => (current === c.id ? null : current))}
                className={[
                  "flex-none cursor-pointer rounded-md px-2 py-1 text-[0.8rem] font-medium",
                  confirming === c.id ? "bg-red-50 text-red-600" : "text-gray-400 hover:text-gray-700",
                ].join(" ")}
              >
                {confirming === c.id ? "정말 지우기" : "지우기"}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
