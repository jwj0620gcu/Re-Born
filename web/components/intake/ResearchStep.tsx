"use client";

import { useEffect, useMemo, useState } from "react";
import StepShell from "./StepShell";
import PersonaOrb from "@/components/interview/PersonaOrb";
import EvidenceCard from "@/components/research/EvidenceCard";
import { MOCK_EVIDENCE } from "@/components/research/mockEvidence";
import { buildEvidenceZip } from "@/components/research/evidencePackage";
import { downloadBlob } from "@/lib/zip";

/** 예시 타임라인(ms): 첫 카드 → 이후 간격 → 전체 종료 */
const FIRST_AT = 1600;
const GAP = 1400;
const DONE_AT = FIRST_AT + GAP * (MOCK_EVIDENCE.length - 1) + 1200;
const TICK = 100;

const MESSAGES = [
  "지금 열심히 찾고 있어요",
  "관련 COI 문서를 읽고 있어요",
  "근거가 될 문단을 고르고 있어요",
  "조금만 기다려 주세요!",
];

/**
 * ⑦ COI 조사 진행 화면.
 * 왼쪽: 쟁점별 검색 진행 + 찾은 문서 / 오른쪽: 근거 문단 카드(원문·번역·일치도·채택).
 * 지금은 어떤 입력이든 예시 데이터를 시간차로 보여준다. 백엔드 연결 시 MOCK_EVIDENCE와 타이머를 실제 결과 스트림으로 바꾼다.
 */
