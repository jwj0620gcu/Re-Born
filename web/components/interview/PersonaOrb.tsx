"use client";

/** AI 페르소나 아바타: 브랜드(블루+앰버)로 빛나는 그라데이션 오브. 은은하게 숨 쉬듯 움직인다. */
export default function PersonaOrb({ size = 112, thinking = false }: { size?: number; thinking?: boolean }) {
  return (
    <div className={["orb-float", thinking ? "is-thinking" : ""].join(" ")} style={{ width: size, height: size }} aria-hidden>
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
        }
        .is-thinking {
          animation: orbFloat 1.8s ease-in-out infinite;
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
        }
        .orb-blob-b {
          right: -4%;
          bottom: -2%;
          width: 64%;
          height: 64%;
          background: radial-gradient(circle, rgb(255 216 96 / 0.95), rgb(255 216 96 / 0.45) 42%, transparent 68%);
          animation: orbB 8s ease-in-out infinite;
        }
        .orb-blob-c {
          left: 22%;
          bottom: 8%;
          width: 56%;
          height: 56%;
          background: radial-gradient(circle, rgb(96 165 250 / 0.85), transparent 66%);
          animation: orbC 9s ease-in-out infinite;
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
        @media (prefers-reduced-motion: reduce) {
          .orb-float, .persona-orb, .orb-blob { animation: none !important; }
        }
      `}</style>
    </div>
  );
}
