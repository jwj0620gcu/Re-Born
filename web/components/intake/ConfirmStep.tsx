"use client";

import { useMemo, useState, type ReactNode } from "react";
import StepShell, { PrimaryButton } from "./StepShell";
import ResearchStep from "./ResearchStep";
import type { QA } from "./InterviewStep";
import { maskOutbound, type Extracted, type Mask } from "@/lib/deid";
import { displayAnswer, isUnknownAnswer } from "@/lib/interviewCheck";
import { buildCaseConditions, canStartResearch } from "@/lib/caseConditions";

interface ConfirmStepProps {
  extracted: Extracted | null;
  qa: QA[];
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

const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
const UNKNOWN_LABEL = "아직 확인되지 않았어요";
const answer = (a: string) => (isUnknownAnswer(a) ? UNKNOWN_LABEL : a);

/**
 * 인터뷰 답변(+자료 분석값)을 항목별로 정리한다. 답변을 바꾸거나 지어내지 않고 그대로 옮긴다.
 * 사용자가 직접 답한 값은 답변 그대로 보여 주고, 시기만 연 단위(conditions.period)로 보여 준다.
 */
function buildPlan(extracted: Extracted | null, qa: QA[]): Plan {
  const c = buildCaseConditions(extracted, qa);
  const of = (...kinds: QA["kind"][]) => qa.filter((p) => kinds.includes(p.kind));

  // "모름" 답은 빼고 보여 준다 — 국가 질문에 모름이라 했다가 다른 답에서 밝힌 국가(c.country)를 가리지 않게
  const origin = uniq(of("country", "countryRegion", "region").filter((p) => !isUnknownAnswer(p.a)).map((p) => p.a));
  if (c.country && !origin.some((o) => o.includes(c.country!))) origin.unshift(c.country);

  // 시기는 답변 원문 대신 conditions.period(답변 연도 → 없으면 문서 시기, 연 단위)만 보여 준다
  const time = c.period ? [`${c.period}년`] : of("time").length > 0 ? [UNKNOWN_LABEL] : [];

  const risks = uniq([
    ...of("persecution").map((p) => answer(p.a)),
    ...(extracted?.risks ?? []).map((r) => `${r.risk}${r.actor ? ` (${r.actor})` : ""}`),
  ]);

  return { origin, time, profile: c.profile ? [c.profile] : [], risks, issues: c.issues };
}

/** ⑥ 인터뷰에서 확인한 내용을 "이렇게 조사할게요"로 정리해 보여 주고, 맞으면 조사를 시작한다. */
export default function ConfirmStep({ extracted, qa, masks, onBack }: ConfirmStepProps) {
  const [started, setStarted] = useState(false);
  const plan = useMemo(() => buildPlan(extracted, qa), [extracted, qa]);
  // 화면에는 원문(plan.issues), 외부로 나가는 값(ZIP 등)에는 마스킹본
  const exportIssues = useMemo(() => maskOutbound(plan.issues, masks), [plan.issues, masks]);
  // 조사 서버로 나가는 사건 조건도 마스킹본 (국가·도 단위 지역·연 단위 시기만)
  const conditions = useMemo(() => {
    const c = buildCaseConditions(extracted, qa);
    const [country, region] = maskOutbound([c.country ?? "", c.region ?? ""], masks);
    return { country: country || null, region: region || null, period: c.period };
  }, [extracted, qa, masks]);

  if (started) {
    return <ResearchStep issues={plan.issues} exportIssues={exportIssues} conditions={conditions} onBack={() => setStarted(false)} />;
  }

  return (
    <StepShell
      current="confirm"
      title={
        <>
          이렇게 <strong>조사할게요</strong>
        </>
      }
      subtitle="인터뷰에서 확인한 내용을 정리했어요. 고칠 내용이 있으면 ‘이전 단계’에서 어시스턴트에게 더 알려 주세요."
      onBack={onBack}
      maxWidth={720}
      arrowFooter
      footer={
        <PrimaryButton disabled={!canStartResearch(conditions)} onClick={() => setStarted(true)}>COI 조사 시작하기 →</PrimaryButton>
      }
    >
      <div className="flex flex-col gap-3">
        <Section label="출신 국가·지역">
          <Values items={plan.origin} empty={UNKNOWN_LABEL} />
          {!canStartResearch(conditions) && (
            <p className="mt-1.5 text-[0.82rem] text-gray-500">
              국가를 알아야 관련 COI를 찾을 수 있어요. ‘이전 단계’에서 알려 주세요.
            </p>
          )}
        </Section>

        {plan.time.length > 0 && (
          <Section label="사건 시기">
            <Values items={plan.time} />
          </Section>
        )}

        {plan.profile.length > 0 && (
          <Section label="신청인 특성">
            <Values items={plan.profile} />
          </Section>
        )}

        <Section label="두려워하는 박해·위험">
          <Values items={plan.risks} empty={UNKNOWN_LABEL} />
        </Section>

        <Section label="조사할 쟁점" highlight>
          {plan.issues.length > 0 ? (
            <ol className="flex flex-col gap-2">
              {plan.issues.map((it, i) => (
                <li key={i} className="flex gap-2.5 text-[0.95rem] leading-relaxed text-gray-800 [word-break:keep-all]">
                  <span className="flex size-6 flex-none items-center justify-center rounded-full bg-brand-blue text-[0.75rem] font-bold text-white">
                    {i + 1}
                  </span>
                  {displayAnswer(it)}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[0.92rem] text-gray-600">따로 정한 쟁점은 없어요. 해당 국가의 전반적인 인권 상황을 중심으로 찾아볼게요.</p>
          )}
        </Section>
        <p className="text-[0.82rem] text-gray-500">
          조사를 시작하면 위 내용이 AI 조사에 전송돼요. 이름·사건번호·구체적인 날짜나 장소는 지우고 진행해 주세요.
        </p>
      </div>
    </StepShell>
  );
}

function Section({ label, highlight = false, children }: { label: string; highlight?: boolean; children: ReactNode }) {
  return (
    <section
      className={[
        "rounded-2xl border px-5 py-4",
        highlight ? "border-secondary-200 bg-secondary-50/60" : "border-gray-200 bg-white",
      ].join(" ")}
    >
      <h2 className={["mb-2 text-[0.8rem] font-bold", highlight ? "text-brand-blue" : "text-gray-400"].join(" ")}>{label}</h2>
      {children}
    </section>
  );
}

function Values({ items, empty }: { items: string[]; empty?: string }) {
  if (items.length === 0) return <p className="text-[0.92rem] text-gray-400">{empty}</p>;
  return (
    <ul className="flex flex-col gap-1">
      {items.map((v, i) => (
        <li key={i} className="text-[0.95rem] leading-relaxed text-gray-800 [word-break:keep-all]">
          {displayAnswer(v)}
        </li>
      ))}
    </ul>
  );
}
