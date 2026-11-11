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
  // 레퍼런스의 파란 알약형 'Next' 버튼
  primary:
    "bg-secondary-600 text-white shadow-[0_10px_26px_-10px_rgb(37_99_235/0.6)] hover:bg-secondary-700 active:bg-secondary-800",
  soft: "bg-secondary-50 text-secondary-700 hover:bg-secondary-100",
  ghost: "text-secondary-700 hover:bg-secondary-50",
};

const SIZES: Record<Size, string> = {
  md: "px-5 py-2.5 text-[0.92rem]",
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
        "inline-flex cursor-pointer items-center justify-center gap-2 rounded-full font-bold transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary-600",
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
