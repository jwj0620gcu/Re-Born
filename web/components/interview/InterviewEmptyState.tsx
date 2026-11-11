"use client";

import { useState } from "react";
import BrandMark from "@/components/brand/BrandMark";
import AnswerChips from "./AnswerChips";
import Composer from "./Composer";

/** 인터뷰 시작 화면. AI가 변호사에게 묻는 첫 질문(출신국)과 답변 입력을 담는다. */
export default function InterviewEmptyState() {
  const [value, setValue] = useState("");

  return (
    <div className="flex min-h-dvh items-stretch justify-center">
      <main className="relative flex min-h-dvh w-full flex-col overflow-hidden bg-white">
        {/* 노랑 글로우 — 하단-중앙에서 은은하게 (어필 primary 계열) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_62%_46%_at_50%_84%,rgb(255_212_102/0.34),rgb(255_224_130/0.13)_46%,transparent_72%),radial-gradient(ellipse_38%_32%_at_60%_76%,rgb(255_224_130/0.2),transparent_62%)]"
        />

        <div className="relative z-[1] mx-auto flex w-full max-w-[1120px] flex-1 flex-col px-[clamp(1.125rem,4vw,2.5rem)] pb-[clamp(1.5rem,3vw,2.25rem)] pt-[clamp(1.625rem,3vw,2.5rem)] [padding-left:max(clamp(1.125rem,4vw,2.5rem),env(safe-area-inset-left))] [padding-right:max(clamp(1.125rem,4vw,2.5rem),env(safe-area-inset-right))]">
          <section className="flex flex-1 flex-col items-center justify-center gap-[1.6rem] pb-4 pt-8 text-center">
            <BrandMark />
            <h1 className="max-w-[22ch] font-thin leading-[1.375] tracking-[-0.05em] text-gray-700 [text-wrap:balance] [word-break:keep-all] text-[clamp(1.7rem,4.6vw,2.5rem)] [&>strong]:font-bold [&>strong]:text-secondary-500">
              먼저 <strong>출신국</strong>부터 여쭤볼게요
            </h1>
          </section>

          <div className="flex flex-col gap-5">
            <AnswerChips
              label="자주 찾는 출신국"
              options={["가나", "카메룬", "방글라데시"]}
              onPick={setValue}
            />
            <Composer
              value={value}
              onChange={setValue}
              placeholder="국가를 입력하거나 파일을 끌어다 놓으세요"
              onSend={() => {}}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
