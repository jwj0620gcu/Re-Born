"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  boxedRuns,
  boxShown,
  charRangeX,
  isOcrImage,
  itemMaskRanges,
  joinRuns,
  joinTextItemsWithSpans,
  maskDoneText,
  maskRanges,
  maskSpans,
  pageMasks,
  readFileText,
  spotNth,
  spotTerms,
  type DrawnBox,
  type Mask,
} from "@/lib/deid";
import type { FileOcr } from "@/lib/ocr";
import { Line, lineSegments } from "./ScanMaskPreview";

/** 스캔 쪽 위에 사용자가 끌어서 그린 가림 상자 (쪽 크기 대비 %). maskIds = 상자 아래 OCR 낱말로 생긴 마스킹 */
export type ScanBox = DrawnBox;
/** 스캔본 File → 쪽 번호(1부터) → 상자. 브라우저 메모리에만 두고 서버로 보내지 않는다 */
export type ScanBoxes = Map<File, Record<number, ScanBox[]>>;

interface PdfMaskPreviewProps {
  files: File[];
  /** files 중 스캔본·사진 — 쪽 이미지에서 끌어서 가린다 */
  scanFiles?: File[];
  /** 업로드 때 OCR로 읽은 스캔본 쪽들 — 다시 읽지 않고 그대로 쪽 글자·낱말 상자로 쓴다 */
  ocrPages?: Map<File, FileOcr>;
  boxes?: ScanBoxes;
  masks: Mask[];
  /** 스캔이 시작될 때(체크 초기화) */
  onRunStart?: () => void;
  /** 빔이 해당 마스킹을 지나는 순간 — maskId 전달(목록 체크 켜기) */
  onReveal?: (maskId: string) => void;
  /** 스캔 완료 */
  onDone?: () => void;
  /** 글자 PDF 쪽에서 끌어 그린 상자 속 글자, 글자 문서 쪽에서 마우스로 고른 글자 — 그 자리 한 곳만 가린다.
   * nth = 문서 전체(쪽들을 이은 글)에서 그 글자의 몇 번째(0부터) 등장인지 */
  onPickSpots?: (spots: { term: string; nth: number }[]) => void;
  /** 스캔 쪽에 상자를 새로 그렸을 때 — spots = 상자 아래 OCR 낱말(그 자리 한 곳만 가린다, OCR 글자가 없으면 빈 배열) */
  onBoxAdd?: (file: File, pageNo: number, box: ScanBox, spots: { term: string; nth: number }[]) => void;
  /** 상자의 ×를 눌렀을 때 (상자와 상자로 생긴 마스킹을 같이 지운다) */
  onBoxRemove?: (file: File, pageNo: number, box: ScanBox) => void;
  /** 글자 PDF 쪽에서 끌어 가린 자리의 ×를 눌렀을 때 — 그 마스킹을 목록에서 지운다 */
  onMaskRemove?: (maskId: string) => void;
}

/** 끌어서 가린 자리를 실수로 그렸을 때 지우는 ×. 가림 칸 오른쪽 위에 붙는다 */
function RemoveX({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="가림 지우기"
      title="가림 지우기"
      // 아래 끌기 층이 새 상자를 그리기 시작하지 않게 막는다
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onClick}
      className="pointer-events-auto absolute -right-2 -top-2 z-10 flex size-5 cursor-pointer items-center justify-center rounded-full bg-white text-gray-600 shadow ring-1 ring-black/10 transition-colors hover:text-red-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-red-500"
    >
      <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
        <path d="M6 6l12 12M18 6 6 18" />
      </svg>
    </button>
  );
}

/** 끌어서(또는 마우스로 골라서) 그 자리만 가린 마스킹 — makeSpotMask가 만든 것 */
const isSpotMask = (id: string) => id.startsWith("직접::");

/** 스캔 애니메이션이 자동으로 넘기는 최대 쪽 수. 그 뒤 쪽은 이전/다음으로 넘겨 본다 */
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
  font?: string; // 글자 폭을 잴 CSS 글꼴 이름(pdf.js fontFamily)
}
interface Page {
  file: number; // files 인덱스
  pageNo: number; // 1부터
  scan: boolean;
  /** docx·hwpx — 쪽 이미지 없이 글자만 보여 주는 '글자 문서' 한 쪽 */
  textDoc?: boolean;
  /** jpg·png 사진 한 쪽 — 쪽 이미지는 파일 그대로(object URL) */
  image?: string;
  aspect: number; // height / width
  text: string; // joinTextItems로 이어 붙인 페이지 텍스트
  items: ItemBox[];
}