export default function ResearchStep({
  issues,
  exportIssues,
  onBack,
}: {
  /** 화면 표시용 원문 */
  issues: string[];
  /** ZIP 등 외부로 나가는 값 — maskOutbound를 거친 마스킹본 */
  exportIssues: string[];
  onBack: () => void;
}) {
  const [elapsed, setElapsed] = useState(0);
  const [adopted, setAdopted] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState(false); // 방금 내려받았음 표시

  const done = elapsed >= DONE_AT;
  useEffect(() => {
    if (done) return;
    const t = setInterval(() => setElapsed((e) => e + TICK), TICK);
    return () => clearInterval(t);
  }, [done]);

  const searches = issues.length ? issues : ["인터뷰 내용 기반 검색"];
  const found = MOCK_EVIDENCE.filter((_, i) => elapsed >= FIRST_AT + i * GAP);
  const docs = useMemo(() => {
    const seen: string[] = [];
    for (const ev of found) if (!seen.includes(ev.doc)) seen.push(ev.doc);
    return seen;
  }, [found]);
  const message = MESSAGES[Math.floor(elapsed / 2600) % MESSAGES.length];

  /** 채택한 문단을 찾은 순서대로 ZIP 하나로 묶어 내려받는다 (브라우저 안에서만, 서버 전송 없음) */
  function downloadZip() {
    const picked = found.filter((ev) => adopted.has(ev.id));
    if (picked.length === 0) return;
    const { blob, filename } = buildEvidenceZip(picked, exportIssues);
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

  return (
    <StepShell current="confirm" title={null} maxWidth={1180} onBack={onBack}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-start">
        {/* ── 왼쪽: 찾는 중 ── */}
        <section
          aria-label="COI 조사 진행 상황"
          className="flex flex-col gap-5 rounded-3xl border border-secondary-100 bg-white/90 p-5 shadow-[0_14px_40px_-24px_rgb(15_27_61/0.35)] backdrop-blur lg:sticky lg:top-6"
        >
          <div className="flex flex-col items-center gap-4 pt-2 text-center">
            <div className="relative flex size-[120px] items-center justify-center">
              {!done && <span className="research-ring absolute inset-0 rounded-full" aria-hidden="true" />}
              {/* 조사 중: 구슬은 멈추고 스피너만 돈다 → 끝나면 스피너가 사라지고 구슬이 움직인다 */}
              <PersonaOrb size={92} still={!done} />
            </div>
            <div aria-live="polite">
              <p key={done ? "done" : message} className="research-msg text-[1.15rem] font-bold tracking-[-0.02em] text-[#0f1b3d]">
                {done ? "조사를 마쳤어요." : message}
              </p>
              <p className="mt-1 text-[0.85rem] leading-relaxed text-gray-500 [word-break:keep-all]">
                {done ? (
                  <>
                    근거 문단 {found.length}개를 찾았어요.
                    <br />
                    오른쪽에서 채택할 문단을 골라 주세요.
                  </>
                ) : (
                  "찾는 대로 오른쪽에 근거 문단이 추가돼요."
                )}
              </p>
            </div>
          </div>

          {/* 쟁점별 검색 진행 */}
          <ul className="flex flex-col gap-3.5">
            {searches.map((q, k) => {
              const span = DONE_AT * (0.6 + (0.4 * (k + 1)) / searches.length);
              const pct = Math.min(100, Math.round((elapsed / span) * 100));
              return (
                <li key={k}>
                  <div className="flex items-center gap-2 text-[0.85rem] font-semibold text-gray-700">
                    <svg className="size-4 flex-none text-brand-blue" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="11" cy="11" r="7" />
                      <path d="m20 20-3.5-3.5" />
                    </svg>
                    <span className="min-w-0 flex-1 truncate">{q}</span>
                    <span className="flex-none text-[0.75rem] font-bold tabular-nums text-brand-blue">
                      {pct >= 100 ? "완료" : `${pct}%`}
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-gray-100">
                    <div
                      className="h-full rounded-full bg-brand-blue transition-[width] duration-300 ease-out"
                      style={{ width: `${pct}%` }}
                    />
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
              <ul className="flex flex-col gap-2">
                {docs.map((d) => (
                  <li key={d} className="evidence-in flex items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2.5">
                    <span className="flex size-8 flex-none items-center justify-center rounded-lg bg-secondary-50 text-brand-blue" aria-hidden="true">
                      <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8Z" />
                        <path d="M14 3v5h5M9 13h6M9 17h4" />
                      </svg>
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[0.85rem] font-semibold text-gray-700">{d}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* ── 오른쪽: 근거 문단 목록 ── */}
        <section aria-label="근거 문단 목록" className="flex min-w-0 flex-col gap-4">
          <header className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-[1.35rem] font-bold tracking-[-0.03em] text-[#0f1b3d]">근거 문단 목록</h2>
              <p className="mt-0.5 text-[0.85rem] text-gray-500">
                {found.length}개 찾음 · <span className="font-bold text-brand-blue">{adopted.size}개 채택</span>
              </p>
            </div>

            {/* 채택한 문단을 ZIP으로 — 채택이 있을 때만 누를 수 있다 */}
            <div className="flex flex-col items-end gap-1.5">
              <button
                type="button"
                onClick={downloadZip}
                disabled={adopted.size === 0}
                aria-label={`채택한 근거 문단 ${adopted.size}개를 ZIP으로 다운로드`}
                className="btn-glow inline-flex cursor-pointer items-center gap-2 rounded-xl border-[1.5px] border-brand-blue bg-brand-blue py-2.5 pl-4 pr-2.5 text-[0.95rem] font-bold text-white shadow-[0_10px_26px_-12px_rgb(37_99_235/0.7)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:border-gray-200 disabled:bg-gray-100 disabled:text-gray-400 disabled:shadow-none"
              >
                {saved ? (
                  <svg className="size-[18px] flex-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m5 12 5 5 9-10" />
                  </svg>
                ) : (
                  <svg className="size-[18px] flex-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 4v11M7 10.5l5 5 5-5" />
                    <path d="M4 15.5V19a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3.5" />
                  </svg>
                )}
                {saved ? "받았어요" : "ZIP 다운로드"}
                <span
                  className={[
                    "ml-0.5 inline-flex min-w-[1.6rem] items-center justify-center rounded-lg px-1.5 py-0.5 text-[0.78rem] tabular-nums",
                    adopted.size === 0 ? "bg-gray-200 text-gray-400" : "bg-white/20 text-white",
                  ].join(" ")}
                >
                  {adopted.size}
                </span>
              </button>
              <p className="text-[0.72rem] text-gray-400">
                {adopted.size === 0 ? "문단을 채택하면 받을 수 있어요" : `채택한 ${adopted.size}개 문단 · 원문과 번역 포함`}
              </p>
            </div>
          </header>

          <div className="flex flex-col gap-3">
            {/* 다음 카드를 찾는 중 */}
            {!done && (
              <div className="research-skeleton flex h-[132px] items-center justify-center rounded-2xl text-[0.85rem] font-medium text-gray-400">
                다음 근거 문단을 찾는 중…
              </div>
            )}
            {/* 최근에 찾은 문단이 위로 */}
            {found
              .map((ev, i) => ({ ev, i }))
              .reverse()
              .map(({ ev, i }) => (
                <EvidenceCard key={ev.id} ev={ev} index={i} adopted={adopted.has(ev.id)} onToggle={() => toggle(ev.id)} />
              ))}
          </div>

        </section>
      </div>
    </StepShell>
  );
}
