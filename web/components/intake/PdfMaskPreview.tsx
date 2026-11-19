"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { joinTextItemsWithSpans, maskPattern, type Mask } from "@/lib/deid";

interface PdfMaskPreviewProps {
  files: File[];
  masks: Mask[];
  /** 스캔이 시작될 때(체크 초기화) */
  onRunStart?: () => void;
  /** 빔이 해당 마스킹을 지나는 순간 — maskId 전달(목록 체크 켜기) */
  onReveal?: (maskId: string) => void;
  /** 스캔 완료 */
  onDone?: () => void;
}

const MAX_PAGES = 8;
const PAGE_MS = 1700;
const RENDER_SCALE = 2; // canvas 해상도 배율

interface ItemBox {
  str: string;
  x: number; // % (왼쪽)
  y: number; // % (위)
  w: number; // %
  h: number; // %
  start: number; // 페이지 텍스트(text)에서의 위치 [start, end)
  end: number;
}
interface Page {
  img: string; // dataURL
  aspect: number; // height / width
  text: string; // joinTextItems로 이어 붙인 페이지 텍스트
  items: ItemBox[];
}

/**
 * 페이지 항목마다 가릴 마스킹 id(없으면 null). 마스크 원문을 이어 붙인 페이지 텍스트에서 모두 찾고,
 * 겹치는 항목을 전부 가린다 — 글자 단위로 쪼개진 PDF·두 줄 주소도 가려진다.
 */
export function itemMaskIds(page: Pick<Page, "text" | "items">, masks: Mask[]): (string | null)[] {
  const ids: (string | null)[] = page.items.map(() => null);
  for (const m of masks) {
    if (!m.enabled || !m.original) continue;
    if (m.original.trim().length < 2) continue;
    // 공백·줄바꿈 차이는 무시 (직접 추가한 항목은 글자 사이 띄어쓰기까지) — applyMasks와 같은 패턴
    for (const hit of page.text.matchAll(maskPattern(m, "gi"))) {
      const s = hit.index;
      const e = s + hit[0].length;
      page.items.forEach((it, i) => {
        if (ids[i] === null && it.start < e && it.end > s) ids[i] = m.id;
      });
    }
  }
  return ids;
}

/**
 * 미리보기 양옆의 큰 페이지 넘김 화살표. 넘길 장이 있으면 주요 버튼과 같은 파랑, 없으면 회색·비활성.
 * 넓은 화면에서는 뷰어 바깥 여백에, 좁은 화면에서는 뷰어 안쪽 가장자리에 둔다.
 */
function SideArrow({ side, disabled, onClick }: { side: "left" | "right"; disabled: boolean; onClick: () => void }) {
  const left = side === "left";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={left ? "이전 페이지" : "다음 페이지"}
      className={[
        "absolute top-1/2 z-10 flex h-24 w-10 -translate-y-1/2 items-center justify-center rounded-xl transition-colors",
        left ? "left-1 md:-left-12" : "right-1 md:-right-12",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue",
        disabled
          ? "cursor-default text-gray-300"
          : "cursor-pointer text-brand-blue hover:bg-secondary-50 active:bg-secondary-100",
      ].join(" ")}
    >
      <svg viewBox="0 0 24 48" className="h-14 w-7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={left ? "M18 6 6 24l12 18" : "M6 6l12 18L6 42"} />
      </svg>
    </button>
  );
}