/**
 * 끌어서 가리기 시범을 보여 줄 낱말 상자(쪽 크기 대비 %): 아직 안 가린 낱말 중 쪽 윗부분에 있고 너무 작거나 길지 않은 것.
 * 숫자가 든 낱말(번호·날짜처럼 가릴 만한 값)을 먼저 고른다. 마땅한 낱말이 없으면 null — 시범을 보여 주지 않는다.
 */
export function demoTarget(items: readonly ItemBox[], ranges: readonly (readonly unknown[])[]): { x: number; y: number; w: number; h: number } | null {
  const fits = items.filter((it, i) => !ranges[i]?.length && it.str.trim().length >= 2 && it.y < 60 && it.w >= 4 && it.w <= 45);
  const pick = fits.find((it) => /\d/.test(it.str)) ?? fits[0];
  if (!pick) return null;
  // 낱말보다 살짝 크게 — 실제로 끌 때처럼 여유를 둔다
  const padX = 0.8;
  const padY = pick.h * 0.2;
  return { x: Math.max(0, pick.x - padX), y: Math.max(0, pick.y - padY), w: pick.w + padX * 2, h: pick.h + padY * 2 };
}

/** 페이지 항목마다 가릴 첫 마스킹 id(없으면 null) — 빔 체크 타이밍·가린 개수에 쓴다 */
export function itemMaskIds(page: Pick<Page, "text" | "items">, masks: Mask[]): (string | null)[] {
  return itemMaskRanges(page.items, page.text, masks).map((r) => r[0]?.id ?? null);
}

/** 글자 문서 쪽에서 가린 마스킹 id — itemMaskIds와 같은 규칙(활성·2글자 이상·같은 패턴) */
export function textMaskIds(text: string, masks: Mask[]): string[] {
  return masks
    .filter((m) => m.enabled && m.original && m.original.trim().length >= 2 && maskSpans(text, m, "gi").length > 0)
    .map((m) => m.id);
}

const isPdfFile = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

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

const NO_FILES: File[] = [];
const NO_BOXES: ScanBoxes = new Map();
const NO_OCR = new Map<File, FileOcr>();
/** EXIF 회전을 적용한 사진 세로/가로 비율 — <img>에 보이는 방향과 같다 */
async function imageAspect(file: File): Promise<number> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const aspect = bmp.height / bmp.width;
  bmp.close();
  return aspect;
}
const clampPct = (v: number) => Math.min(100, Math.max(0, v));

type Draft = { sx: number; sy: number; x: number; y: number };
const pointPct = (e: PointerEvent<HTMLDivElement>) => {
  const r = e.currentTarget.getBoundingClientRect();
  return { x: clampPct(((e.clientX - r.left) / r.width) * 100), y: clampPct(((e.clientY - r.top) / r.height) * 100) };
};
const draftBox = (d: Draft): ScanBox => ({
  x: Math.min(d.sx, d.x),
  y: Math.min(d.sy, d.y),
  w: Math.abs(d.x - d.sx),
  h: Math.abs(d.y - d.sy),
});

/**
 * 쪽 위에서 끌어 상자를 그리는 층: 누른 곳 → 지금 위치, 쪽 크기 대비 %. 스캔 쪽(상자를 남김)과 글자 PDF 쪽(상자 속 글자를 고름)이 같이 쓴다.
 * children은 그리는 중인 상자(없으면 null)를 받아 보여 줄 것을 그린다.
 */
