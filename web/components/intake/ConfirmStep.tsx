"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import StepShell, { PrimaryButton } from "./StepShell";
import ResearchStep, { type ResearchSnapshot } from "./ResearchStep";
import type { QA } from "./InterviewStep";
import { maskOutbound, type Extracted, type Mask } from "@/lib/deid";
import type { InterviewFacts } from "@/lib/interview/api";
import { displayAnswer, isUnknownAnswer } from "@/lib/interview/questionCheck";
import { buildCaseConditions, canStartResearch, normalizePeriod, usableAnswers } from "@/lib/interview/caseConditions";
import { PRIMARY_SM_BTN, QUIET_BTN } from "@/components/ui/outlineButton";
import { countryFlagCode } from "@/lib/countryFlags";
import "flag-icons/css/flag-icons.min.css";

interface ConfirmStepProps {
  extracted: Extracted | null;
  qa: QA[];
  /** 인터뷰에서 AI가 뽑은, 사용자가 말한 사실 (한 답에 여러 항목을 말했을 때 그 항목을 채운다) */
  facts: InterviewFacts;
  /** 비식별 화면에서 확정한 마스킹 (외부로 나가는 값 만들 때 재사용) */
  masks: Mask[];
  onBack: () => void;
}

interface Plan {
  origin: string[];
  time: string[];
  /** 신청인 특성 (없으면 빈 배열 — 화면에 안 보인다) */
  profile: string[];
  risks: string[];
  issues: string[];
}

/** 사용자가 이 화면에서 직접 고친 값. 없는 키는 인터뷰에서 정리한 값을 그대로 쓴다 */
interface Overrides {
  country?: string | null;
  region?: string | null;
  period?: string | null;
  issues?: string[];
}

type EditKey = "origin" | "time" | "issues";

const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
const UNKNOWN_LABEL = "아직 확인되지 않았어요";
const answer = (a: string) => (isUnknownAnswer(a) ? UNKNOWN_LABEL : a);

/**
 * 인터뷰 답변(+자료 분석값)을 항목별로 정리한다. 답변을 바꾸거나 지어내지 않고 그대로 옮긴다.
 * 사용자가 직접 답한 값은 답변 그대로 보여 주고, 시기만 연 단위(conditions.period)로 보여 준다.
 */
function buildPlan(extracted: Extracted | null, qa: QA[], facts: InterviewFacts): Plan {
  const c = buildCaseConditions(extracted, qa, facts);
  // AI가 말이 안 되거나 무관하다고 판정한 답은 정리에 쓰지 않는다 (확인 필요 목록으로 따로 보여 준다)
  const of = (...kinds: QA["kind"][]) => usableAnswers(qa).filter((p) => kinds.includes(p.kind));

  // "모름" 답은 빼고 보여 준다 — 국가 질문에 모름이라 했다가 다른 답에서 밝힌 국가(c.country)를 가리지 않게
  // 조사에 실제로 쓰는 국가·지역(조건)을 보여 준다 — 정정하기 전 답("투발루")이 정정한 값과 함께 보이지 않게
  const origin = uniq([c.country ?? "", c.region ?? ""]);

  // 시기는 답변 원문 대신 conditions.period(답변 연도 → 없으면 문서 시기, 연 단위)만 보여 준다
  const time = c.period ? [`${c.period}년`] : of("time").length > 0 ? [UNKNOWN_LABEL] : [];

  const risks = uniq([
    // AI가 대화 전체에서 정리한 박해(정정 반영)가 있으면 그것을, 없으면 박해 질문의 답 그대로
    ...(facts.persecution && !isUnknownAnswer(facts.persecution) ? [facts.persecution] : of("persecution").map((p) => answer(p.a))),
    ...(extracted?.risks ?? []).map((r) => `${r.risk}${r.actor ? ` (${r.actor})` : ""}`),
  ]);

  return { origin, time, profile: c.profile ? [c.profile] : [], risks, issues: c.issues };
}

/**
 * ⑥ 인터뷰에서 확인한 내용을 "이렇게 조사할게요"로 정리해 보여 주고, 맞으면 조사를 시작한다.
 * 조사에 실제로 쓰이는 값(국가·지역, 시기, 쟁점)은 이 화면에서 바로 고칠 수 있다.
 */
