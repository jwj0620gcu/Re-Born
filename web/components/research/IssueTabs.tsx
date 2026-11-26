"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface IssueTab {
  id: string;
  label: string;
  /** 마우스를 올리면 보이는 쟁점 문장 */
  text: string;
  count: number;
}

/**
 * 쟁점별 보기 — 밑줄 탭. 고른 탭은 파란 글씨 + 파란 밑줄, 나머지는 회색 글씨, 아래에 옅은 회색 기준선.
 * 탭이 적으면 칸을 나눠 가로를 채우고, 많아서 넘치면 가로로 밀리며 오른쪽에 › 버튼이 생긴다.
 */
export default function IssueTabs({ tabs, selected, onSelect }: {
  tabs: IssueTab[];
  selected: string;
  onSelect: (id: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);

  const check = useCallback(() => {
    const el = scroller.current;
    if (el) setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [check, tabs.length]);

  // 고른 탭이 가려져 있으면 보이게 민다
  useEffect(() => {
    scroller.current?.querySelector<HTMLElement>("[aria-pressed='true']")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);

  return (
    <div className="relative mb-4">
      <div ref={scroller} role="group" aria-label="쟁점별 보기" onScroll={check}
        className="flex overflow-x-auto border-b-2 border-gray-200 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map(tab => {
          const on = tab.id === selected;
          return (
            <button key={tab.id} type="button" aria-pressed={on} onClick={() => onSelect(tab.id)} title={tab.text}
              className={`relative flex min-w-max flex-1 flex-col items-center whitespace-nowrap px-5 pb-2.5 pt-1 text-[0.95rem] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-secondary-700 ${on ? "font-bold text-brand-blue" : "font-semibold text-gray-500 hover:text-gray-800"}`}>
              {tab.label}
              {/* 근거 수는 쟁점 이름 아래 작은 글씨로 */}
              <span className={`mt-0.5 text-xs font-semibold tabular-nums ${on ? "text-brand-blue/70" : "text-gray-400"}`}>전체 근거 {tab.count}개</span>
              {/* 고른 탭의 파란 밑줄 — 회색 기준선 위에 겹친다 */}
              <span aria-hidden="true" className={`absolute inset-x-0 -bottom-[2px] h-[3px] rounded-full transition-colors ${on ? "bg-brand-blue" : "bg-transparent"}`} />
            </button>
          );
        })}
      </div>
      {more && (
        <button type="button" aria-label="쟁점 탭 더 보기"
          onClick={() => scroller.current?.scrollBy({ left: scroller.current.clientWidth * 0.6, behavior: "smooth" })}
          className="absolute inset-y-0 right-0 flex items-center bg-gradient-to-l from-white via-white to-transparent pb-1 pl-8 pr-1 text-gray-600 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-secondary-700">
          <span className="border-l border-gray-300 py-1.5 pl-2">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </span>
        </button>
      )}
    </div>
  );
}
