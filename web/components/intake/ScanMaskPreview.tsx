"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { maskDoneText, maskPattern, type Mask } from "@/lib/deid";

interface ScanMaskPreviewProps {
  rawText: string;
  masks: Mask[];
  onRunStart?: () => void;
  onDone?: () => void;
}

/** at = 글자 조각이 쪽 텍스트에서 시작하는 위치(글자 문서 쪽에서 고른 글자를 되짚을 때).
 * id = 가림 조각이 그 자리만 가린 마스킹의 첫 조각일 때 그 마스킹 id(×를 붙인다) */
type Seg = { t: string; mask: boolean; w?: number; at?: number; id?: string };

const LINES_PER_PAGE = 13;
const MAX_PAGES = 6;
const PAGE_MS = 1700; // 페이지당 스캔 시간
const WRAP = 58; // 긴 줄을 이 글자수 근처에서 줄바꿈해 '줄 단위'로 훑는다

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 긴 한 줄을 단어 경계에서 WRAP 글자 근처로 쪼개, 스캔이 줄 단위로 지나가게 한다. */
function wrapLine(line: string): string[] {
  if (line.length <= WRAP) return [line];
  const words = line.split(/(\s+)/);
  const out: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + w).length > WRAP && cur.trim()) {
      out.push(cur.trimEnd());
      cur = w.trimStart();
    } else {
      cur += w;
    }
  }
  if (cur.trim()) out.push(cur.trimEnd());
  return out.length ? out : [line];
}

/** 한 줄을 '텍스트 / 가림' 조각으로 나눈다. 가림 조각은 원문 길이만큼 폭을 준다. */
export function buildSegments(line: string, active: Mask[], lenByPh: Map<string, number>): Seg[] {
  if (!active.length || !line) return [{ t: line || " ", mask: false }];
  let masked = line;
  for (const m of [...active].sort((a, b) => b.original.length - a.original.length)) {
    masked = masked.replace(maskPattern(m), m.placeholder);
  }
  const phs = active.map((m) => m.placeholder);
  const re = new RegExp(`(${phs.map(esc).join("|")})`, "g");
  const parts = masked.split(re).filter((p) => p !== "");
  if (!parts.length) return [{ t: " ", mask: false }];
  return parts.map((p) =>
    phs.includes(p)
      ? { t: p, mask: true, w: Math.min(Math.max(lenByPh.get(p) ?? 4, 3), 22) }
      : { t: p, mask: false },
  );
}

/**
 * 쪽 텍스트를 줄마다 '글자 / 가림' 조각으로. 가릴 범위(maskRanges)를 그대로 쓰고, 줄을 넘는 범위는 줄마다 나눈다.
 * 글자 조각에는 쪽 텍스트 위치(at)를 단다.
 */
export function lineSegments(text: string, ranges: readonly (readonly [number, number, string, string?])[]): Seg[][] {
  const out: Seg[][] = [];
  const seen = new Set<string>();
  let off = 0;
  for (const line of text.split("\n")) {
    const end = off + line.length;
    const segs: Seg[] = [];
    let at = off;
    for (const [s, e, ph, id] of ranges) {
      const a = Math.max(s, at);
      const b = Math.min(e, end);
      if (b <= a) continue;
      if (a > at) segs.push({ t: text.slice(at, a), mask: false, at });
      // 줄을 넘는 범위는 첫 조각에만 id — ×가 한 번만 붙는다
      const first = id !== undefined && !seen.has(id);
      if (first) seen.add(id);
      segs.push({ t: ph, mask: true, w: Math.min(Math.max(b - a, 3), 22), ...(first ? { id } : {}) });
      at = b;
    }
    if (end > at) segs.push({ t: text.slice(at, end), mask: false, at });
    out.push(segs.length ? segs : [{ t: " ", mask: false }]);
    off = end + 1;
  }
  return out;
}

/** removeX = 가림 조각(id 있는 것) 오른쪽 위에 붙일 ×를 그린다 — 가린 층(redacted)에서만 */
export function Line({ segs, redacted, removeX }: { segs: Seg[]; redacted: boolean; removeX?: (id: string) => ReactNode }) {
  return (
    <div className="whitespace-pre-wrap leading-[1.9] [word-break:break-word]">
      {segs.map((s, i) =>
        s.mask ? (
          <span
            key={i}
            aria-label="가림"
            className={[
              "relative mx-0.5 inline-block translate-y-[3px] rounded-[3px] align-baseline",
              redacted ? "bg-[#0b1220]" : "bg-gray-200",
            ].join(" ")}
            style={{ width: `${s.w}ch`, height: "1.05em" }}
          >
            {redacted && s.id && removeX?.(s.id)}
          </span>
        ) : (
          <span key={i} data-at={redacted ? undefined : s.at}>
            {s.t}
          </span>
        ),
      )}
    </div>
  );
}

