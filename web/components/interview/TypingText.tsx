"use client";

import { useEffect, useRef, useState } from "react";

/** 한 글자가 나오는 간격(ms). 100자 질문이면 약 2초 */
const CHAR_MS = 20;

/**
 * 어시스턴트 말풍선의 글자를 쓰이는 순서대로 한 글자씩 보여 준다.
 * - 아직 안 나온 글자도 투명하게 자리를 차지해, 말풍선 크기가 처음부터 정해지고 줄이 흔들리지 않는다.
 * - onDone: 다 나왔을 때.
 * - 움직임 줄이기 설정이면 한 번에 보여 준다. 화면 읽기 프로그램에는 처음부터 전체 문장을 읽어 준다.
 */
export default function TypingText({ text, onDone }: { text: string; onDone?: () => void }) {
  const chars = Array.from(text); // 한글·이모지를 글자 단위로
  const [shown, setShown] = useState(0);
  // 콜백은 최신 것을 쓰되, 바뀌어도 타이머를 다시 시작하지 않는다
  const doneRef = useRef(onDone);
  useEffect(() => {
    doneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const total = Array.from(text).length;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(total);
      doneRef.current?.();
      return;
    }
    let n = 0;
    setShown(0);
    const timer = setInterval(() => {
      n += 1;
      setShown(n);
      if (n >= total) {
        clearInterval(timer);
        doneRef.current?.();
      }
    }, CHAR_MS);
    return () => clearInterval(timer);
  }, [text]);

  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {chars.slice(0, shown).join("")}
        <span className="invisible">{chars.slice(shown).join("")}</span>
      </span>
    </>
  );
}
