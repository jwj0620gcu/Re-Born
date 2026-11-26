"use client";

import { useEffect, useState, type ReactNode } from "react";
import { deleteCase, listCases, loadLatestRun, type CasePage, type StoredRun } from "@/lib/caseStore/store";
import { useCaseOrg } from "@/lib/caseStore/useCaseOrg";
import { countryFlagCode } from "@/lib/countryFlags";
import "flag-icons/css/flag-icons.min.css";

const COLLAPSED_KEY = "record.historySidebar.collapsed";

const dateLabel = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "short", day: "numeric" });

export default function SavedCases({ children, onOpen }: {
  children: ReactNode;
  onOpen: (run: StoredRun) => void;
}) {
  const org = useCaseOrg();
  const orgId = org?.id;
  const [page, setPage] = useState<CasePage | null>(null);
  const [expanded, setExpanded] = useState(false);
  // 데스크톱에서 접어 둔 상태는 다음 방문에도 유지한다
  const [collapsed, setCollapsed] = useState(() => typeof window !== "undefined" && window.localStorage.getItem(COLLAPSED_KEY) === "1");
  const [opening, setOpening] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!orgId) return;
    let active = true;
    setPage(null);
    setNotice(null);
    listCases(orgId).then(result => {
      if (active) setPage(result);
    }, () => {
      if (active) setNotice("이전 조사를 불러오지 못했어요.");
    });
    return () => { active = false; };
  }, [orgId, reload]);

  async function loadMore() {
    if (!orgId || page?.nextOffset == null) return;
    setLoadingMore(true);
    setNotice(null);
    try {
      const next = await listCases(orgId, page.nextOffset);
      setPage(current => {
        if (!current) return next;
        const seen = new Set(current.cases.map(item => item.id));
        return { ...next, cases: [...current.cases, ...next.cases.filter(item => !seen.has(item.id))] };
      });
    } catch {
      setNotice("이전 기록을 더 불러오지 못했어요.");
    } finally {
      setLoadingMore(false);
    }
  }

  async function open(id: string) {
    setOpening(id);
    setNotice(null);
    try {
      const run = await loadLatestRun(id);
      if (run) onOpen(run);
      else setNotice("이 조사 기록을 찾을 수 없어요.");
    } catch {
      setNotice("조사 결과를 열지 못했어요. 다시 시도해 주세요.");
    } finally {
      setOpening(null);
    }
  }

  async function remove(id: string) {
    if (confirming !== id) {
      setConfirming(id);
      return;
    }
    setConfirming(null);
    setRemoving(id);
    setNotice(null);
    try {
      await deleteCase(id);
      setPage(current => current && {
        cases: current.cases.filter(item => item.id !== id),
        nextOffset: current.nextOffset === null ? null : current.nextOffset - 1,
      });
    } catch {
      setNotice("조사 기록을 지우지 못했어요.");
    } finally {
      setRemoving(null);
    }
  }

  function toggleCollapsed() {
    setCollapsed(current => {
      const next = !current;
      try {
        if (next) window.localStorage.setItem(COLLAPSED_KEY, "1");
        else window.localStorage.removeItem(COLLAPSED_KEY);
      } catch {
        // 저장이 막힌 브라우저에서는 이번 방문 동안만 유지한다
      }
      return next;
    });
  }

  const busy = opening !== null || removing !== null || loadingMore;

  return (
    <div className="lg:flex lg:min-h-dvh">
      {org && (
        <aside aria-label="이전 조사" className={`min-w-0 border-b border-[#dce5f1] bg-[#f6f8fc] lg:sticky lg:top-0 lg:flex lg:h-dvh lg:shrink-0 lg:flex-col lg:border-r lg:border-b-0 lg:transition-[width] lg:duration-200 motion-reduce:transition-none ${collapsed ? "lg:w-14" : "lg:w-64 xl:w-72"}`}>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls="saved-research-history"
            onClick={() => setExpanded(current => !current)}
            className="flex min-h-11 w-full cursor-pointer items-center justify-between px-4 text-left text-sm font-bold text-[#0f1b3d] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-blue lg:hidden"
          >
            이전 조사
            <span aria-hidden="true" className={`mr-0.5 size-2 border-r-2 border-b-2 border-current ${expanded ? "translate-y-0.5 rotate-225" : "-translate-y-0.5 rotate-45"}`} />
          </button>
          <div className={`hidden items-center pt-5 lg:flex ${collapsed ? "justify-center" : "justify-between pr-3 pl-5"}`}>
            {!collapsed && <h2 className="text-sm font-bold text-[#0f1b3d]">이전 조사</h2>}
            <button
              type="button"
              aria-expanded={!collapsed}
              aria-controls="saved-research-history"
              aria-label={collapsed ? "이전 조사 펼치기" : "이전 조사 접기"}
              title={collapsed ? "이전 조사 펼치기" : "이전 조사 접기"}
              onClick={toggleCollapsed}
              className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-slate-600 hover:bg-[#e3ebf7] hover:text-[#0f1b3d] focus-visible:outline-2 focus-visible:outline-brand-blue"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
                <path d="M7.5 3.5v13" />
                {collapsed ? <path d="m11 8 2 2-2 2" /> : <path d="m13 8-2 2 2 2" />}
              </svg>
            </button>
          </div>
          <div id="saved-research-history" className={`min-h-0 flex-col lg:flex-1 ${expanded ? "flex" : "hidden"} ${collapsed ? "lg:hidden" : "lg:flex"}`}>
            <div className="px-4 pt-1 pb-3 lg:px-5 lg:pt-0 lg:pb-4">
              <p className="truncate text-xs text-slate-600" title={org.name}>{org.name}</p>
            </div>
            <div className="max-h-[55dvh] min-h-0 overflow-y-auto overscroll-contain px-3 pb-4 lg:max-h-none lg:flex-1">
              {notice && <p role="alert" className="px-2 py-2 text-sm text-amber-800">{notice}</p>}
              {page === null && (
                notice ? (
                  <button type="button" onClick={() => setReload(current => current + 1)} className="cursor-pointer rounded-md px-2 py-2 text-sm font-semibold text-brand-blue focus-visible:outline-2 focus-visible:outline-brand-blue">
                    다시 불러오기
                  </button>
                ) : <p role="status" className="px-2 py-2 text-sm text-slate-600">이전 조사를 불러오는 중…</p>
              )}
              {page?.cases.length === 0 && <p className="px-2 py-2 text-sm text-slate-600">저장된 조사가 없어요.</p>}
              <ul className="flex flex-col divide-y divide-[#e4eaf3]">
                {page?.cases.map(item => {
                  const country = item.country?.split(/\s*·\s*/)[0];
                  const code = country ? countryFlagCode(country) : undefined;
                  const updated = new Date(item.updatedAt);
                  return (
                    <li key={item.id} className="py-0.5">
                      <div className="group flex min-w-0 items-center rounded-lg hover:bg-[#eaf0fa] focus-within:bg-[#eaf0fa]">
                      <button
                        type="button"
                        onClick={() => open(item.id)}
                        disabled={busy}
                        aria-busy={opening === item.id}
                        title={item.title}
                        className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-wait"
                      >
                        <span aria-hidden="true" className="mt-0.5 flex h-4 w-5 shrink-0 items-center justify-center">
                          {code ? <span className={`fi fi-${code} rounded-xs text-sm ring-1 ring-black/10`} /> : <span className="h-0.5 w-2.5 rounded-full bg-slate-400" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm leading-5 font-semibold text-[#0f1b3d]">{item.title}</span>
                          <span className="block text-xs leading-4 text-slate-600">
                            {opening === item.id ? "여는 중…" : <time dateTime={item.updatedAt}>{dateLabel.format(updated)}</time>}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(item.id)}
                        onBlur={() => setConfirming(current => current === item.id ? null : current)}
                        disabled={busy}
                        aria-label={confirming === item.id ? `${item.title} 정말 지우기` : `${item.title} 지우기`}
                        className={`mr-1 min-h-9 shrink-0 cursor-pointer rounded-md px-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-blue disabled:cursor-wait ${confirming === item.id ? "bg-red-50 text-red-700" : "text-slate-600 hover:text-red-700 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100"}`}
                      >
                        {confirming === item.id ? "정말 지우기" : "지우기"}
                      </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {page?.nextOffset != null && (
                <button type="button" onClick={loadMore} disabled={busy} className="mt-2 min-h-10 w-full cursor-pointer rounded-lg px-2 text-left text-sm font-semibold text-brand-blue hover:bg-[#eaf0fa] focus-visible:outline-2 focus-visible:outline-brand-blue disabled:cursor-wait">
                  {loadingMore ? "불러오는 중…" : "이전 기록 더 보기"}
                </button>
              )}
            </div>
          </div>
        </aside>
      )}
      <div className="min-w-0 lg:flex-1">{children}</div>
    </div>
  );
}
