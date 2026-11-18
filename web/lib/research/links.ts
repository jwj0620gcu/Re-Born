/**
 * 3.I2 원문 바로가기 링크.
 * - PDF: `URL#page=N` — 대부분의 브라우저 PDF 뷰어가 그 쪽을 연다.
 * - HTML: 텍스트 조각 링크 `URL#:~:text=시작,끝` — 크롬·엣지·사파리가 해당 문단을 찾아 강조한다.
 *   지원하지 않는 브라우저는 그냥 문서 맨 위를 연다(링크가 깨지지는 않는다).
 * 링크는 수집 당시 최종 URL(리다이렉트 후)을 쓴다.
 */

const FRAGMENT_WORDS = 6;

/** 텍스트 조각 지시어에 쓸 수 있게 인코딩 (쉼표·대시·&는 지시어 문법 문자라 반드시 인코딩) */
function encodeFragmentPart(s: string): string {
  return encodeURIComponent(s).replace(/-/g, "%2D").replace(/,/g, "%2C").replace(/&/g, "%26");
}

/** 첫 문단 앞 단어 몇 개 ~ 마지막 문단 끝 단어 몇 개 */
export function textFragment(texts: readonly string[]): string | null {
  const first = texts[0]?.trim();
  const last = texts[texts.length - 1]?.trim();
  if (!first || !last) return null;
  const startWords = first.split(/\s+/);
  const endWords = last.split(/\s+/);
  // 짧은 문단(단어 수 ≤ 2*N)은 문단 전체를 시작어로 쓴다
  if (texts.length === 1 && startWords.length <= FRAGMENT_WORDS * 2) {
    return `:~:text=${encodeFragmentPart(first)}`;
  }
  const start = startWords.slice(0, FRAGMENT_WORDS).join(" ");
  const end = endWords.slice(-FRAGMENT_WORDS).join(" ");
  return `:~:text=${encodeFragmentPart(start)},${encodeFragmentPart(end)}`;
}

export function sourceLinks(opts: {
  finalUrl: string;
  kind: "pdf" | "html";
  page: number | null;
  texts: readonly string[];
}): { source: string; pdfPage: string | null } {
  const base = opts.finalUrl.split("#")[0];
  if (opts.kind === "pdf") {
    const pdfPage = opts.page ? `${base}#page=${opts.page}` : base;
    return { source: pdfPage, pdfPage };
  }
  const frag = textFragment(opts.texts);
  return { source: frag ? `${base}#${frag}` : base, pdfPage: null };
}
