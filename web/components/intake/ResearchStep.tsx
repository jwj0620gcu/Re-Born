"use client";

import { useEffect, useMemo, useState } from "react";
import StepShell from "./StepShell";
import PersonaOrb from "@/components/interview/PersonaOrb";
import EvidenceCard, { type Judgment } from "@/components/research/EvidenceCard";
import { buildEvidenceZip } from "@/components/research/evidencePackage";
import { useResearch, type StageStatus } from "@/components/research/useResearch";
import { MAX_ISSUES } from "@/lib/research/researchApi";
import { researchIssues } from "@/lib/caseConditions";
import { pctTone } from "@/lib/research/score";
import type { DocRow, ResearchInput } from "@/lib/research/types";
import { downloadBlob } from "@/lib/zip";

const STAGES: { key: "plan" | "discover" | "collect"; label: string; hint: string }[] = [
  { key: "plan", label: "검색 계획", hint: "쟁점 → 기관·연도판·검색어" },
  { key: "discover", label: "문서 발견", hint: "웹에서 후보 문서 찾기" },
  { key: "collect", label: "수집·추출·선별", hint: "원문 봉인 → 문단 추출 → 의미검색 → 근거 선별·번역" },
];

const STAGE_FAIL_LABEL: Record<string, string> = { access: "접근", collect: "수집", extract: "추출", rank: "의미검색", select: "선별", discover: "발견", plan: "계획" };

function levelText(row: DocRow): { text: string; tone: string } {
  const l = row.level;
  if (l.kind === "found") return { text: "검색 결과만", tone: "bg-gray-100 text-gray-500" };
  if (l.kind === "failed") return { text: `미접근 · ${STAGE_FAIL_LABEL[l.stage] ?? l.stage}: ${l.reason}`, tone: "bg-red-50 text-red-700" };
  if (l.kind === "collected") return { text: "수집됨 · 읽는 중", tone: "bg-secondary-50 text-brand-blue" };
  return { text: l.pct >= 100 ? "원문 전체 열람" : `원문 일부 ${l.pct}% 열람`, tone: "bg-green-50 text-green-700" };
}

function StageDot({ status }: { status: StageStatus }) {
  if (status === "done")
    return (
      <span className="flex size-5 flex-none items-center justify-center rounded-full bg-brand-blue text-white" aria-hidden="true">
        <svg className="size-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="m5 12 5 5 9-10" />
        </svg>
      </span>
    );
  if (status === "run") return <span className="research-ring size-5 flex-none rounded-full" aria-hidden="true" />;
  return <span className="size-5 flex-none rounded-full border-2 border-gray-200" aria-hidden="true" />;
}

/**
 * ⑦ COI 조사 진행(2단계) + 근거 카드 검토(3단계) 화면.
 * 왼쪽: 단계별 진행·찾은 문서와 확인 수준 / 오른쪽: 쟁점별 근거 카드(원문·번역·%·원문/PDF 바로가기·판정·채택).
 */