/** 실제 PDF 페이지를 그대로 렌더하고, 개인정보 위치에 검은 박스를 얹는다. 스캔 빔이 지나가며 드러난다. */
export default function PdfMaskPreview({ files, masks, onRunStart, onReveal, onDone }: PdfMaskPreviewProps) {
  const [pages, setPages] = useState<Page[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const masksRef = useRef(masks);
  masksRef.current = masks;
  const cbRef = useRef({ onRunStart, onReveal, onDone });
  cbRef.current = { onRunStart, onReveal, onDone };

  // 파일 → 페이지 이미지 + 텍스트 좌표 (파일이 바뀔 때만)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    setPages([]);

    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();

        const out: Page[] = [];
        for (const file of files) {
          if (out.length >= MAX_PAGES) break;
          const data = await file.arrayBuffer();
          const doc = await pdfjs.getDocument({ data }).promise;
          for (let p = 1; p <= doc.numPages && out.length < MAX_PAGES; p++) {
            const page = await doc.getPage(p);
            const viewport = page.getViewport({ scale: RENDER_SCALE });
            const canvas = document.createElement("canvas");
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            const ctx = canvas.getContext("2d");
            if (!ctx) continue;
            await page.render({ canvasContext: ctx, viewport }).promise;
            const img = canvas.toDataURL("image/png");

            const tc = await page.getTextContent();
            const { text, spans } = joinTextItemsWithSpans(tc.items);
            const items: ItemBox[] = [];
            for (const [i, it] of tc.items.entries()) {
              const span = spans[i];
              if (!("str" in it) || !it.str.trim() || !span) continue;
              const tx = pdfjs.Util.transform(viewport.transform, it.transform);
              const fh = Math.hypot(tx[2], tx[3]) || it.height * RENDER_SCALE;
              const w = it.width * RENDER_SCALE;
              const padX = 2;
              const padY = 3;
              const x = tx[4] - padX;
              const y = tx[5] - fh - padY;
              items.push({
                str: it.str,
                x: (x / viewport.width) * 100,
                y: (y / viewport.height) * 100,
                w: ((w + padX * 2) / viewport.width) * 100,
                h: ((fh + padY * 2) / viewport.height) * 100,
                start: span[0],
                end: span[1],
              });
            }
            out.push({ img, aspect: viewport.height / viewport.width, text, items });
          }
          await doc.destroy();
        }
        if (!cancelled) {
          setPages(out);
          setFailed(out.length === 0);
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          setFailed(true);
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [files]);

  // 스캔 재생 상태
  const [done, setDone] = useState(false);
  const [pageIdx, setPageIdx] = useState(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  // 빔이 각 마스킹을 '지나는 순간'을 계산해, 그 타이밍에 맞춰 목록 체크를 켠다.
  useEffect(() => {
    if (loading || !pages.length) return;
    cbRef.current.onRunStart?.();
    setDone(false);
    setPageIdx(0);
    timers.current.forEach(clearTimeout);
    timers.current = [];

    // 스캔이 진행되며 페이지를 자동으로 넘긴다.
    pages.forEach((_, pi) => {
      if (pi > 0) timers.current.push(setTimeout(() => setPageIdx(pi), pi * PAGE_MS));
    });
    // 끝나면 첫 장으로 돌아와 검토 시작
    if (pages.length > 1) {
      timers.current.push(setTimeout(() => setPageIdx(0), pages.length * PAGE_MS + 300));
    }

    const earliest = new Map<string, number>();
    pages.forEach((pg, pi) => {
      const ids = itemMaskIds(pg, masksRef.current);
      for (const [ii, it] of pg.items.entries()) {
        const id = ids[ii];
        if (!id) continue;
        const y = Math.min(Math.max(it.y, 0), 100);
        const t = pi * PAGE_MS + (y / 100) * PAGE_MS;
        if (!earliest.has(id) || t < earliest.get(id)!) earliest.set(id, t);
      }
    });
    for (const [id, t] of earliest) {
      timers.current.push(setTimeout(() => cbRef.current.onReveal?.(id), Math.max(0, t - 120)));
    }
    timers.current.push(
      setTimeout(() => {
        setDone(true);
        cbRef.current.onDone?.();
      }, pages.length * PAGE_MS + 200),
    );

    return () => {
      timers.current.forEach(clearTimeout);
      timers.current = [];
    };
  }, [pages, loading]);

  const pageMaskIds = useMemo(() => pages.map((pg) => itemMaskIds(pg, masks)), [pages, masks]);
  // "N곳" = 미리보기에서 가린 활성 마스킹 수(박스 조각 수가 아님) — 목록의 활성 항목 수와 맞춘다
  const maskCount = useMemo(() => new Set(pageMaskIds.flat().filter(Boolean)).size, [pageMaskIds]);

  if (loading) {
    return (
      <div className="flex min-h-[320px] flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-gray-200 bg-gray-50 text-gray-400">
        <svg className="size-7 animate-spin text-brand-blue" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" />
          <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
        <p className="text-[0.85rem]">문서를 불러오는 중…</p>
      </div>
    );
  }
  if (failed) {
    return (
      <div className="flex min-h-[200px] flex-1 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 p-4 text-center text-[0.85rem] text-amber-700">
        문서를 이미지로 표시할 수 없어요. 그래도 왼쪽 목록의 개인정보는 비식별되어 전송됩니다.
      </div>
    );
  }

  return (
    <div className="flex min-h-[320px] flex-col">
      <div className="mb-2">
        {done ? (
          <p className="inline-flex items-center gap-2 text-[1.1rem] font-extrabold tracking-[-0.02em] text-[#0f1b3d]">
            <span className="mask-pop flex size-6 items-center justify-center rounded-full bg-brand-blue text-white">
              <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="m20 6-11 11-5-5" />
              </svg>
            </span>
            마스킹 완료! 개인정보가 들어있는 <span className="text-brand-blue">{maskCount}곳</span>을 지웠어요!
          </p>
        ) : (
          <p className="inline-flex items-center gap-2 text-[1.1rem] font-extrabold tracking-[-0.02em] text-[#415178]">
            <span className="size-2.5 animate-pulse rounded-full bg-brand-blue" />
            개인정보를 지우는 중…
          </p>
        )}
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
      `}</style>

      <div className="relative">
      <SideArrow side="left" disabled={pageIdx === 0} onClick={() => setPageIdx((i) => Math.max(0, i - 1))} />
      <SideArrow
        side="right"
        disabled={pageIdx >= pages.length - 1}
        onClick={() => setPageIdx((i) => Math.min(pages.length - 1, i + 1))}
      />
      <div className="flex h-[calc(100dvh-320px)] min-h-[360px] w-full flex-col overflow-hidden rounded-xl bg-[#3b4048] ring-1 ring-black/10">
        {/* 뷰어 툴바 */}
        <div className="flex items-center justify-center gap-4 border-b border-black/25 bg-[#2c3036] px-4 py-2 text-[0.82rem] font-medium text-gray-300">
          <button
            type="button"
            onClick={() => setPageIdx((i) => Math.max(0, i - 1))}
            disabled={pageIdx === 0}
            className="flex size-6 cursor-pointer items-center justify-center rounded hover:bg-white/10 disabled:cursor-default disabled:opacity-30"
            aria-label="이전 페이지"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>
          </button>
          <span>
            페이지 <span className="font-bold text-white">{pageIdx + 1}</span>
            <span className="text-gray-400"> / {pages.length}</span>
          </span>
          <button
            type="button"
            onClick={() => setPageIdx((i) => Math.min(pages.length - 1, i + 1))}
            disabled={pageIdx >= pages.length - 1}
            className="flex size-6 cursor-pointer items-center justify-center rounded hover:bg-white/10 disabled:cursor-default disabled:opacity-30"
            aria-label="다음 페이지"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>
          </button>
        </div>

        {/* 페이지 영역 (폭 맞춤 — 긴 문서는 뷰어 안에서 세로 스크롤) */}
        <div className="flex-1 overflow-auto">
          {(() => {
            const pg = pages[pageIdx];
            if (!pg) return null;
            return (
              <div
                key={pageIdx}
                className="scan-page relative w-full overflow-hidden bg-white"
                style={{ aspectRatio: `1 / ${pg.aspect}` }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={pg.img} alt={`문서 ${pageIdx + 1}페이지`} className="absolute inset-0 size-full select-none object-contain" draggable={false} />

                {/* 검은 마스킹 오버레이 */}
                <div className={done ? "pointer-events-none absolute inset-0" : "scan-redact pointer-events-none absolute inset-0"}>
                  {pg.items.map((it, ii) =>
                    pageMaskIds[pageIdx]?.[ii] ? (
                      <span
                        key={ii}
                        aria-label="가림"
                        className="absolute rounded-[2px] bg-[#0b1220]"
                        style={{ left: `${it.x}%`, top: `${it.y}%`, width: `${it.w}%`, height: `${it.h}%` }}
                      />
                    ) : null,
                  )}
                </div>

                {/* 스캔 빔 (스캔 중에만) */}
                {!done && <span aria-hidden className="scan-beam pointer-events-none absolute inset-x-0" />}
              </div>
            );
          })()}
        </div>
      </div>
      </div>

      <style jsx>{`
        .scan-redact {
          clip-path: inset(0 0 100% 0);
          animation: scanReveal ${PAGE_MS}ms ease-in-out both;
        }
        .scan-beam {
          top: 0;
          height: 30px;
          background: linear-gradient(to bottom, transparent, rgb(37 99 235 / 0.12), rgb(37 99 235 / 0.5));
          border-bottom: 2px solid rgb(37 99 235 / 0.9);
          box-shadow: 0 0 20px 3px rgb(37 99 235 / 0.4);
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
            top: -30px;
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
