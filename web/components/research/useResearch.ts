"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import { RESEARCH_ENDPOINT, parseNdjsonChunk } from "@/lib/research/researchApi";
import { collectOriginalChunk, type PartialOriginal } from "@/lib/research/originalChunks";
import type { DocRow, EvidenceCard, IssueSupport, ResearchEvent, ResearchInput, Stage } from "@/lib/research/types";
import type { ResearchResult } from "@/lib/research/reuse";
import { authFetch } from "@/lib/access/client";

export type StageStatus = "wait" | "run" | "done";

export interface ResearchState {
  status: "idle" | "running" | "done" | "error" | "stopped";
  stages: Record<"plan" | "discover" | "collect", { status: StageStatus; detail?: string }>;
  plans: Record<string, { caseTypes: string[]; queries: string[]; editions: string[] }>;
  docs: DocRow[];
  cards: EvidenceCard[];
  originals: Readonly<Record<string, Blob>>;
  support: IssueSupport[];
  logs: string[];
  error: { code: string; message: string } | null;
  elapsedMs: number | null;
  /** 이전 조사에서 가져온 카드 id — 이번 조사의 중복 제거 목록(keptIds)에 없어도 남긴다 */
  carriedIds: string[];
}

const INITIAL: ResearchState = {
  status: "idle",
  stages: { plan: { status: "wait" }, discover: { status: "wait" }, collect: { status: "wait" } },
  plans: {},
  docs: [],
  cards: [],
  originals: {},
  support: [],
  logs: [],
  error: null,
  elapsedMs: null,
  carriedIds: [],
};

const ALL_DONE: ResearchState["stages"] = { plan: { status: "done" }, discover: { status: "done" }, collect: { status: "done" } };

type Action =
  | { type: "start"; base?: ResearchResult }
  | { type: "stop" }
  | { type: "original"; digest: string; blob: Blob }
  | { type: "event"; e: Exclude<ResearchEvent, { type: "original" }> }
  | { type: "fail"; code: string; message: string };

const STAGE_KEY: Partial<Record<Stage, keyof ResearchState["stages"]>> = { plan: "plan", discover: "discover", collect: "collect" };

export function reduce(s: ResearchState, a: Action): ResearchState {
  if (a.type === "start") {
    // base: 바뀐 쟁점만 다시 조사할 때, 그대로인 쟁점의 이전 결과를 먼저 깔아 둔다
    const b = a.base;
    return b
      ? { ...INITIAL, status: "running", docs: b.docs, cards: b.cards, support: b.support, plans: b.plans, originals: b.originals, carriedIds: b.cards.map((c) => c.id) }
      : { ...INITIAL, status: "running" };
  }
  if (a.type === "stop") return s.status === "running" ? { ...s, status: "stopped" } : s;
  if (a.type === "fail") return { ...s, status: "error", error: { code: a.code, message: a.message } };
  if (a.type === "original") return { ...s, originals: { ...s.originals, [a.digest]: a.blob } };
  const e = a.e;
  switch (e.type) {
    case "stage": {
      const key = STAGE_KEY[e.stage];
      if (!key) return s;
      return { ...s, stages: { ...s.stages, [key]: { status: e.status === "start" ? "run" : "done", detail: e.detail } } };
    }
    case "plan":
      return { ...s, plans: { ...s.plans, [e.issueId]: { caseTypes: e.caseTypes, queries: e.queries, editions: e.editions } } };
    case "doc": {
      const i = s.docs.findIndex(d => (d.key ?? d.url) === (e.row.key ?? e.row.url));
      // 같은 문서가 이전 결과(다른 쟁점)에도 있으면 관련 쟁점을 합친다
      const docs = i === -1 ? [...s.docs, e.row]
        : s.docs.map((d, k) => (k === i ? { ...d, ...e.row, issueIds: [...new Set([...d.issueIds, ...e.row.issueIds])] } : d));
      return { ...s, docs };
    }
    case "card":
      return s.cards.some((c) => c.id === e.card.id) ? s : { ...s, cards: [...s.cards, e.card] };
    case "doc_meta":
      return { ...s, cards: s.cards.map(card => card.docId === e.docId && card.sha256 === e.sha256
        ? { ...card, meta: e.meta } : card) };
    case "card_annotations":
      return { ...s, cards: s.cards.map(card => card.id === e.id && card.sha256 === e.sha256
        ? { ...card, purpose: undefined, annotationReview: undefined, ...e.annotations } : card) };
    case "support": {
      // 이번에 조사한 쟁점의 지지도만 바꾸고, 이전 결과에서 가져온 쟁점의 지지도는 둔다
      const updated = new Set(e.support.map((x) => x.issueId));
      return { ...s, support: [...s.support.filter((x) => !updated.has(x.issueId)), ...e.support] };
    }
    case "log":
      return { ...s, logs: [...s.logs.slice(-49), e.message] };
    case "error":
      return { ...s, error: { code: e.code, message: e.message } };
    case "done": {
      // 최종 목록에는 중복 제거를 통과한 카드만 남긴다.
      const kept = new Set([...e.keptIds, ...s.carriedIds]);
      const cards = e.keptIds.length === 0 && s.error ? s.cards : s.cards.filter((c) => kept.has(c.id));
      const hashes = new Set(cards.map(card => card.sha256));
      const originals = Object.fromEntries(Object.entries(s.originals).filter(([digest]) => hashes.has(digest)));
      return { ...s, cards, originals, status: s.error && cards.length === 0 ? "error" : "done", elapsedMs: e.elapsedMs };
    }
  }
}