export default function ConfirmStep({ extracted, qa, facts, masks, onBack }: ConfirmStepProps) {
  const [started, setStarted] = useState(false);
  /** 바로 전에 끝낸 조사 — 고친 게 없이 다시 시작하면 그대로 보여 주고, 바뀐 쟁점만 다시 조사한다 */
  const [lastRun, setLastRun] = useState<ResearchSnapshot | null>(null);
  const [ov, setOv] = useState<Overrides>({});
  const [editing, setEditing] = useState<EditKey | null>(null);
  const plan = useMemo(() => buildPlan(extracted, qa, facts), [extracted, qa, facts]);
  const base = useMemo(() => buildCaseConditions(extracted, qa, facts), [extracted, qa, facts]);

  // 이 화면에서 고친 값이 있으면 그 값을, 없으면 인터뷰에서 정리한 값을 쓴다 (화면·조사 요청 모두)
  const country = ov.country !== undefined ? ov.country : base.country;
  const region = ov.region !== undefined ? ov.region : base.region;
  const period = ov.period !== undefined ? ov.period : base.period;
  const issues = useMemo(() => ov.issues ?? plan.issues, [ov.issues, plan.issues]);
  const originEdited = ov.country !== undefined || ov.region !== undefined;
  const originItems = originEdited ? uniq([country ?? "", region ?? ""]) : plan.origin;
  const timeItems = ov.period !== undefined ? (period ? [`${period}년`] : []) : plan.time;

  // 화면에는 원문(issues), 외부로 나가는 값(ZIP 등)에는 마스킹본 — 직접 고친 값도 같은 마스킹을 거친다
  const exportIssues = useMemo(() => maskOutbound(issues, masks), [issues, masks]);
  // 조사 서버로 나가는 사건 조건도 마스킹본 (국가·도 단위 지역·연 단위 시기만)
  const conditions = useMemo(() => {
    const [c, r] = maskOutbound([country ?? "", region ?? ""], masks);
    return { country: c || null, region: r || null, period };
  }, [country, region, period, masks]);

  if (started) {
    return (
      <ResearchStep issues={issues} exportIssues={exportIssues} conditions={conditions} onBack={() => setStarted(false)}
        previous={lastRun} onSnapshot={setLastRun} />
    );
  }

  // 한 번에 한 항목만 고친다 — 고치는 중에는 다른 '고치기'와 조사 시작을 막는다
  const editBtn = (k: EditKey) => (editing ? undefined : () => setEditing(k));
  const close = () => setEditing(null);

  return (
    <StepShell
      current="confirm"
      title={<span className="font-semibold text-[#191f28]">이렇게 조사할게요</span>}
      subtitle="인터뷰에서 확인한 내용을 정리했어요. 고칠 내용이 있으면 항목의 ‘고치기’를 눌러 바로 고쳐 주세요."
      onBack={onBack}
      maxWidth={720}
      arrowFooter
      footer={
        <PrimaryButton disabled={!canStartResearch(conditions) || editing !== null} onClick={() => setStarted(true)}>
          COI 조사 시작하기 →
        </PrimaryButton>
      }
    >
      <div className="flex flex-col gap-3">
        {/* 인터뷰에서 되물어도 말이 안 되거나 자료와 어긋난 답 — 조사 조건에는 넣지 않았다 */}
        {facts.unsure.length > 0 && (
          <div role="note" className="raised-card rounded-2xl border border-gray-200/80 px-5 py-4 text-[0.88rem] font-medium text-[#191f28] [word-break:keep-all]">
            {/* 분석 화면의 "확인 필요" 줄과 같은 모양: 주황 느낌표 + 검은 글씨 */}
            <p className="flex items-center gap-2 font-semibold">
              <svg className="size-5 flex-none text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7.5v5.5" />
                <path d="M12 16.5h.01" />
              </svg>
              확인이 필요한 답이 있어요
            </p>
            <ul className="mt-1.5 list-disc pl-9">
              {facts.unsure.map((u) => (
                <li key={u}>{u}</li>
              ))}
            </ul>
            <p className="mt-1.5 pl-7 text-[0.8rem] font-normal text-gray-500">이 답은 조사 조건에 넣지 않았어요. 맞는 값이 있으면 아래 항목의 ‘고치기’로 적어 주세요.</p>
          </div>
        )}
        <Section label="출신 국가·지역" edited={originEdited} onEdit={editBtn("origin")}>
          {editing === "origin" ? (
            <OriginEditor
              country={country ?? ""}
              region={region ?? ""}
              onCancel={close}
              onSave={(c, r) => {
                setOv((o) => ({ ...o, country: c || null, region: r || null }));
                close();
              }}
            />
          ) : (
            <>
              <Values items={originItems} empty={UNKNOWN_LABEL} flagged={country?.trim()} />
              {!canStartResearch(conditions) && (
                <p className="mt-1.5 text-[0.82rem] text-gray-500">국가를 알아야 관련 COI를 찾을 수 있어요. ‘고치기’를 눌러 적어 주세요.</p>
              )}
            </>
          )}
        </Section>

        <Section label="사건 시기" edited={ov.period !== undefined} onEdit={editBtn("time")}>
          {editing === "time" ? (
            <PeriodEditor
              period={period ?? ""}
              onCancel={close}
              onSave={(p) => {
                setOv((o) => ({ ...o, period: p }));
                close();
              }}
            />
          ) : (
            <Values items={timeItems} empty={UNKNOWN_LABEL} />
          )}
        </Section>

        {plan.profile.length > 0 && (
          <Section label="신청인 특성">
            <Values items={plan.profile} />
          </Section>
        )}

        <Section label="두려워하는 박해·위험">
          <Values items={plan.risks} empty={UNKNOWN_LABEL} />
        </Section>

        <Section label="조사할 쟁점" highlight edited={ov.issues !== undefined} onEdit={editBtn("issues")}>
          {editing === "issues" ? (
            <IssuesEditor
              issues={issues}
              onCancel={close}
              onSave={(list) => {
                setOv((o) => ({ ...o, issues: list }));
                close();
              }}
            />
          ) : issues.length > 0 ? (
            <ol className="flex flex-col gap-2">
              {issues.map((it, i) => (
                <li key={i} className="flex gap-2.5 text-[0.95rem] font-medium leading-relaxed text-[#191f28] [word-break:keep-all]">
                  <NumBadge n={i + 1} />
                  {displayAnswer(it)}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[0.92rem] text-gray-600">따로 정한 쟁점은 없어요. 해당 국가의 전반적인 인권 상황을 중심으로 찾아볼게요.</p>
          )}
        </Section>
      </div>
    </StepShell>
  );
}

const INPUT =
  "w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-[0.95rem] text-gray-800 placeholder:text-gray-400 focus:border-brand-blue focus:outline-none focus:ring-2 focus:ring-brand-blue/20";

function NumBadge({ n }: { n: number }) {
  return (
    <span className="flex size-6 flex-none items-center justify-center rounded-full bg-brand-blue text-[0.75rem] font-bold text-white">{n}</span>
  );
}

function EditActions({ onCancel, onSave, disabled = false }: { onCancel: () => void; onSave: () => void; disabled?: boolean }) {
  // 고치기를 열면 취소·저장이 하단 버튼 줄(sticky footer)에 가리지 않게 그 위까지 스크롤한다
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    ref.current?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, []);
  return (
    <div ref={ref} className="mt-3 flex scroll-mb-36 justify-end gap-2">
      <button type="button" onClick={onCancel} className={QUIET_BTN}>
        취소
      </button>
      <button type="button" onClick={onSave} disabled={disabled} className={PRIMARY_SM_BTN}>
        저장
      </button>
    </div>
  );
}

function OriginEditor({
  country,
  region,
  onSave,
  onCancel,
}: {
  country: string;
  region: string;
  onSave: (country: string, region: string) => void;
  onCancel: () => void;
}) {
  const [c, setC] = useState(country);
  const [r, setR] = useState(region);
  return (
    <div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-[0.8rem] font-medium text-gray-500">
          출신 국가
          <input autoFocus value={c} onChange={(e) => setC(e.target.value)} placeholder="예: 에티오피아" className={INPUT} />
        </label>
        <label className="flex flex-col gap-1 text-[0.8rem] font-medium text-gray-500">
          지역 (도·주 단위까지만)
          <input value={r} onChange={(e) => setR(e.target.value)} placeholder="예: 오로미아 주" className={INPUT} />
        </label>
      </div>
      <EditActions onCancel={onCancel} onSave={() => onSave(c.trim(), r.trim())} />
    </div>
  );
}

function PeriodEditor({ period, onSave, onCancel }: { period: string; onSave: (period: string | null) => void; onCancel: () => void }) {
  const [v, setV] = useState(period);
  // 연 단위만 남긴다 — 월·일을 적어도 연도만 저장된다 (정확한 날짜가 밖으로 새지 않게)
  const text = v.trim();
  const normalized = text ? normalizePeriod([text]) : null;
  const invalid = text !== "" && normalized === null;
  return (
    <div>
      <label className="flex flex-col gap-1 text-[0.8rem] font-medium text-gray-500">
        연도 (예: 2019 또는 2019~2021)
        <input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="예: 2019" className={INPUT} />
      </label>
      {invalid && <p className="mt-1.5 text-[0.8rem] text-amber-700">연도를 찾지 못했어요. 숫자로 적어 주세요.</p>}
      {normalized && normalized !== text && (
        <p className="mt-1.5 text-[0.8rem] text-gray-500">연도만 남겨 ‘{normalized}년’으로 저장해요.</p>
      )}
      <EditActions onCancel={onCancel} onSave={() => onSave(normalized)} disabled={invalid} />
    </div>
  );
}

function IssuesEditor({ issues, onSave, onCancel }: { issues: string[]; onSave: (issues: string[]) => void; onCancel: () => void }) {
  const [list, setList] = useState<string[]>(issues.length > 0 ? issues : [""]);
  const set = (i: number, v: string) => setList((l) => l.map((x, j) => (j === i ? v : x)));
  return (
    <div>
      <ol className="flex flex-col gap-2">
        {list.map((it, i) => (
          <li key={i} className="flex items-center gap-2.5">
            <NumBadge n={i + 1} />
            {/* 긴 쟁점 문장이 좁은 화면에서도 다 보이게, 내용만큼 늘어나는 여러 줄 칸을 쓴다 (줄바꿈은 넣지 않는다) */}
            <textarea
              autoFocus={i === 0}
              rows={1}
              value={it}
              onChange={(e) => set(i, e.target.value.replace(/\n/g, " "))}
              placeholder="예: 반정부 시위 참가자에 대한 처우"
              aria-label={`${i + 1}번 쟁점`}
              className={`${INPUT} min-w-0 resize-none [field-sizing:content] [word-break:keep-all]`}
            />
            <button
              type="button"
              onClick={() => setList((l) => l.filter((_, j) => j !== i))}
              aria-label={`${i + 1}번 쟁점 지우기`}
              className="flex size-8 flex-none cursor-pointer items-center justify-center rounded-lg text-lg text-gray-400 transition-colors hover:bg-gray-100 hover:text-red-600"
            >
              ×
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        onClick={() => setList((l) => [...l, ""])}
        className="mt-2 cursor-pointer pl-8 text-[0.88rem] font-bold text-brand-blue hover:underline"
      >
        + 쟁점 추가
      </button>
      <EditActions onCancel={onCancel} onSave={() => onSave(uniq(list))} />
    </div>
  );
}

function Section({
  label,
  highlight = false,
  edited = false,
  onEdit,
  children,
}: {
  label: string;
  highlight?: boolean;
  /** 이 화면에서 직접 고친 값이면 머리말에 표시 */
  edited?: boolean;
  /** 있으면 머리말 오른쪽에 '고치기' 버튼 */
  onEdit?: () => void;
  children: ReactNode;
}) {
  return (
    <section
      className={[
        // 분석 화면 카드와 같은 입체감. 쟁점 카드는 파란 테두리로만 구분한다
        "raised-card rounded-2xl border px-5 py-4",
        highlight ? "border-secondary-300" : "border-gray-200/80",
      ].join(" ")}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className={["text-[0.8rem] font-bold", highlight ? "text-brand-blue" : "text-gray-500"].join(" ")}>
          {label}
          {edited && <span className="ml-1.5 font-medium text-gray-400">· 직접 고침</span>}
        </h2>
        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            className="-my-1 cursor-pointer rounded-md px-2 py-1 text-[0.8rem] font-bold text-brand-blue transition-colors hover:bg-secondary-50 focus-visible:outline-2 focus-visible:outline-brand-blue"
          >
            고치기
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

/** flagged: 이 값과 같은 항목(출신 국가)은 나라별로 국기를 앞에 붙인다. 국기를 못 찾는 이름은 글자만 보여 준다 */
function Values({ items, empty, flagged }: { items: string[]; empty?: string; flagged?: string }) {
  if (items.length === 0) return <p className="text-[0.92rem] text-gray-400">{empty}</p>;
  return (
    <ul className="flex flex-col gap-1">
      {items.map((v, i) => (
        <li key={i} className="text-[0.95rem] font-medium leading-relaxed text-[#191f28] [word-break:keep-all]">
          {flagged && v === flagged ? (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {displayAnswer(v)
                .split(/\s*·\s*/)
                .map((name, j) => {
                  const code = countryFlagCode(name);
                  return (
                    <span key={j} className="inline-flex items-center gap-2">
                      {code && <span aria-hidden="true" className={`fi fi-${code} flex-none rounded-sm text-[1.1rem] ring-1 ring-gray-200`} />}
                      {name}
                    </span>
                  );
                })}
            </span>
          ) : (
            displayAnswer(v)
          )}
        </li>
      ))}
    </ul>
  );
}
