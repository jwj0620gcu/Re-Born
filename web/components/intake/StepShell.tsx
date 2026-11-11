"use client";

import type { ReactNode } from "react";
import BrandMark from "@/components/brand/BrandMark";

export const STEPS = [
  { key: "upload", label: "업로드" },
  { key: "deid", label: "비식별" },
  { key: "analyze", label: "분석" },
  { key: "interview", label: "인터뷰" },
  { key: "confirm", label: "확정" },
] as const;

export type StepKey = (typeof STEPS)[number]["key"];

interface StepShellProps {
  current: StepKey;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onBack?: () => void;
  maxWidth?: number;
  /** 가운데 정렬 (제목·본문을 수평 중앙으로) */
  align?: "left" | "center";
  /** 히어로: 본문을 화면 세로 중앙에 두고 제목을 크게 — 메인(①) 화면용 */
  hero?: boolean;
}

/** 모든 위자드 단계가 공유하는 풀블리드 프레임: 상단 진행 표시 + 가운데 본문 + 하단 고정 액션. */
export default function StepShell({
  current,
  title,
  subtitle,
  children,
  footer,
  onBack,
  maxWidth = 820,
  align = "left",
  hero = false,
}: StepShellProps) {
  const currentIdx = STEPS.findIndex((s) => s.key === current);
  const centered = align === "center";

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-white">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_62%_44%_at_50%_86%,rgb(255_216_96/0.22),rgb(255_216_96/0.08)_46%,transparent_72%)]"
      />

      {/* 진행 표시 */}
      <header className="relative z-[1] flex items-center justify-between gap-4 px-[clamp(1rem,4vw,2.5rem)] pt-5">
        <BrandMark className="!w-[128px]" />
        <ol aria-label="진행 단계" className="flex items-start">
          {STEPS.map((s, i) => {
            const done = i < currentIdx;
            const active = i === currentIdx;
            const reached = done || active;
            return (
              <li
                key={s.key}
                aria-current={active ? "step" : undefined}
                className="flex items-start"
              >
                <div className="flex w-9 flex-col items-center gap-1 sm:w-11">
                  <span
                    className={[
                      "flex size-7 items-center justify-center rounded-full border-2 text-[0.78rem] font-bold tabular-nums transition-all duration-300",
                      active
                        ? "border-brand-blue bg-brand-yellow text-brand-blue shadow-[0_0_0_4px_rgb(37_99_235/0.14)]"
                        : done
                          ? "border-brand-blue bg-brand-yellow/45 text-brand-blue"
                          : "border-gray-300 bg-white text-gray-400",
                    ].join(" ")}
                  >
                    {i + 1}
                  </span>
                  <span
                    className={[
                      "hidden whitespace-nowrap text-[0.68rem] font-medium sm:block",
                      active
                        ? "text-brand-blue"
                        : reached
                          ? "text-brand-blue/70"
                          : "text-gray-400",
                    ].join(" ")}
                  >
                    {s.label}
                  </span>
                </div>
                {i < STEPS.length - 1 && (
                  <span
                    aria-hidden="true"
                    className={[
                      "mt-[13px] h-[2px] w-4 rounded-full transition-colors duration-300 sm:w-6",
                      done ? "bg-brand-blue" : "bg-gray-200",
                    ].join(" ")}
                  />
                )}
              </li>
            );
          })}
        </ol>
      </header>

      {/* 본문 */}
      <main
        className={[
          "relative z-[1] flex flex-1 flex-col px-[clamp(1rem,4vw,2.5rem)]",
          hero ? "justify-center py-10" : "py-6",
        ].join(" ")}
      >
        <div
          className={[
            "mx-auto flex w-full flex-col",
            hero ? "" : "flex-1",
            centered ? "items-center text-center" : "",
          ].join(" ")}
          style={{ maxWidth }}
        >
          {(title || subtitle) && (
          <div className={hero ? "mb-8" : "mb-6"}>
            <h1
              className={[
                "font-thin [word-break:keep-all] [&_strong]:font-bold [&_strong]:text-brand-blue",
                hero
                  ? "text-[clamp(1.9rem,5vw,2.9rem)] leading-[1.22] tracking-[-0.045em] text-[#0f1b3d]"
                  : "text-[clamp(1.4rem,3.4vw,2rem)] leading-[1.3] tracking-[-0.04em] text-[#0f1b3d]",
              ].join(" ")}
            >
              {title}
            </h1>
            {subtitle && (
              <p
                className={[
                  "leading-relaxed [word-break:keep-all]",
                  hero
                    ? "mx-auto mt-4 max-w-[46ch] text-[1.02rem] text-[#415178]"
                    : "mt-2 text-[0.95rem] text-gray-500",
                ].join(" ")}
              >
                {subtitle}
              </p>
            )}
          </div>
          )}

          <div className={hero ? "w-full" : "flex-1"}>{children}</div>
        </div>
      </main>

      {/* 하단 액션 */}
      {footer && (
        <footer className="sticky bottom-0 z-[2] bg-gradient-to-t from-white via-white/95 to-transparent pt-6">
          <div
            className="mx-auto flex w-full items-center justify-between gap-3 px-[clamp(1rem,4vw,2.5rem)] py-4"
            style={{ maxWidth }}
          >
            <div>
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="cursor-pointer rounded-lg px-3 py-2 text-[0.9rem] font-medium text-gray-500 hover:bg-gray-100 hover:text-gray-700"
                >
                  ← 뒤로
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">{footer}</div>
          </div>
        </footer>
      )}
    </div>
  );
}

/** 공용 주요 버튼 (어필 secondary) */
export function PrimaryButton({
  children,
  disabled,
  onClick,
}: {
  children: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-brand-blue px-5 py-2.5 text-[0.95rem] font-bold text-white transition-colors hover:bg-secondary-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}
