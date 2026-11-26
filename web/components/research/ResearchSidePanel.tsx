"use client";

import { useEffect, useState, type ReactNode } from "react";
import PersonaOrb from "@/components/interview/PersonaOrb";
import type { DocLevel, DocRow } from "@/lib/research/types";
import type { ResearchState } from "./useResearch";

/** 지금 하고 있는 일에 맞춘 문구 — 사이사이 응원 문구를 섞어 번갈아 보여 준다 */
const STAGE_MESSAGE = {
  plan: "검색할 기관과 연도판을 고르고 있어요",
  discover: "관련 COI 문서를 찾고 있어요",
  collect: "근거가 될 문단을 고르고 있어요",
} as const;
/** 기다린 시간에 따라 바뀌는 응원 문구. until(초)까지 그 묶음을 돌려 가며 보여 준다 */
const CHEERS: { until: number; lines: string[] }[] = [
  { until: 40, lines: [
    "지금 열심히 찾고 있어요",
    "믿을 만한 기관 자료부터 살펴보고 있어요",
    "쟁점마다 맞는 자료를 고르고 있어요",
  ] },
  { until: 120, lines: [
    "더 나은 자료가 있는지 계속 찾는 중이에요",
    "원문을 한 문단씩 꼼꼼히 읽고 있어요",
    "사건 시기에 맞는 자료인지 확인하고 있어요",
    "조금만 기다려 주세요!",
  ] },
  { until: Infinity, lines: [
    "꼼꼼히 보느라 시간이 조금 걸리고 있어요",
    "아직 읽을 문서가 남아 있어요",
    "찾은 근거는 오른쪽에서 먼저 보실 수 있어요",
    "끝까지 놓치지 않고 살펴볼게요",
  ] },
];
/** 쟁점 평균 진행률이 이만큼 넘으면 응원 문구 대신 보여 준다 */
const ALMOST_DONE = ["거의 다 됐어요!", "마지막 문서를 확인하고 있어요"];
const ALMOST_DONE_PCT = 85;
const MESSAGE_MS = 3400;

const LEVEL_LABEL: Record<DocLevel["kind"], { text: string; tone: string }> = {
  found: { text: "검색 결과", tone: "bg-gray-100 text-gray-500" },
  failed: { text: "열지 못함", tone: "bg-primary-lightest text-primary-deep" },
  collected: { text: "수집됨", tone: "bg-secondary-50 text-brand-blue" },
  read: { text: "읽음", tone: "bg-emerald-50 text-emerald-700" },
};

function currentStage(state: ResearchState): keyof typeof STAGE_MESSAGE {
  if (state.stages.collect.status === "run") return "collect";
  if (state.stages.discover.status === "run") return "discover";
  if (state.stages.plan.status !== "done") return "plan";
  return state.stages.discover.status === "done" ? "collect" : "discover";
}

/** 쟁점별 진행률: 계획 15% → 문서 찾기 35% → 문서를 하나씩 처리할 때마다 나머지를 채운다 */
function issueProgress(state: ResearchState, issueId: string, finished: boolean): number {
  if (finished) return 100;
  const { plan, discover } = state.stages;
  if (plan.status !== "done") return plan.status === "run" ? 5 : 0;
  if (discover.status !== "done") return 15 + (discover.status === "run" ? 10 : 0);
  const docs = state.docs.filter(doc => doc.issueIds.includes(issueId));
  if (!docs.length) return 35;
  const handled = docs.filter(doc => doc.level.kind === "read" || doc.level.kind === "failed").length;
  return Math.min(99, Math.round(35 + (65 * handled) / docs.length));
}