const HTTP_MESSAGE: Record<number, string> = {
  400: "보낼 수 없는 내용이 있어요. 개인정보가 가려졌는지, 국가·쟁점이 있는지 확인해 주세요.",
  403: "허용되지 않은 요청이에요.",
  413: "쟁점 내용이 너무 길어요.",
  429: "조사 요청이 많아요. 잠시 후 다시 시도해 주세요.",
  503: "조사 서버 설정이 아직 안 되어 있어요(API 키).",
};

/** 조사를 시작하고 서버 스트림(NDJSON)을 상태로 모은다. 화면을 떠나면 연결을 끊는다. */
export function useResearch(
  input: ResearchInput | null,
  saved?: Pick<ResearchState, "status" | "docs" | "cards" | "error" | "elapsedMs"> & Partial<Pick<ResearchState, "support" | "plans" | "originals">>,
) {
  // saved: 저장해 둔(또는 이전에 끝낸) 조사 결과를 다시 열 때 — 진행 단계는 모두 끝난 것으로 둔다
  const [state, dispatch] = useReducer(reduce, saved, (s) =>
    s ? { ...INITIAL, ...s, stages: ALL_DONE } : INITIAL,
  );
  const abortRef = useRef<AbortController | null>(null);

  /**
   * 조사를 시작한다. partial이 있으면 바뀐 쟁점(request)만 조사하고, 그대로인 쟁점의 결과(base)는 이어 쓴다.
   * partial 없이 부르면 처음부터 모든 쟁점을 조사한다("다시 조사하기").
   */
  const start = useCallback(async (partial?: { request: ResearchInput; base: ResearchResult }) => {
    if (!input) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    dispatch({ type: "start", base: partial?.base });
    let res: Response;
    try {
      res = await authFetch(RESEARCH_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(partial?.request ?? input),
        signal: ctrl.signal,
      });
    } catch {
      if (!ctrl.signal.aborted) dispatch({ type: "fail", code: "network", message: "서버에 연결하지 못했어요." });
      return;
    }
    if (!res.ok || !res.body) {
      dispatch({ type: "fail", code: `http_${res.status}`, message: HTTP_MESSAGE[res.status] ?? "조사를 시작하지 못했어요." });
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let sawDone = false;
    const partials = new Map<string, PartialOriginal>();
    const applyEvents = (events: ResearchEvent[]) => {
      for (const e of events) {
        if (e.type === "original") {
          const blob = collectOriginalChunk(partials, e);
          if (blob) dispatch({ type: "original", digest: e.sha256, blob });
        } else {
          if (e.type === "done") sawDone = true;
          dispatch({ type: "event", e });
        }
      }
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (ctrl.signal.aborted) return;
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { events, rest } = parseNdjsonChunk(buffer);
        buffer = rest;
        applyEvents(events);
      }
      applyEvents(parseNdjsonChunk(buffer + "\n").events);
    } catch {
      if (ctrl.signal.aborted) return;
    }
    if (!sawDone && !ctrl.signal.aborted) {
      dispatch({ type: "fail", code: "stream_cut", message: "연결이 중간에 끊겼어요. 지금까지 찾은 근거는 남아 있어요." });
    }
  }, [input]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    dispatch({ type: "stop" });
  }, []);

  return { state, start, stop };
}