export default function ResearchStep({
  issues: rawIssues,
  exportIssues: rawExportIssues,
  conditions,
  onBack,
}: {
  /** 화면 표시용 원문 */
  issues: string[];
  /** 서버·ZIP 등 외부로 나가는 값 — maskOutbound를 거친 마스킹본 */
  exportIssues: string[];
  /** 마스킹을 거친 사건 조건 */
  conditions: { country: string | null; region: string | null; period: string | null };
  onBack: () => void;
}) {
  // 쟁점이 없으면 기본 쟁점으로 — 화면·전송 목록을 같은 규칙으로 맞춰 번호가 어긋나지 않게
  const issues = useMemo(() => researchIssues(rawIssues), [rawIssues]);
  const exportIssues = useMemo(() => researchIssues(rawExportIssues), [rawExportIssues]);
  const input: ResearchInput | null = useMemo(() => {
    if (!conditions.country) return null;
    return {
      issues: exportIssues.slice(0, MAX_ISSUES).map((text, i) => ({ id: String(i + 1), text })),
      country: conditions.country,
      region: conditions.region,
      period: conditions.period,
    };
  }, [exportIssues, conditions.country, conditions.region, conditions.period]);
  const { state, start } = useResearch(input);
  const [adopted, setAdopted] = useState<Set<string>>(new Set());
  const [judgments, setJudgments] = useState<Record<string, Judgment>>({});
  const [activeIssue, setActiveIssue] = useState<string>("all");
  const [sort, setSort] = useState<"pct" | "found">("pct");
  const [saved, setSaved] = useState(false);

  // 화면에 들어오면 한 번 시작한다
  useEffect(() => {
    if (input && state.status === "idle") void start();
  }, [input, state.status, start]);

  const running = state.status === "running";
  const finished = state.status === "done" || state.status === "error";
  const issueLabel = (id: string) => `${id}. ${issues[Number(id) - 1] ?? ""}`;
  const exportLabel = (id: string) => `${id}. ${exportIssues[Number(id) - 1] ?? ""}`;
  const issueIds = input?.issues.map((i) => i.id) ?? [];

  const visible = useMemo(() => {
    const list = state.cards.map((c, order) => ({ c, order })).filter(({ c }) => activeIssue === "all" || c.issueId === activeIssue);
    list.sort((a, b) => (sort === "pct" ? b.c.pct - a.c.pct || a.order - b.order : b.order - a.order));
    return list.map(({ c }) => c);
  }, [state.cards, activeIssue, sort]);

  const docsShown = state.docs.filter((d) => d.level.kind !== "found");
  const foundOnly = state.docs.length - docsShown.length;

  function downloadZip() {
    const items = state.cards.filter((c) => adopted.has(c.id)).map((card) => ({ card, issueLabel: exportLabel(card.issueId), judgment: judgments[card.id] ?? null }));
    if (items.length === 0) return;
    const { blob, filename } = buildEvidenceZip(items, exportIssues);
    downloadBlob(blob, filename);
    setSaved(true);
    setTimeout(() => setSaved(false), 2200);
  }

  function toggle(id: string) {
    setAdopted((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (!input) {
    return (
      <StepShell current="confirm" title={<>조사를 시작할 수 없어요</>} maxWidth={720} onBack={onBack}>
        <p className="rounded-2xl border border-orange-200 bg-orange-50 p-5 text-[0.95rem] leading-relaxed text-orange-800 [word-break:keep-all]">
          출신 국가가 확인되지 않았어요. ‘이전 단계’에서 어시스턴트에게 알려 주세요.
        </p>
      </StepShell>
    );
  }

  const headline = running ? "근거를 찾고 있어요" : state.status === "error" && state.cards.length === 0 ? "조사를 마치지 못했어요" : "조사를 마쳤어요";

  return (
    <StepShell current="confirm" title={null} maxWidth={1240} onBack={onBack}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] lg:items-start">
        {/* ── 왼쪽: 2단계 진행 ── */}
        <section
          aria-label="COI 조사 진행 상황"
          className="flex flex-col gap-5 rounded-3xl border border-secondary-100 bg-white/90 p-5 shadow-[0_14px_40px_-24px_rgb(15_27_61/0.35)] backdrop-blur lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto"
        >
          <div className="flex flex-col items-center gap-3 pt-1 text-center">
            <div className="relative flex size-[96px] items-center justify-center">
              {running && <span className="research-ring absolute inset-0 rounded-full" aria-hidden="true" />}
              <PersonaOrb size={74} still={running} />
            </div>
            <div aria-live="polite">
              <p className="text-[1.1rem] font-bold tracking-[-0.02em] text-[#0f1b3d]">{headline}</p>
              <p className="mt-1 text-[0.82rem] leading-relaxed text-gray-500 [word-break:keep-all]">
                {running
                  ? "보통 3~5분 걸려요. 찾는 대로 오른쪽에 근거 카드가 붙어요."
                  : `근거 카드 ${state.cards.length}개 · 읽은 문서 ${state.docs.filter((d) => d.level.kind === "read").length}건${state.elapsedMs ? ` · ${Math.round(state.elapsedMs / 1000)}초` : ""}`}
              </p>
              {state.error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-[0.8rem] text-red-700 [word-break:keep-all]">{state.error.message}</p>}
              {finished && (
                <button type="button" onClick={() => void start()} className="mt-2 cursor-pointer text-[0.8rem] font-bold text-brand-blue underline-offset-2 hover:underline">
                  다시 조사하기
                </button>
              )}
            </div>
          </div>

          {/* 단계 */}
          <ol className="flex flex-col gap-3">
            {STAGES.map((st) => {
              const s = state.stages[st.key];
              return (
                <li key={st.key} className="flex items-start gap-2.5">
                  <StageDot status={s.status} />
                  <div className="min-w-0">
                    <p className={`text-[0.88rem] font-bold ${s.status === "wait" ? "text-gray-400" : "text-gray-800"}`}>{st.label}</p>
                    <p className="text-[0.75rem] text-gray-500">{s.detail ?? st.hint}</p>
                  </div>
                </li>
              );
            })}
          </ol>

          {/* 쟁점별 계획 요약 */}
          {Object.keys(state.plans).length > 0 && (
            <details className="rounded-xl border border-gray-100 px-3 py-2">
              <summary className="cursor-pointer text-[0.78rem] font-bold text-gray-500">검색 계획 보기 (연도판·검색어)</summary>
              <div className="mt-2 flex flex-col gap-3 text-[0.75rem] text-gray-600">
                {Object.entries(state.plans).map(([id, p]) => (
                  <div key={id}>
                    <p className="font-bold text-gray-700">
                      쟁점 {id} · {p.caseTypes.join(", ")}
                    </p>
                    <ul className="mt-1 list-disc pl-4">
                      {p.queries.map((q) => (
                        <li key={q} className="break-words">{q}</li>
                      ))}
                    </ul>
                  </div>
                ))}
                <div>
                  <p className="font-bold text-gray-700">판본 매트릭스 (사건 시기 + 최신)</p>
                  <ul className="mt-1 list-disc pl-4">
                    {(Object.values(state.plans)[0]?.editions ?? []).map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </details>
          )}

          {/* 문서·확인 수준 */}
          <div>
            <p className="mb-2 text-[0.78rem] font-bold text-gray-400">
              수집 시도 문서 {docsShown.length}건{foundOnly > 0 ? ` · 검색 결과만 ${foundOnly}건` : ""}
            </p>
            {docsShown.length === 0 ? (
              <div className="research-skeleton h-[52px] rounded-xl" aria-hidden="true" />
            ) : (
              <ul className="flex flex-col gap-2">
                {docsShown.map((d) => {
                  const lv = levelText(d);
                  return (
                    <li key={d.url} className="evidence-in rounded-xl border border-gray-200 bg-white px-3 py-2">
                      <a href={d.url} target="_blank" rel="noopener noreferrer" className="block truncate text-[0.82rem] font-semibold text-gray-700 hover:text-brand-blue" title={d.url}>
                        {d.title || d.url}
                      </a>
                      <span className={`mt-1 inline-block max-w-full truncate rounded-md px-1.5 py-0.5 text-[0.68rem] font-bold ${lv.tone}`} title={lv.text}>
                        {lv.text}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {state.logs.length > 0 && (
            <details className="rounded-xl border border-gray-100 px-3 py-2">
              <summary className="cursor-pointer text-[0.78rem] font-bold text-gray-500">단계 기록 ({state.logs.length})</summary>
              <ul className="mt-2 flex flex-col gap-1 text-[0.72rem] text-gray-500">
                {state.logs.map((l, i) => (
                  <li key={i} className="break-words">{l}</li>
                ))}
              </ul>
            </details>
          )}
        </section>

        {/* ── 오른쪽: 3단계 근거 카드 ── */}
        <section aria-label="근거 카드" className="flex min-w-0 flex-col gap-4">
          <header className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-[1.35rem] font-bold tracking-[-0.03em] text-[#0f1b3d]">근거 카드</h2>
              <p className="mt-0.5 text-[0.85rem] text-gray-500">
                {state.cards.length}개 찾음 · <span className="font-bold text-brand-blue">{adopted.size}개 채택</span> · 판정 {Object.keys(judgments).length}개
              </p>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <button
                type="button"
                onClick={downloadZip}
                disabled={adopted.size === 0}
                aria-label={`채택한 근거 ${adopted.size}개를 ZIP으로 다운로드`}
                className="btn-glow inline-flex cursor-pointer items-center gap-2 rounded-xl border-[1.5px] border-brand-blue bg-brand-blue py-2.5 pl-4 pr-2.5 text-[0.95rem] font-bold text-white shadow-[0_10px_26px_-12px_rgb(37_99_235/0.7)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:border-gray-200 disabled:bg-gray-100 disabled:text-gray-400 disabled:shadow-none"
              >
                {saved ? "받았어요" : "ZIP 다운로드"}
                <span className={["ml-0.5 inline-flex min-w-[1.6rem] items-center justify-center rounded-lg px-1.5 py-0.5 text-[0.78rem] tabular-nums", adopted.size === 0 ? "bg-gray-200 text-gray-400" : "bg-white/20 text-white"].join(" ")}>
                  {adopted.size}
                </span>
              </button>
              <p className="text-[0.72rem] text-gray-400">{adopted.size === 0 ? "근거를 채택하면 받을 수 있어요" : "원문·번역·출처·해시 포함"}</p>
            </div>
          </header>

          {/* 쟁점별 묶음 (3.I4) */}
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="쟁점 선택">
            <button
              type="button"
              role="tab"
              aria-selected={activeIssue === "all"}
              onClick={() => setActiveIssue("all")}
              className={`cursor-pointer rounded-full px-3 py-1.5 text-[0.8rem] font-bold ${activeIssue === "all" ? "bg-[#0f1b3d] text-white" : "bg-white text-gray-600 ring-1 ring-gray-200"}`}
            >
              전체 {state.cards.length}
            </button>
            {issueIds.map((id) => {
              const sup = state.support.find((s) => s.issueId === id);
              const n = state.cards.filter((c) => c.issueId === id).length;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={activeIssue === id}
                  onClick={() => setActiveIssue(id)}
                  title={issueLabel(id)}
                  className={`max-w-[260px] cursor-pointer truncate rounded-full px-3 py-1.5 text-[0.8rem] font-bold ${activeIssue === id ? "bg-[#0f1b3d] text-white" : "bg-white text-gray-600 ring-1 ring-gray-200"}`}
                >
                  쟁점 {id} · {n}
                  {sup ? ` · 뒷받침 ${sup.supportPct}%` : ""}
                </button>
              );
            })}
            <label className="ml-auto flex items-center gap-1.5 text-[0.78rem] text-gray-500">
              정렬
              <select value={sort} onChange={(e) => setSort(e.target.value as "pct" | "found")} className="rounded-md border border-gray-200 bg-white px-2 py-1 text-[0.78rem]">
                <option value="pct">타당성 높은 순</option>
                <option value="found">찾은 순(최신 위)</option>
              </select>
            </label>
          </div>

          {activeIssue !== "all" && (
            <div className="rounded-2xl border border-secondary-100 bg-secondary-50/50 px-4 py-3 text-[0.85rem] text-gray-700 [word-break:keep-all]">
              <p className="font-bold text-[#0f1b3d]">{issueLabel(activeIssue)}</p>
              {(() => {
                const sup = state.support.find((s) => s.issueId === activeIssue);
                if (!sup) return null;
                const tone = pctTone(sup.supportPct);
                return (
                  <p className="mt-1 text-[0.8rem]">
                    쟁점 뒷받침 <span className={`rounded-full px-2 py-0.5 font-extrabold ring-1 ${tone.badge}`}>{sup.supportPct}%</span> · 독립 발행처 {sup.publishers}곳 · 불리·한정 카드 {sup.counterCards}개
                    <span className="block text-[0.72rem] text-gray-500">서로 다른 발행처의 상위 3개 지지 카드를 0.6·0.25·0.15로 합산한 추정치</span>
                  </p>
                );
              })()}
            </div>
          )}

          <div className="flex flex-col gap-3">
            {running && (
              <div className="research-skeleton flex h-[120px] items-center justify-center rounded-2xl text-[0.85rem] font-medium text-gray-400">다음 근거를 찾는 중…</div>
            )}
            {finished && state.cards.length === 0 && (
              <p className="rounded-2xl border border-gray-200 bg-white p-5 text-[0.9rem] text-gray-600 [word-break:keep-all]">
                근거 카드를 만들지 못했어요. 왼쪽 문서 목록의 실패 사유를 확인하고, 필요한 문서는 수동으로 확보해 주세요.
              </p>
            )}
            {visible.map((c, i) => (
              <div key={c.id}>
                {activeIssue === "all" && <p className="mb-1 truncate text-[0.72rem] font-bold text-gray-400">쟁점 {issueLabel(c.issueId)}</p>}
                <EvidenceCard
                  card={c}
                  index={i}
                  adopted={adopted.has(c.id)}
                  judgment={judgments[c.id] ?? null}
                  onToggle={() => toggle(c.id)}
                  onJudge={(j) =>
                    setJudgments((prev) => {
                      const next = { ...prev };
                      if (j) next[c.id] = j;
                      else delete next[c.id];
                      return next;
                    })
                  }
                />
              </div>
            ))}
          </div>
        </section>
      </div>
    </StepShell>
  );
}