/** 추출 텍스트를 문서 페이지로 재구성하고, 스캔 빔이 지나가며 개인정보를 검게 덮는 애니메이션. */
export default function ScanMaskPreview({ rawText, masks, onRunStart, onDone }: ScanMaskPreviewProps) {
  const cbRef = useRef({ onRunStart, onDone });
  cbRef.current = { onRunStart, onDone };
  const active = useMemo(() => masks.filter((m) => m.enabled && m.original), [masks]);
  const lenByPh = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of active) map.set(m.placeholder, m.original.length);
    return map;
  }, [active]);

  const { pages, extraPages } = useMemo(() => {
    const clean = rawText.replace(/\r/g, "").trim();
    // PDF 페이지는 빈 줄로 구분된다(readPdfText가 페이지마다 "\n\n"). 블록=페이지로 본다.
    const blocks = clean.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
    let pageTexts: string[];
    if (blocks.length >= 2) {
      pageTexts = blocks;
    } else {
      const lines = clean.split("\n");
      pageTexts = [];
      for (let i = 0; i < lines.length; i += LINES_PER_PAGE) {
        pageTexts.push(lines.slice(i, i + LINES_PER_PAGE).join("\n"));
      }
      if (!pageTexts.length) pageTexts = [clean];
    }
    const shown = pageTexts.slice(0, MAX_PAGES);
    const built = shown.map((pt) =>
      pt
        .split("\n")
        .flatMap((l) => wrapLine(l))
        .map((l) => buildSegments(l, active, lenByPh)),
    );
    return { pages: built, extraPages: Math.max(0, pageTexts.length - shown.length) };
  }, [rawText, active, lenByPh]);

  // 재생 상태: rawText가 바뀌면 처음부터 다시 훑는다.
  const [runKey, setRunKey] = useState(0);
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    cbRef.current.onRunStart?.();
    setDone(false);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setDone(true);
      cbRef.current.onDone?.();
    }, pages.length * PAGE_MS + 200);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [runKey, pages.length]);

  // rawText 변경 시 자동 재생
  useEffect(() => setRunKey((k) => k + 1), [rawText]);

  const activeCount = active.reduce((n, m) => n + Math.max(1, m.count), 0);

  return (
    <div className="flex min-h-[320px] flex-col">
      <div className="mb-3">
        {done ? (
          <p className="inline-flex items-center gap-2.5 text-[1.25rem] font-extrabold tracking-[-0.02em] text-[#0f1b3d]">
            <span className="mask-pop flex size-7 items-center justify-center rounded-full bg-brand-blue text-white">
              <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="m20 6-11 11-5-5" />
              </svg>
            </span>
            {maskDoneText(activeCount)}
          </p>
        ) : (
          <p className="inline-flex items-center gap-2.5 text-[1.25rem] font-extrabold tracking-[-0.02em] text-[#415178]">
            <span className="size-3 animate-pulse rounded-full bg-brand-blue" />
            개인정보를 가리는 중…
          </p>
        )}
      </div>

      <div className="h-[calc(100dvh-360px)] min-h-[300px] overflow-auto rounded-xl border border-gray-200 bg-gray-100 p-5">
        <div key={runKey} className="mx-auto flex max-w-[720px] flex-col gap-6">
          {pages.map((page, pi) => (
            <div
              key={pi}
              className="scan-page relative overflow-hidden rounded-md bg-white px-5 py-4 text-[0.8rem] text-gray-700 shadow-[0_6px_20px_-10px_rgb(15_27_61/0.3)] ring-1 ring-gray-200"
              style={{ animationDelay: `${pi * PAGE_MS}ms` }}
            >
              {/* 밑 레이어: 아직 안 가린 모습(연회색 자리) */}
              <div aria-hidden className="select-none">
                {page.map((segs, li) => (
                  <Line key={li} segs={segs} redacted={false} />
                ))}
              </div>

              {/* 위 레이어: 검게 덮은 모습 — 빔이 지난 만큼만 드러난다 */}
              <div
                className="scan-redact pointer-events-none absolute inset-0 select-none px-5 py-4"
                style={{ animationDelay: `${pi * PAGE_MS}ms` }}
              >
                {page.map((segs, li) => (
                  <Line key={li} segs={segs} redacted />
                ))}
              </div>

              {/* 스캔 빔 */}
              <span
                aria-hidden
                className="scan-beam pointer-events-none absolute inset-x-0"
                style={{ animationDelay: `${pi * PAGE_MS}ms` }}
              />

              <span className="absolute bottom-1.5 right-2 text-[0.62rem] font-medium text-gray-300">
                {pi + 1}
              </span>
            </div>
          ))}

          {extraPages > 0 && (
            <p className="text-center text-[0.72rem] text-gray-400">+ {extraPages}페이지 더 · 전체 동일하게 마스킹됩니다</p>
          )}
        </div>
      </div>

      <style jsx>{`
        .mask-pop {
          animation: maskPop 0.42s cubic-bezier(0.34, 1.56, 0.64, 1) both;
        }
        @keyframes maskPop {
          0% {
            transform: scale(0.2);
            opacity: 0;
          }
          60% {
            transform: scale(1.25);
          }
          100% {
            transform: scale(1);
            opacity: 1;
          }
        }
        .scan-redact {
          clip-path: inset(0 0 100% 0);
          animation: scanReveal ${PAGE_MS}ms ease-in-out both;
        }
        .scan-beam {
          top: 0;
          height: 26px;
          background: linear-gradient(
            to bottom,
            transparent,
            rgb(37 99 235 / 0.1),
            rgb(37 99 235 / 0.55)
          );
          border-bottom: 2px solid rgb(37 99 235 / 0.85);
          box-shadow: 0 0 18px 2px rgb(37 99 235 / 0.35);
          opacity: 0;
          animation: scanBeam ${PAGE_MS}ms ease-in-out both;
        }
        @keyframes scanReveal {
          from {
            clip-path: inset(0 0 100% 0);
          }
          to {
            clip-path: inset(0 0 0 0);
          }
        }
        @keyframes scanBeam {
          0% {
            top: -26px;
            opacity: 0;
          }
          8% {
            opacity: 1;
          }
          92% {
            opacity: 1;
          }
          100% {
            top: 100%;
            opacity: 0;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .scan-redact {
            clip-path: inset(0 0 0 0);
            animation: none;
          }
          .scan-beam {
            display: none;
          }
        }
      `}</style>
    </div>
  );
}
