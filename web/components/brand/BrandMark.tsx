/** 공익법센터 어필 워드마크. 어필 프로덕션 자산(역추출). */
export default function BrandMark({ className = "" }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/images/apil-logo.png"
      width={442}
      height={110}
      alt="공익법센터 어필"
      className={`block h-auto w-[clamp(150px,30vw,208px)] ${className}`.trim()}
    />
  );
}
