/** Re:Cord 로고 (심볼 + 워드마크). */
export default function BrandMark({ className = "" }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/images/record-logo.png"
      width={504}
      height={173}
      alt="Re:Cord"
      className={`block h-auto w-[clamp(150px,30vw,208px)] ${className}`.trim()}
    />
  );
}