function DragLayer({ onBox, children }: { onBox: (b: ScanBox) => void; children: (draft: ScanBox | null) => ReactNode }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  return (
    <div
      // 손가락으로 쓰는 기기: 위아래로 미는 것은 화면 스크롤로 남겨 두고(미리보기에 갇히지 않게) 옆으로 끌 때만 상자를 그린다
      className="absolute inset-0 cursor-crosshair touch-none select-none pointer-coarse:touch-pan-y"
      // 브라우저 기본 끌기(선택 영역·이미지 끌어 옮기기)가 시작되면 pointercancel로 상자 그리기가 끊긴다
      onDragStart={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        window.getSelection()?.removeAllRanges();
        e.currentTarget.setPointerCapture(e.pointerId);
        const { x, y } = pointPct(e);
        setDraft({ sx: x, sy: y, x, y });
      }}
      onPointerMove={(e) => draft && setDraft({ ...draft, ...pointPct(e) })}
      onPointerUp={(e) => {
        if (!draft) return;
        // 마지막 pointermove가 아직 그려지지 않았을 수 있다 — 손 뗀 위치로 끝점을 잡는다
        const b = draftBox({ ...draft, ...pointPct(e) });
        setDraft(null);
        // 클릭만 한 것(아주 작은 상자)은 무시
        if (b.w > 0.5 && b.h > 0.5) onBox(b);
      }}
      onPointerCancel={() => setDraft(null)}
    >
      {children(draft ? draftBox(draft) : null)}
    </div>
  );
}

/**
 * 실제 PDF 페이지를 그대로 렌더하고, 개인정보 위치에 검은 박스를 얹는다. 스캔 빔이 지나가며 드러난다.
 * 쪽 이미지는 지금 보는 쪽 하나만 그린다(메모리) — 글자 좌표만 미리 모든 쪽에서 읽는다.
 * 스캔본 쪽에서는 사용자가 끌어서 가림 상자를 그린다.
 */
