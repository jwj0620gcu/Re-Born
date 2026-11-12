"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "soft" | "ghost";
type Size = "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  children: ReactNode;
}

const VARIANTS: Record<Variant, string> = {
  // 서비스 공통 주요 버튼과 같은 파란 바탕 스타일 (outlineButton.ts)
  primary:
    "border-[1.5px] border-brand-blue bg-brand-blue text-white shadow-[0_10px_26px_-12px_rgb(37_99_235/0.7)] btn-glow",
  soft: "bg-secondary-50 text-brand-blue hover:bg-secondary-100",
  ghost: "text-brand-blue hover:bg-secondary-50",
};

const SIZES: Record<Size, string> = {
  md: "px-5 py-3 text-[0.95rem]",
  lg: "px-7 py-3 text-[1rem]",
};

/** 재사용 알약형 버튼 — 기본은 파란 'Next' 스타일. */
export default function Button({
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      className={[
        "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl font-bold transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue",
        "disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none",
        SIZES[size],
        VARIANTS[variant],
        className,
      ].join(" ")}
      {...rest}
    >
      {children}
    </button>
  );
}
