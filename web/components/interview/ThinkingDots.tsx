/**
 * 어시스턴트가 생각하는 중 — 점 세 개가 차례로 통통 튄다(메신저 "입력 중" 표시처럼).
 * 화면 읽기 프로그램에는 label을 읽어 준다. 움직임 줄이기 설정이면 멈춘 점으로 보인다(globals.css .thinking-dot).
 */
export default function ThinkingDots({ label }: { label: string }) {
  return (
    <span className="inline-flex h-[1.6em] items-center gap-[5px]" role="status" aria-label={label}>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          aria-hidden="true"
          className="thinking-dot size-[7px] rounded-full bg-gray-400"
          style={{ animationDelay: `${i * 0.16}s` }}
        />
      ))}
    </span>
  );
}
