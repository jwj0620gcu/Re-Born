import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { DocRow } from "@/lib/research/types";

/** 쟁점 제목 글씨 크기(px): 한 줄에 안 들어오면 MIN까지 줄인다. MIN에서도 넘치면 그때만 줄을 바꾼다 */
const TITLE_MAX_PX = 16;
const TITLE_MIN_PX = 11;

/** 한 줄에 들어오도록 글씨 크기를 스스로 줄이는 쟁점 제목. 칸 폭이 바뀌면 다시 맞춘다 */
function FitTitle({ text }: { text: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const [size, setSize] = useState(TITLE_MAX_PX);
  const [wrap, setWrap] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.whiteSpace = "nowrap";
      let px = TITLE_MAX_PX;
      el.style.fontSize = `${px}px`;
      while (px > TITLE_MIN_PX && el.scrollWidth > el.clientWidth) {
        px -= 0.5;
        el.style.fontSize = `${px}px`;
      }
      const overflow = el.scrollWidth > el.clientWidth;
      el.style.whiteSpace = "";
      el.style.fontSize = "";
      setSize(px);
      setWrap(overflow);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);

  return (
    <h3 ref={ref} title={text} style={{ fontSize: `${size}px` }}
      className={`font-bold leading-snug text-black ${wrap ? "break-keep [overflow-wrap:anywhere]" : "whitespace-nowrap"}`}>
      {text}
    </h3>
  );
}

function sourceUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

/**
 * 읽지 않은 문서에 붙이는 한 줄. 접근 실패 여부와 내부 사유(차단·시간 초과 등)는 화면에 드러내지 않는다 —
 * 변호사에게 필요한 것은 "이 문서는 직접 열어 봐야 한다"는 사실뿐이다. 사유는 조사 기록(문서 행의 level)에 남아 있다.
 */
function unreadNote(running: boolean): string {
  return running ? "읽을 차례를 기다리는 중" : "링크에서 원문을 직접 확인할 수 있어요";
}

function DocumentRow({ row, note, evidence, onReview }: { row: DocRow; note?: string; evidence?: number; onReview?: () => void }) {
  const source = sourceUrl(row.url);
  const meta = [row.publisher ?? source?.hostname, row.published].filter(Boolean).join(" · ");
  return (
    <li className="research-msg space-y-1 py-3">
      <div className="min-w-0">
        {source ? (
          <a href={source.href} target="_blank" rel="noreferrer" className={`break-keep text-sm font-semibold underline-offset-4 [overflow-wrap:anywhere] hover:text-secondary-700 hover:underline ${note ? "text-gray-700" : "text-gray-900"}`}>
            {row.title || source.hostname} <span aria-hidden="true" className="text-gray-500">↗</span>
          </a>
        ) : (
          <p className="text-sm font-semibold text-gray-900 [overflow-wrap:anywhere]">{row.title || "제목 미상"}</p>
        )}
        {meta && <p className="mt-1 text-xs text-gray-600 [overflow-wrap:anywhere]">{meta}</p>}
        {note && <p className="mt-1 break-keep text-xs text-gray-500">{note}</p>}
      </div>
      {evidence !== undefined && evidence > 0 && (
        <button type="button" onClick={onReview}
          className="rounded-md py-1 text-sm font-bold text-secondary-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-secondary-700">
          근거 {evidence}개 보기
        </button>
      )}
    </li>
  );
}

function Folded({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="mt-2 rounded-lg bg-gray-50 px-3 py-2">
      <summary className="cursor-pointer rounded text-xs font-bold text-gray-600 focus-visible:outline-2 focus-visible:outline-secondary-700">{label}</summary>
      <ul className="mt-1 divide-y divide-gray-200">{children}</ul>
    </details>
  );
}

export default function ResearchProgress({ documents, evidenceByDocument, issues, running, onReviewSource }: {
  documents: DocRow[];
  evidenceByDocument: ReadonlyMap<string, ReadonlyMap<string, number>>;
  issues: { id: string; text: string }[];
  running: boolean;
  onReviewSource: (row: DocRow, issueId: string) => void;
}) {
  return (
    <section aria-labelledby="source-ledger" className="border-t border-gray-200">
      <h2 id="source-ledger" className="px-4 py-3 text-base font-bold text-gray-900 sm:px-6">쟁점별 문서 목록</h2>
      <div className="divide-y divide-gray-200 border-t border-gray-200">
        {issues.map(issue => {
          const matches = documents.filter(row => row.issueIds.includes(issue.id));
          const count = (row: DocRow) => (row.docId ? evidenceByDocument.get(row.docId)?.get(issue.id) : undefined) ?? 0;
          // 근거가 나온 문서만 보여 준다. 읽었지만 근거가 없던 문서는 숨기고, 읽지 않은 문서는 링크만 남겨 접어 둔다
          const withEvidence = matches.filter(row => count(row) > 0);
          const unread = matches.filter(row => row.level.kind !== "read" && count(row) === 0);
          const evidenceTotal = withEvidence.reduce((sum, row) => sum + count(row), 0);
          // 쟁점마다 접어 두고(토글), 제목 줄에 문서·근거 수만 보여 준다 — 펼치면 문서 목록
          return (
            <details key={issue.id} className="group">
              <summary className="flex cursor-pointer list-none items-start gap-2.5 px-4 py-3 hover:bg-gray-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-secondary-700 sm:px-6 [&::-webkit-details-marker]:hidden">
                <span className="shrink-0 whitespace-nowrap rounded-md bg-secondary-50 px-2 py-0.5 text-xs font-bold leading-5 text-secondary-800">쟁점 {issue.id}</span>
                <div className="min-w-0 flex-1">
                  <FitTitle text={issue.text} />
                  <span className="mt-0.5 block text-xs text-gray-500">
                    {withEvidence.length > 0 ? `문서 ${withEvidence.length}건 · 근거 ${evidenceTotal}개` : running ? "찾는 중" : "근거가 나온 문서 없음"}
                  </span>
                </div>
                <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-1 size-4 shrink-0 text-gray-400 transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </summary>
              <div className="px-4 pb-3 sm:px-6">
              {withEvidence.length === 0 ? (
                <p className="mt-2 text-sm text-gray-600">{running ? "근거를 찾으면 여기에 표시됩니다." : matches.length ? "이 쟁점에서 근거가 나온 문서가 없습니다." : "이 쟁점에서 찾은 문서가 없습니다."}</p>
              ) : (
                <ul className="mt-2 divide-y divide-gray-100">
                  {withEvidence.map(row => (
                    <DocumentRow key={row.key ?? row.url} row={row} evidence={count(row)} onReview={() => onReviewSource(row, issue.id)} />
                  ))}
                </ul>
              )}
              {unread.length > 0 && (
                <Folded label={`${running ? "아직 읽지 않은 문서" : "함께 찾은 문서"} ${unread.length}건`}>
                  {unread.map(row => <DocumentRow key={row.key ?? row.url} row={row} note={unreadNote(running)} />)}
                </Folded>
              )}
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}