export default function ResearchSidePanel({ state, running, issues, cardCounts, statusLine, actions, onReviewSource }: {
  state: ResearchState;
  running: boolean;
  issues: { id: string; text: string }[];
  cardCounts: ReadonlyMap<string, number>;
  /** "조사 완료 · 70초" 같은 상태 한 줄 */
  statusLine: string;
  /** 조사 중지·다시 조사하기 버튼 */
  actions?: ReactNode;
  onReviewSource: (doc: DocRow) => void;
}) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTick(value => value + 1), MESSAGE_MS);
    return () => clearInterval(timer);
  }, [running]);

  const finished = state.status === "done";
  const stageMessage = STAGE_MESSAGE[currentStage(state)];
  // 단계 문구 → 응원 문구 → 단계 문구 → 응원 문구 순서
  const progress = issues.length ? issues.reduce((sum, issue) => sum + issueProgress(state, issue.id, finished), 0) / issues.length : 0;
  const waitedSec = (tick * MESSAGE_MS) / 1000;
  const cheers = progress >= ALMOST_DONE_PCT ? ALMOST_DONE : (CHEERS.find(group => waitedSec < group.until) ?? CHEERS[0]).lines;
  const cheer = cheers[Math.floor(tick / 2) % cheers.length];
  const message = tick % 2 === 0 ? stageMessage : cheer;
  const headline = running ? message
    : finished ? "조사를 마쳤어요."
    : state.status === "stopped" ? "조사를 멈췄어요."
    : state.cards.length ? "조사를 일부만 마쳤어요." : "조사를 마치지 못했어요.";
  const docs = [...state.docs].reverse();

  return (
    <section aria-label="COI 조사 진행 상황"
      className="flex flex-col gap-5 rounded-3xl border border-secondary-100 bg-white/90 p-5 shadow-[0_14px_40px_-24px_rgb(15_27_61/0.35)] backdrop-blur lg:sticky lg:top-6">
      <div className="flex flex-col items-center gap-4 pt-2 text-center">
        <div className="relative flex size-[120px] items-center justify-center">
          {running && <span className="research-ring absolute inset-0 rounded-full" aria-hidden="true" />}
          {/* 조사 중: 구슬은 멈추고 고리만 돈다 → 끝나면 고리가 사라지고 구슬이 움직인다 */}
          <PersonaOrb size={92} still={running} />
        </div>
        <div aria-live="polite">
          <p key={running ? tick : headline} style={running ? { animationDuration: `${MESSAGE_MS}ms` } : undefined}
            className={`${running ? "research-msg-cycle" : "research-msg"} text-[1.15rem] font-bold tracking-[-0.02em] text-[#0f1b3d] [word-break:keep-all]`}>{headline}</p>
          <p className="mt-1 text-[0.85rem] leading-relaxed text-gray-500 [word-break:keep-all]">
            {running ? "찾는 대로 오른쪽에 근거 문단이 추가돼요." : (
              <>근거 문단 {state.cards.length}개를 찾았어요.<br />오른쪽에서 채택할 문단을 골라 주세요.</>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <span className={`rounded-full px-3 py-1 text-xs font-bold ${running ? "bg-secondary-50 text-brand-blue" : finished ? "bg-emerald-50 text-emerald-800" : "bg-primary-lightest text-primary-deep"}`}>{statusLine}</span>
          {actions}
        </div>
      </div>

      {/* 쟁점별 검색 진행 */}
      <ul className="flex flex-col gap-3.5">
        {issues.map(issue => {
          const pct = issueProgress(state, issue.id, finished);
          return (
            <li key={issue.id}>
              <div className="flex items-center gap-2 text-[0.85rem] font-semibold text-gray-700">
                <svg className="size-4 flex-none text-brand-blue" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>
                <span className="min-w-0 flex-1 truncate" title={issue.text}>{issue.text}</span>
                <span className="flex-none text-[0.75rem] font-bold tabular-nums text-brand-blue">{pct >= 100 ? "완료" : `${pct}%`}</span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-gray-100">
                <div className="h-full rounded-full bg-brand-blue transition-[width] duration-300 ease-out" style={{ width: `${pct}%` }} />
              </div>
            </li>
          );
        })}
      </ul>

      {/* 찾은 문서 */}
      <div>
        <p className="mb-2 text-[0.78rem] font-bold text-gray-400">찾은 문서 {docs.length}개</p>
        {docs.length === 0 ? (
          <div className="research-skeleton h-[52px] rounded-xl" aria-hidden="true" />
        ) : (
          <ul className="flex max-h-[min(46vh,440px)] flex-col gap-2 overflow-y-auto pr-0.5">
            {docs.map(doc => {
              const level = LEVEL_LABEL[doc.level.kind];
              const count = doc.docId ? cardCounts.get(doc.docId) ?? 0 : 0;
              return (
                <li key={doc.key ?? doc.url} className="evidence-in flex items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2.5">
                  <span className="flex size-8 flex-none items-center justify-center rounded-lg bg-secondary-50 text-brand-blue" aria-hidden="true">
                    <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8Z" />
                      <path d="M14 3v5h5M9 13h6M9 17h4" />
                    </svg>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.85rem] font-semibold text-gray-700" title={doc.title || doc.url}>{doc.title || doc.url}</span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[0.72rem] text-gray-400">
                      <span className={`flex-none whitespace-nowrap rounded px-1.5 py-px font-bold ${level.tone}`}>{level.text}</span>
                      <span className="min-w-0 truncate">{doc.publisher ?? ""}</span>
                    </span>
                  </span>
                  {count > 0 && (
                    <button type="button" onClick={() => onReviewSource(doc)}
                      className="flex-none cursor-pointer rounded-lg bg-secondary-50 px-2 py-1 text-[0.72rem] font-bold text-brand-blue hover:bg-secondary-100 focus-visible:outline-2 focus-visible:outline-brand-blue">
                      근거 {count}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