export default function PdfMaskPreview({
  files,
  scanFiles = NO_FILES,
  ocrPages = NO_OCR,
  boxes = NO_BOXES,
  masks,
  onRunStart,
  onReveal,
  onDone,
  onPickSpots,
  onBoxAdd,
  onBoxRemove,
  onMaskRemove,
}: PdfMaskPreviewProps) {
  const [pages, setPages] = useState<Page[]>([]);
  const docsRef = useRef<PDFDocumentProxy[]>([]);
  /** 지금 보는 쪽 이미지 하나만 (dataURL) */
  const [img, setImg] = useState<{ idx: number; src: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const masksRef = useRef(masks);
  masksRef.current = masks;
  const cbRef = useRef({ onRunStart, onReveal, onDone });
  cbRef.current = { onRunStart, onReveal, onDone };

  // 파일 → 쪽 목록 + 텍스트 좌표 (파일이 바뀔 때만). 문서는 열어 두고 보는 쪽만 그때 그린다
  useEffect(() => {
    let cancelled = false;
    const docs: PDFDocumentProxy[] = [];
    docsRef.current = docs;
    const urls: string[] = [];
    setLoading(true);
    setFailed(false);
    setPages([]);
    setImg(null);

    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();

        const out: Page[] = [];
        for (const [fi, file] of files.entries()) {
          const ocr = ocrPages.get(file);
          if (isOcrImage(file)) {
            // 사진: 1쪽짜리 스캔. 글자·상자는 업로드 때 읽은 OCR 그대로
            const aspect = ocr?.[0]?.aspect ?? (await imageAspect(file));
            if (cancelled) return;
            const url = URL.createObjectURL(file);
            urls.push(url);
            out.push({ file: fi, pageNo: 1, scan: true, image: url, aspect, text: ocr?.[0]?.text ?? "", items: ocr?.[0]?.items ?? [] });
            continue;
          }
          if (!isPdfFile(file)) {
            // docx·hwpx: 브라우저에서 글자만 다시 읽는다(서버로 보내지 않음)
            const res = await readFileText(file);
            if (cancelled) return;
            if (res.supported) out.push({ file: fi, pageNo: 1, scan: false, textDoc: true, aspect: 1, text: res.text.replace(/\r/g, ""), items: [] });
            continue;
          }
          const data = await file.arrayBuffer();
          const doc = await pdfjs.getDocument({ data }).promise;
          if (cancelled) {
            void doc.destroy();
            return;
          }
          // files 인덱스에 맞춰 둔다 — 글자 문서 자리는 비어 있다
          docs[fi] = doc;
          const scanFile = scanFiles.includes(file);
          for (let p = 1; p <= doc.numPages; p++) {
            const page = await doc.getPage(p);
            const viewport = page.getViewport({ scale: RENDER_SCALE });
            // 스캔본은 모든 쪽, 글자 PDF는 OCR로 읽은 이미지 쪽만 스캔 쪽 — rawText의 쪽 글자와 같은 쪽 글자를 쓴다
            const op = ocr?.[p - 1];
            const scan = scanFile || !!op;
            const base = { file: fi, pageNo: p, scan, aspect: viewport.height / viewport.width };
            if (scan) {
              out.push({ ...base, text: op?.text ?? "", items: op?.items ?? [] });
              continue;
            }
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
                font: tc.styles[it.fontName]?.fontFamily,
              });
            }
            out.push({ ...base, text, items });
          }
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
      docs.forEach((d) => void d.destroy());
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [files, scanFiles, ocrPages]);

  // 스캔 재생 상태
  const [done, setDone] = useState(false);
  const [pageIdx, setPageIdx] = useState(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  // 지금 보는 쪽만 이미지로 그린다 — 다른 쪽으로 넘기면 그 쪽을 새로 그린다
  useEffect(() => {
    const pg = pages[pageIdx];
    if (pg?.image) {
      setImg({ idx: pageIdx, src: pg.image });
      return;
    }
    const doc = pg && docsRef.current[pg.file];
    if (!doc) return;
    // 이전 쪽 이미지는 바로 버린다 — 새 쪽이 그려질 때까지 빈 쪽 + 로딩 표시
    setImg(null);
    let cancelled = false;
    let task: { cancel: () => void } | null = null;
    (async () => {
      try {
        const page = await doc.getPage(pg.pageNo);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: RENDER_SCALE });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const t = page.render({ canvasContext: ctx, viewport });
        task = t;
        await t.promise;
        if (!cancelled) setImg({ idx: pageIdx, src: canvas.toDataURL("image/png") });
      } catch {
        // 쪽을 넘겨 그리기를 취소했거나, 파일이 바뀌어 문서가 닫힌 경우
      }
    })();
    return () => {
      cancelled = true;
      // 넘긴 쪽의 그리기가 뒤늦게 끝나 새 쪽 위에 올라오지 않게 멈춘다
      task?.cancel();
    };
  }, [pages, pageIdx]);

  // 빔이 각 마스킹을 '지나는 순간'을 계산해, 그 타이밍에 맞춰 목록 체크를 켠다.
  useEffect(() => {
    if (loading || !pages.length) return;
    cbRef.current.onRunStart?.();
    setPageIdx(0);
    timers.current.forEach(clearTimeout);
    timers.current = [];
    // 글자 없는 스캔본만 → 자동으로 찾을 것이 없으니 애니메이션 없이 바로 끌어서 가리기
    if (pages.every((pg) => pg.scan && !pg.text)) {
      setDone(true);
      cbRef.current.onDone?.();
      return;
    }
    setDone(false);
    const run = pages.slice(0, MAX_PAGES);

    // 스캔이 진행되며 페이지를 자동으로 넘긴다.
    run.forEach((_, pi) => {
      if (pi > 0) timers.current.push(setTimeout(() => setPageIdx(pi), pi * PAGE_MS));
    });
    // 끝나면 첫 장으로 돌아와 검토 시작
    if (run.length > 1) {
      timers.current.push(setTimeout(() => setPageIdx(0), run.length * PAGE_MS + 300));
    }

    // 애니메이션 밖 쪽의 항목은 onDone에서 한꺼번에 체크된다
    const earliest = new Map<string, number>();
    const local = pageMasks(masksRef.current, pages.map((pg) => pg.text));
    run.forEach((pg, pi) => {
      if (pg.textDoc) {
        // 글자 문서는 좌표가 없으니 쪽 가운데쯤에서 체크한다
        const t = pi * PAGE_MS + PAGE_MS / 2;
        for (const id of textMaskIds(pg.text, local[pi])) {
          if (!earliest.has(id) || t < earliest.get(id)!) earliest.set(id, t);
        }
        return;
      }
      const ids = itemMaskIds(pg, local[pi]);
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
      }, run.length * PAGE_MS + 200),
    );

    return () => {
      timers.current.forEach(clearTimeout);
      timers.current = [];
    };
  }, [pages, loading]);

  const pageTexts = useMemo(() => pages.map((pg) => pg.text), [pages]);
  // 쪽마다 쓸 마스킹 — 그 자리만 가린 것(nth)은 그 쪽에 있을 때만
  const localMasks = useMemo(() => pageMasks(masks, pageTexts), [masks, pageTexts]);
  // 항목마다 마스킹이 걸린 글자 범위 → 검은 칸(그 글자만, 한 항목에 여럿이면 여러 칸)
  // 스캔 쪽에는 상자로 만든 직접 마스킹을 칠하지 않는다 — 사용자가 그린 상자가 그 자리를 이미 덮고, 넘기는 글에서만 가리면 된다
  const pageRanges = useMemo(
    () => pages.map((pg, pi) => itemMaskRanges(pg.items, pg.text, pg.scan ? localMasks[pi].filter((m) => m.type !== "직접") : localMasks[pi])),
    [pages, localMasks],
  );
  const pageMaskIds = useMemo(() => pageRanges.map((p) => p.map((r) => r[0]?.id ?? null)), [pageRanges]);
  // 끌어서 가리기 시범은 화면에 들어와 한 번만 — 쪽을 넘겨도 다시 나오지 않는다
  const [demoShown, setDemoShown] = useState(false);
  const demoBox = useMemo(
    () => demoTarget(pages[pageIdx]?.items ?? [], pageRanges[pageIdx] ?? []),
    [pages, pageIdx, pageRanges],
  );
  // "N곳" = 미리보기에서 가린 활성 마스킹 수(박스 조각 수가 아님) — 목록의 활성 항목 수와 맞춘다
  // 글자 문서 쪽까지 합쳐 전체 문서 기준으로 센다
  const maskCount = useMemo(() => {
    const ids = new Set(pages.flatMap((pg, pi) => (pg.textDoc ? textMaskIds(pg.text, localMasks[pi]) : pageMaskIds[pi]).filter(Boolean)));
    // 스캔 쪽의 직접 마스킹은 검은 칸 대신 사용자가 그린 상자로 덮여 위에서 빠진다 — 따로 센다
    pages.forEach((pg, pi) => {
      if (pg.scan) for (const m of localMasks[pi]) if (m.type === "직접" && m.enabled) ids.add(m.id);
    });
    // OCR 글자가 없어 마스킹 없이 그린 상자(도장·손글씨 등)도 가린 곳이다
    let bare = 0;
    for (const byPage of boxes.values()) for (const list of Object.values(byPage)) bare += list.filter((b) => !b.maskIds?.length).length;
    return ids.size + bare;
  }, [pages, pageMaskIds, localMasks, boxes]);
  // 지금 보는 글자 문서 쪽의 줄 조각 — applyMasks와 같은 범위, 글자 조각은 쪽 텍스트 위치(at)를 단다
  const textLines = useMemo(() => {
    const pg = pages[pageIdx];
    if (!pg?.textDoc) return [];
    const local = localMasks[pageIdx] ?? [];
    // 그 자리만 가린 마스킹(직접 고른 것)이 덮은 범위에는 그 마스킹 id를 달아 ×를 붙인다
    const spots = local.filter((m) => m.enabled && isSpotMask(m.id)).map((m) => ({ id: m.id, spans: maskSpans(pg.text, m) }));
    const ranges = maskRanges(pg.text, local).map(([s, e, ph]) => {
      const hit = spots.find((sp) => sp.spans.some(([a, b]) => a < e && b > s));
      return [s, e, ph, hit?.id] as const;
    });
    return lineSegments(pg.text, ranges);
  }, [pages, pageIdx, localMasks]);
  /** 쪽 pi의 글자 범위들 → 그 자리 낱말 (문서 전체에서 몇 번째 등장인지 붙여서) */
  const spotsOf = (pi: number, runs: [number, number][]) =>
    spotTerms(pageTexts[pi], runs).flatMap(({ term, at }) => {
      const nth = spotNth(term, pageTexts, pi, at);
      return nth === null ? [] : [{ term, nth }];
    });
  /** 쪽 pi의 글자 범위들 → 그 자리 가리기. 고른 글자가 없어도 알린다(빈 배열) — 화면이 "못 찾았어요"를 보여 준다 */
  const pickSpots = (pi: number, runs: [number, number][]) => onPickSpots?.(spotsOf(pi, runs));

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
        문서를 이미지로 표시할 수 없어요. 그래도 자동으로 가린 항목은 비식별되어 전송돼요. 놓친 곳이 있을 수 있으니 ‘더 가릴 항목 입력’에서 확인해 주세요.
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
            {pages.some((pg) => !pg.scan || pg.text) || maskCount > 0 ? maskDoneText(maskCount) : "쪽 이미지에서 개인정보를 끌어서 가려 주세요."}
          </p>
        ) : (
          <p className="inline-flex items-center gap-2 text-[1.1rem] font-extrabold tracking-[-0.02em] text-[#415178]">
            <span className="size-2.5 animate-pulse rounded-full bg-brand-blue" />
            개인정보를 가리는 중…
          </p>
        )}
        {/* 처음 쓰는 사람도 알 수 있게: 놓친 곳은 미리보기에서 직접 끌어 가린다 (스캔 쪽만 있으면 위 제목이 이미 그렇게 안내한다) */}
        {done && (pages.some((pg) => !pg.scan || pg.text) || maskCount > 0) && (
          <p className="mt-1 pl-8 text-[0.8rem] text-gray-500 [word-break:keep-all]">
            빠진 곳이 있으면 아래 문서에서 <span className="pointer-coarse:hidden">마우스로</span>
            <span className="hidden pointer-coarse:inline">손가락으로 옆으로</span> 끌어 바로 가릴 수 있어요.
          </p>
        )}
      </div>
      <style jsx>{`
        .mask-pop {
          animation: maskPop 0.42s cubic-bezier(0.34, 1.56, 0.64, 1) both;
        }
        /* 끌어서 가리기 시범: 문서의 실제 낱말 하나 위에 점선 상자가 한 번 그려지고 → 검게 채워졌다가 사라진다.
           위치·크기는 그 낱말 상자에서 온다(left·top·--demo-w·--demo-h) */
        .drag-demo {
          width: 0;
          height: 0;
          opacity: 0;
          border: 2px dashed rgb(37 99 235);
          background: rgb(37 99 235 / 0.12);
          border-radius: 3px;
          animation: dragDemo 2.2s cubic-bezier(0.3, 0.7, 0.2, 1) 0.7s both;
        }
        @keyframes dragDemo {
          0% {
            width: 0;
            height: 0;
            opacity: 0;
          }
          10% {
            opacity: 1;
          }
          55% {
            width: var(--demo-w);
            height: var(--demo-h);
            opacity: 1;
            border-color: rgb(37 99 235);
            background: rgb(37 99 235 / 0.12);
          }
          70%,
          85% {
            width: var(--demo-w);
            height: var(--demo-h);
            opacity: 1;
            border-color: transparent;
            background: #0f172a;
          }
          100% {
            width: var(--demo-w);
            height: var(--demo-h);
            opacity: 0;
            border-color: transparent;
            background: #0f172a;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .drag-demo {
            display: none;
          }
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
      {/* 넘길 쪽이 없으면(1쪽뿐) 큰 화살표를 숨긴다 — 위 툴바의 작은 화살표는 그대로 */}
      {pages.length > 1 && (
        <>
          <SideArrow side="left" disabled={pageIdx === 0} onClick={() => setPageIdx((i) => Math.max(0, i - 1))} />
          <SideArrow
            side="right"
            disabled={pageIdx >= pages.length - 1}
            onClick={() => setPageIdx((i) => Math.min(pages.length - 1, i + 1))}
          />
        </>
      )}
      <div className="relative flex h-[calc(100dvh-320px)] min-h-[360px] w-full flex-col overflow-hidden rounded-xl bg-[#3b4048] ring-1 ring-black/10">
        {/* 뷰어 툴바 */}
        <div className="relative flex items-center justify-center gap-4 border-b border-black/25 bg-[#2c3036] px-4 py-2 text-[0.82rem] font-medium text-gray-300">
          {/* 이 영역이 보기만 하는 곳이 아니라 끌어서 가릴 수 있는 곳임을 도구처럼 표시한다 */}
          {done && (
            <span className="absolute right-4 hidden items-center gap-1.5 text-[0.78rem] font-semibold text-white sm:inline-flex">
              <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="13" height="10" rx="1.5" strokeDasharray="3 2.5" />
                <path d="m13 12 7.5 3-3.2 1.3L16 19.5z" fill="currentColor" stroke="none" />
              </svg>
              끌어서 가리기
            </span>
          )}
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
            {pages[pageIdx]?.scan && <span className="text-gray-400"> · 스캔 문서</span>}
            {pages[pageIdx]?.textDoc && <span className="text-gray-400"> · 글자 문서</span>}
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
            // 글자 문서: 쪽 이미지·끌어서 가리기 없이 글자 위에 가림을 얹는다.
            // 가리기가 끝나면 마우스로 고른 글자를 바로 가린다 — 가린 조각은 글자 없는 빈 상자라 골라도 원문이 나오지 않고, 그 앞뒤 조각을 따로 가린다
            if (pg.textDoc) {
              return (
                <div
                  key={pageIdx}
                  className={[
                    "scan-page relative w-full overflow-hidden bg-white px-5 py-4 text-[0.8rem] text-gray-700",
                    // 가리기가 끝나면 마우스로 고를 수 있다 — PDF·스캔 쪽처럼 십자 커서
                    done ? "cursor-crosshair" : "select-none",
                  ].join(" ")}
                  onPointerUp={(e) => {
                    const sel = window.getSelection();
                    if (!done || !sel?.rangeCount || sel.isCollapsed || !e.currentTarget.contains(sel.anchorNode)) return;
                    // 고른 글자 조각(data-at = 쪽 텍스트 위치)마다 쪽 텍스트 범위로 바꾼다
                    const runs: [number, number][] = [];
                    e.currentTarget.querySelectorAll<HTMLElement>("[data-at]").forEach((el) => {
                      const node = el.firstChild;
                      if (!node) return;
                      for (let r = 0; r < sel.rangeCount; r++) {
                        const rg = sel.getRangeAt(r);
                        if (!rg.intersectsNode(node)) continue;
                        const a = node === rg.startContainer ? rg.startOffset : 0;
                        const b = node === rg.endContainer ? rg.endOffset : (node.textContent ?? "").length;
                        if (b > a) runs.push([Number(el.dataset.at) + a, Number(el.dataset.at) + b]);
                      }
                    });
                    // 가린 조각을 사이에 둔 선택은 앞뒤를 따로
                    pickSpots(pageIdx, joinRuns(pg.text, runs));
                    sel.removeAllRanges();
                  }}
                >
                  <div aria-hidden>
                    {textLines.map((segs, li) => (
                      <Line key={li} segs={segs} redacted={false} />
                    ))}
                  </div>
                  <div className={done ? "pointer-events-none absolute inset-0 select-none px-5 py-4" : "scan-redact pointer-events-none absolute inset-0 px-5 py-4"}>
                    {textLines.map((segs, li) => (
                      <Line key={li} segs={segs} redacted removeX={done && onMaskRemove ? (id) => <RemoveX onClick={() => onMaskRemove(id)} /> : undefined} />
                    ))}
                  </div>
                  {!done && <span aria-hidden className="scan-beam pointer-events-none absolute inset-x-0" />}
                </div>
              );
            }
            return (
              <div
                key={pageIdx}
                className="scan-page relative w-full select-none overflow-hidden bg-white"
                style={{ aspectRatio: `1 / ${pg.aspect}` }}
              >
                {img?.idx === pageIdx ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={img.src} alt={`문서 ${pageIdx + 1}페이지`} className="absolute inset-0 size-full select-none object-contain" draggable={false} />
                ) : (
                  <span role="status" aria-label="쪽을 그리는 중" className="absolute inset-0 flex items-center justify-center">
                    <svg className="size-7 animate-spin text-brand-blue" viewBox="0 0 24 24" fill="none" aria-hidden>
                      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" />
                      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                    </svg>
                  </span>
                )}

                {/* 가리기가 끝난 직후 한 번: 이 쪽의 아직 안 가린 낱말 하나를 끌어 가리는 모습을 보여 준다 (누를 수 없고, 끝나면 없어진다) */}
                {done && !demoShown && demoBox && (
                  <span
                    aria-hidden
                    className="drag-demo pointer-events-none absolute z-10"
                    style={{ left: `${demoBox.x}%`, top: `${demoBox.y}%`, "--demo-w": `${demoBox.w}%`, "--demo-h": `${demoBox.h}%` } as CSSProperties}
                    onAnimationEnd={() => setDemoShown(true)}
                  />
                )}

                {/* 검은 마스킹 오버레이 */}
                <div className={done ? "pointer-events-none absolute inset-0" : "scan-redact pointer-events-none absolute inset-0"}>
                  {pg.items.flatMap((it, ii) =>
                    (pageRanges[pageIdx]?.[ii] ?? []).map((r, ri) => {
                      const cx = charRangeX(it, pg.text, r.s, r.e);
                      return cx ? (
                        <span
                          key={`${ii}-${ri}`}
                          aria-label="가림"
                          className="absolute rounded-[2px] bg-[#0b1220]"
                          style={{ left: `${cx.x}%`, top: `${it.y}%`, width: `${cx.w}%`, height: `${it.h}%` }}
                        />
                      ) : null;
                    }),
                  )}
                </div>

                {/* 스캔 빔 (스캔 중에만) */}
                {!done && <span aria-hidden className="scan-beam pointer-events-none absolute inset-x-0" />}

                {/* 스캔 쪽: 끌어서 가림 상자를 그린다(상자 아래 OCR 낱말은 넘기는 글에서도 그 자리만 가린다). 상자의 ×로 지운다 */}
                {pg.scan && done && (() => {
                  // 연결된 마스킹을 목록에서 해제한 상자는 숨긴다
                  const own = (boxes.get(files[pg.file])?.[pg.pageNo] ?? []).filter((b) => boxShown(b, masks));
                  return (
                    <DragLayer
                      onBox={(b) => onBoxAdd?.(files[pg.file], pg.pageNo, b, pg.items.length ? spotsOf(pageIdx, boxedRuns(pg.items, pg.text, b, true)) : [])}
                    >
                      {(draft) => [...own, ...(draft ? [draft] : [])].map((b, bi) => (
                        <span
                          key={bi}
                          aria-label="가림"
                          className="group absolute rounded-[2px] bg-[#0b1220]"
                          style={{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.h}%` }}
                        >
                          {/* ×: 그린 상자를 지운다 — 상자 아래 OCR 글자로 생긴 목록 항목도 같이 지워진다 */}
                          {bi < own.length && <RemoveX onClick={() => onBoxRemove?.(files[pg.file], pg.pageNo, b)} />}
                        </span>
                      ))}
                    </DragLayer>
                  );
                })()}

                {/* 글자 PDF 쪽: 끌어 그린 상자 속 글자를 그 자리만 가린다. 상자는 남기지 않고, 추가된 마스킹이 위 오버레이로 검게 보인다 */}
                {!pg.scan && done && onPickSpots && (
                  <DragLayer onBox={(b) => pickSpots(pageIdx, boxedRuns(pg.items, pg.text, b, "x"))}>
                    {(draft) => (
                      <>
                        {/* 끌어 가린 자리마다 첫 칸 오른쪽 위에 × — 실수로 그린 것을 바로 지운다 (자동으로 찾은 항목은 왼쪽 목록에서 푼다) */}
                        {onMaskRemove &&
                          (() => {
                            const seen = new Set<string>();
                            return pg.items.flatMap((it, ii) =>
                              (pageRanges[pageIdx]?.[ii] ?? []).flatMap((r) => {
                                if (!isSpotMask(r.id) || seen.has(r.id)) return [];
                                const cx = charRangeX(it, pg.text, r.s, r.e);
                                if (!cx) return [];
                                seen.add(r.id);
                                return [
                                  <span
                                    key={r.id}
                                    className="pointer-events-none absolute"
                                    style={{ left: `${cx.x}%`, top: `${it.y}%`, width: `${cx.w}%`, height: `${it.h}%` }}
                                  >
                                    <RemoveX onClick={() => onMaskRemove(r.id)} />
                                  </span>,
                                ];
                              }),
                            );
                          })()}
                        {draft && (
                          <span
                            aria-hidden
                            className="absolute rounded-[2px] border-2 border-brand-blue bg-brand-blue/10"
                            style={{ left: `${draft.x}%`, top: `${draft.y}%`, width: `${draft.w}%`, height: `${draft.h}%` }}
                          />
                        )}
                      </>
                    )}
                  </DragLayer>
                )}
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
