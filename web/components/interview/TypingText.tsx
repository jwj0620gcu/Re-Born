"use client";

import { useEffect, useRef, useState } from "react";

/** 한 글자가 나오는 간격(ms). 100자 질문이면 약 2초 */
const CHAR_MS = 20;

/**
 * 어시스턴트 말풍선의 글자를 쓰이는 순서대로 한 글자씩 보여 준다.
 * - 말풍선은 글자가 늘어나는 만큼 같이 길어진다(메신저처럼).
 * - onTick: 글자가 늘 때마다(말풍선이 커지니 대화창을 맨 아래로 따라 내릴 때), onDone: 다 나왔을 때.
 * - 움직임 줄이기 설정이면 한 번에 보여 준다. 화면 읽기 프로그램에는 처음부터 전체 문장을 읽어 준다.
 */
export default function TypingText({ text, onTick, onDone }: { text: string; onTick?: () => void; onDone?: () => void }) {
  const chars = Array.from(text); // 한글·이모지를 글자 단위로
  const [shown, setShown] = useState(0);
  // 콜백은 최신 것을 쓰되, 바뀌어도 타이머를 다시 시작하지 않는다
  const doneRef = useRef(onDone);
  const tickRef = useRef(onTick);
  useEffect(() => {
    doneRef.current = onDone;
    tickRef.current = onTick;
  }, [onDone, onTick]);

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
      tickRef.current?.();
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
      <span aria-hidden="true">{chars.slice(0, shown).join("")}</span>
    </>
  );
}
