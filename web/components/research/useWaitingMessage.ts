"use client";

import { useEffect, useState } from "react";
import type { ResearchState } from "./useResearch";

/** 지금 하고 있는 일에 맞춘 문구 — 사이사이 응원 문구를 섞어 번갈아 보여 준다 */
const STAGE_MESSAGE = {
  plan: "검색할 기관과 연도판을 고르고 있어요",
  discover: "쟁점에 관련된 자료를 찾고 있어요",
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
/** 문서를 이만큼 처리하면 응원 문구 대신 보여 준다 */
const ALMOST_DONE = ["거의 다 됐어요!", "마지막 문서를 확인하고 있어요"];
const ALMOST_DONE_RATIO = 0.85;
/** 문구가 바뀌는 간격. globals.css의 research-msg-cycle 길이와 같아야 한다 */
export const WAITING_MESSAGE_MS = 3400;

function currentStage(state: ResearchState): keyof typeof STAGE_MESSAGE {
  if (state.stages.collect.status === "run") return "collect";
  if (state.stages.discover.status === "run") return "discover";
  if (state.stages.plan.status !== "done") return "plan";
  return state.stages.discover.status === "done" ? "collect" : "discover";
}

/** 찾기가 끝난 뒤, 찾은 문서 중 읽었거나 열지 못한 문서의 비율 */
function handledRatio(state: ResearchState): number {
  if (state.stages.discover.status !== "done" || state.docs.length === 0) return 0;
  return state.docs.filter(doc => doc.level.kind === "read" || doc.level.kind === "failed").length / state.docs.length;
}

/** 조사 중에 번갈아 보여 줄 문구와, 문구가 바뀔 때마다 달라지는 key */
export function useWaitingMessage(state: ResearchState, running: boolean): { message: string; key: number } {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTick(value => value + 1), WAITING_MESSAGE_MS);
    return () => clearInterval(timer);
  }, [running]);

  const waitedSec = (tick * WAITING_MESSAGE_MS) / 1000;
  const cheers = handledRatio(state) >= ALMOST_DONE_RATIO ? ALMOST_DONE : (CHEERS.find(group => waitedSec < group.until) ?? CHEERS[0]).lines;
  // 단계 문구 → 응원 문구 → 단계 문구 → 응원 문구 순서
  const message = tick % 2 === 0 ? STAGE_MESSAGE[currentStage(state)] : cheers[Math.floor(tick / 2) % cheers.length];
  return { message, key: tick };
}
