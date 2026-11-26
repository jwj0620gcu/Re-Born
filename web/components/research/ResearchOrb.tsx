import type { CSSProperties } from "react";
import PersonaOrb from "@/components/interview/PersonaOrb";

/** 궤도 고리 하나. 같은 고리를 구슬 뒤(back)·앞(front)에 반씩 나눠 그려 구슬을 감싸 도는 것처럼 보이게 한다 */
function Orbit({ tone, side }: { tone: "blue" | "yellow"; side: "back" | "front" }) {
  return (
    <span className={`research-orbit research-orbit-${tone} research-orbit-${side}`}>
      <span className="research-orbit-plane">
        <span className="research-orbit-arc" />
      </span>
    </span>
  );
}

/**
 * 조사 현황의 구슬. 조사 중에는 기울어진 고리 두 개가 구슬 둘레를 돌고(구슬은 멈춤),
 * 끝나면 고리가 사라진다. 구슬에는 음영·반사광·바닥 그림자를 얹어 입체감을 준다.
 */
export default function ResearchOrb({ size = 72, running }: { size?: number; running: boolean }) {
  return (
    <div aria-hidden="true" className="research-orb" style={{ ["--orb" as string]: `${size}px` } as CSSProperties}>
      <span className="research-orb-ground" />
      {running && <Orbit tone="blue" side="back" />}
      {running && <Orbit tone="yellow" side="back" />}
      <span className="research-orb-ball">
        <PersonaOrb size={size} still />
        <span className="research-orb-shade" />
      </span>
      {running && <Orbit tone="blue" side="front" />}
      {running && <Orbit tone="yellow" side="front" />}
    </div>
  );
}
