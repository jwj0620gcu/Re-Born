"use client";

import { useState } from "react";
import StepShell, { PrimaryButton } from "./StepShell";
import { SOFT_BTN } from "@/components/ui/outlineButton";
import type { Extracted } from "@/lib/deid";

interface ConfirmStepProps {
  extracted: Extracted | null;
  adoptedIssues: string[];
  qa: { q: string; a: string }[];
  onBack: () => void;
  onRestart: () => void;
}

/** ⑥ 조사할 핵심 쟁점을 확정한다. 사용자가 수정·확인 후 조사 에이전트로 넘긴다. */
export default function ConfirmStep({ extracted, adoptedIssues, qa, onBack, onRestart }: ConfirmStepProps) {
  const [issues, setIssues] = useState<string[]>(() =>
    adoptedIssues.length ? adoptedIssues : extracted?.issues ?? [],
  );
  const [draft, setDraft] = useState("");
  const [started, setStarted] = useState(false);

  if (started) {
    return (
      <StepShell current="confirm" title={<><strong>쟁점을 확정</strong>했어요</>} maxWidth={640}>
        <div className="flex flex-col gap-4">
          <div className="rounded-2xl border border-secondary-100 bg-secondary-50/60 p-5">
            <p className="mb-3 text-[0.9rem] font-bold text-brand-blue">조사 에이전트에 전달할 쟁점</p>
            {issues.length > 0 ? (
              <ul className="flex flex-col gap-1.5">
                {issues.map((it, i) => (
                  <li key={i} className="flex gap-2 text-[0.92rem] text-gray-800">
                    <span className="text-brand-blue">{i + 1}.</span>
                    {it}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[0.9rem] text-gray-600">
                따로 정한 쟁점 없이 시작해요. 인터뷰에서 확인한 내용을 바탕으로 조사해요.
              </p>
            )}
          </div>
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[0.86rem] leading-relaxed text-amber-900">
            확정한 쟁점을 조사 에이전트로 넘길 준비가 됐어요. 실제 COI 조사 실행(발견·수집·근거 카드)은 조사 에이전트
            백엔드가 연결되면 이어집니다. — 현재는 그 전 단계까지 구현돼 있어요.
          </p>
          <div>
            <button
              type="button"
              onClick={onRestart}
              className="cursor-pointer text-[0.9rem] font-medium text-gray-500 hover:text-gray-700 hover:underline"
            >
              새 사건으로 다시 시작
            </button>
          </div>
        </div>
      </StepShell>
    );
  }

  return (
    <StepShell
      current="confirm"
      title={<>조사할 <strong>핵심 쟁점</strong>을 확정해요</>}
      subtitle="이 목록이 조사 에이전트에 전달됩니다."
      onBack={onBack}
      maxWidth={720}
      arrowFooter
      footer={
        <PrimaryButton
          onClick={() => {
            // 입력칸에 적어 두고 '추가'를 안 누른 쟁점도 함께 넘긴다. 쟁점이 없어도 시작할 수 있다.
            if (draft.trim()) {
              setIssues([...issues, draft.trim()]);
              setDraft("");
            }
            setStarted(true);
          }}
        >
          COI 조사 시작하기 →
        </PrimaryButton>
      }
    >
      <div className="flex flex-col gap-4">
        <ul className="flex flex-col gap-2">
          {issues.map((it, i) => (
            <li key={i} className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2">
              <span className="flex-none text-[0.85rem] font-bold text-brand-blue">{i + 1}</span>
              <input
                value={it}
                onChange={(e) => setIssues(issues.map((x, j) => (j === i ? e.target.value : x)))}
                className="min-w-0 flex-1 bg-transparent text-[0.92rem] text-gray-800 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setIssues(issues.filter((_, j) => j !== i))}
                className="flex-none cursor-pointer px-1 text-gray-300 hover:text-gray-600"
                aria-label="삭제"
              >
                ×
              </button>
            </li>
          ))}
          {issues.length === 0 && (
            <li className="rounded-xl bg-gray-50 px-4 py-4 text-center text-[0.88rem] text-gray-400">
              아직 쟁점이 없어요. 아래에서 추가하세요.
            </li>
          )}
        </ul>

        <div className="flex items-center gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && draft.trim()) {
                setIssues([...issues, draft.trim()]);
                setDraft("");
              }
            }}
            placeholder="조사할 쟁점 추가 (예: 가나 경찰의 가정폭력 피해자 보호 실태)"
            className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-[0.9rem] text-gray-700 placeholder:text-gray-400 focus:border-brand-blue focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              if (draft.trim()) {
                setIssues([...issues, draft.trim()]);
                setDraft("");
              }
            }}
            className={SOFT_BTN}
          >
            추가
          </button>
        </div>

        {qa.length > 0 && (
          <details className="rounded-xl border border-gray-100 bg-gray-50/60 px-4 py-3">
            <summary className="cursor-pointer text-[0.85rem] font-medium text-gray-500">
              인터뷰에서 확인한 내용 ({qa.length})
            </summary>
            <ul className="mt-2 flex flex-col gap-2">
              {qa.map((p, i) => (
                <li key={i} className="text-[0.85rem] leading-relaxed">
                  <span className="text-gray-400">Q. {p.q}</span>
                  <br />
                  <span className="text-gray-700">A. {p.a}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </StepShell>
  );
}
