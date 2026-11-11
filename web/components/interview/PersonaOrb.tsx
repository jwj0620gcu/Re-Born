"use client";

import { useState, type CSSProperties } from "react";

/** 각 애니메이션 주기(ms) — 아래 CSS의 animation 시간과 같아야 한다 */
const PERIODS = { float: 4500, thinking: 3200, breath: 6000, a: 7000, b: 8000, c: 9000 } as const;

/**
 * 모든 구슬이 같은 시계에 맞춰 같은 박자로 움직이도록, 생겨난 시점과 상관없이
 * "지금 시각 기준 몇 번째 박자인지"만큼 애니메이션을 앞당겨(음수 delay) 시작한다.
 */
function syncDelays(): CSSProperties {
  const now = Date.now();
  const d = (ms: number) => `-${now % ms}ms`;
  return {
    ["--d-float" as string]: d(PERIODS.float),
    ["--d-thinking" as string]: d(PERIODS.thinking),
    ["--d-breath" as string]: d(PERIODS.breath),
    ["--d-a" as string]: d(PERIODS.a),
    ["--d-b" as string]: d(PERIODS.b),
    ["--d-c" as string]: d(PERIODS.c),
  };
}

/** AI 페르소나 아바타: 브랜드(블루+앰버)로 빛나는 그라데이션 오브. 은은하게 숨 쉬듯 움직인다. */
export default function PersonaOrb({
  size = 112,
  thinking = false,
  still = false,
}: {
  size?: number;
  thinking?: boolean;
  /** 멈춤: 떠다니기·숨쉬기·안쪽 빛 움직임을 모두 멈춘다 (예: 조사 중에는 스피너만 돌게) */
  still?: boolean;
}) {
  const [delays] = useState(syncDelays);
  return (
    <div
      className={["orb-float", thinking ? "is-thinking" : "", still ? "is-still" : ""].join(" ")}
      style={{ width: size, height: size, ...delays }}
      aria-hidden
    >
      <div className="persona-orb">
        <span className="orb-blob orb-blob-a" />
        <span className="orb-blob orb-blob-b" />
        <span className="orb-blob orb-blob-c" />
        <span className="orb-sheen" />
      </div>

      <style jsx>{`
        .orb-float {
          flex: none;
          animation: orbFloat 4.5s ease-in-out infinite;
          animation-delay: var(--d-float, 0ms);
        }
        .is-thinking {
          animation: orbFloat 3.2s ease-in-out infinite;
          animation-delay: var(--d-thinking, 0ms);
        }
        .persona-orb {
          position: relative;
          width: 100%;
          height: 100%;
          border-radius: 9999px;
          overflow: hidden;
          background: radial-gradient(circle at 42% 34%, #ffffff 0%, #dbeafe 34%, #60a5fa 64%, #2563eb 100%);
          box-shadow:
            0 22px 55px -12px rgb(37 99 235 / 0.5),
            0 6px 18px -6px rgb(255 216 96 / 0.55);
          animation: orbBreath 6s ease-in-out infinite;
          animation-delay: var(--d-breath, 0ms);
        }
        .orb-blob {
          position: absolute;
          border-radius: 9999px;
          filter: blur(7px);
        }
        .orb-blob-a {
          top: 2%;
          left: 6%;
          width: 66%;
          height: 66%;
          background: radial-gradient(circle, rgb(147 197 253 / 0.95), transparent 64%);
          animation: orbA 7s ease-in-out infinite;
          animation-delay: var(--d-a, 0ms);
        }
        .orb-blob-b {
          right: -4%;
          bottom: -2%;
          width: 64%;
          height: 64%;
          background: radial-gradient(circle, rgb(255 216 96 / 0.95), rgb(255 216 96 / 0.45) 42%, transparent 68%);
          animation: orbB 8s ease-in-out infinite;
          animation-delay: var(--d-b, 0ms);
        }
        .orb-blob-c {
          left: 22%;
          bottom: 8%;
          width: 56%;
          height: 56%;
          background: radial-gradient(circle, rgb(96 165 250 / 0.85), transparent 66%);
          animation: orbC 9s ease-in-out infinite;
          animation-delay: var(--d-c, 0ms);
        }
        .orb-sheen {
          position: absolute;
          inset: 0;
          border-radius: 9999px;
          background: radial-gradient(circle at 34% 26%, rgb(255 255 255 / 0.92), rgb(255 255 255 / 0.15) 30%, transparent 48%);
          pointer-events: none;
        }
        @keyframes orbFloat {
          0%   { transform: translate(0, 0) rotate(0deg); }
          25%  { transform: translate(5px, -9px) rotate(2.5deg); }
          50%  { transform: translate(-4px, -3px) rotate(-1.5deg); }
          75%  { transform: translate(-6px, -11px) rotate(1.5deg); }
          100% { transform: translate(0, 0) rotate(0deg); }
        }
        @keyframes orbBreath {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.05); }
        }
        @keyframes orbA {
          0%, 100% { transform: translate(0, 0) scale(1); }
          50% { transform: translate(14%, 10%) scale(1.12); }
        }
        @keyframes orbB {
          0%, 100% { transform: translate(0, 0) scale(1); }
          50% { transform: translate(-12%, -12%) scale(1.15); }
        }
        @keyframes orbC {
          0%, 100% { transform: translate(0, 0) scale(1); }
          50% { transform: translate(8%, -14%) scale(0.9); }
        }
        .is-still,
        .is-still .persona-orb,
        .is-still .orb-blob {
          animation: none;
        }
        @media (prefers-reduced-motion: reduce) {
          .orb-float, .persona-orb, .orb-blob { animation: none !important; }
        }
      `}</style>
    </div>
  );
}
