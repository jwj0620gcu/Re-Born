/**
 * ⑦ 문단 추출 (2.I3 문서 추출 품질). 같은 바이트면 항상 같은 문단을 낸다 — 게이트가 재추출로 대조한다.
 *
 * HTML: 블록 태그 경계로 나눈다(coi.py v2 _BlockText와 같은 방식). 내비·머리·꼬리·스크립트는 버린다.
 * PDF : pdf.js 글자 조각을 줄 → 문단으로 묶는다.
 *   - 쪽 위·아래 7% 여백의 짧은 줄(머리말·꼬리말·쪽 번호)은 버린다 (coi.py와 같은 기준)
 *   - 큰 줄 간격으로 문단을 나누고, 문장 경계에서는 좁은 문단 여백도 인식한다
 *   - 본문보다 작은 글자 블록은 각주로 표시한다
 *   - 문장이 끝나지 않은 채 쪽이 넘어가고 다음 쪽 첫 문단이 소문자로 시작하면 한 문단으로 잇는다(쪽 걸침)
 *   - 줄 끝 하이픈 분철(exam-\nple)은 붙인다
 */
import { Parser } from "htmlparser2";
import { repositoryPage } from "./repositoryPage";
import type { Paragraph } from "./types";

const BLOCK_TAGS = new Set([
  "p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "td", "th", "blockquote", "dd", "dt", "pre", "br", "tr",
  "div", "section", "article", "main", "figcaption", "caption",
]);
// form은 건너뛰지 않는다: ASP.NET·SharePoint 사이트(예: 캐나다 IRB)는 페이지 전체를 <form> 하나로 감싼다
const SKIP_TAGS = new Set([
  "script", "style", "noscript", "nav", "header", "footer", "aside", "svg", "button", "select", "textarea", "template",
  "iframe", "head", "title", "menu", "dialog", "option", "label",
]);
/** 내비·쿠키 배너 등으로 쓰이는 role — 본문이 아니다 */
const SKIP_ROLE = /^(navigation|banner|contentinfo|search|menu|menubar|dialog|alertdialog)$/i;
/**
 * 내비·배너로 쓰이는 class 토큰. 부분 문자열이 아니라 토큰 단위로 본다
 * (예: Divi 테마의 <body class="et-tb-has-header">가 걸려 본문 전체가 사라진 일이 있었다).
 * header·footer·sidebar는 토큰이 정확히 같을 때만, nav·menu 등은 접미사(-nav, __menu)까지 본다.
 */
const SKIP_CLASS_EXACT = /^(nav|navbar|navigation|menu|breadcrumbs?|cookie-?(banner|notice|consent|bar)?|consent|site-header|site-footer|header|footer|sidebar|share|sharing|social|social-share|skip-link|skiplink|visually-hidden|sr-only|screen-reader-text|newsletter|subscribe)$/i;
const SKIP_CLASS_SUFFIX = /[-_](nav|navbar|menu|breadcrumbs?|cookies?|share|social)$/i;
/** class로 건너뛰지 않는 구조 태그 */
const NEVER_SKIP_BY_CLASS = new Set(["html", "body", "main", "article"]);

function skipByClass(tag: string, cls: string | undefined): boolean {
  if (!cls || NEVER_SKIP_BY_CLASS.has(tag)) return false;
  return cls.split(/\s+/).some((t) => SKIP_CLASS_EXACT.test(t) || SKIP_CLASS_SUFFIX.test(t));
}

const SENTENCE_END = /[.!?:;)\]"”’»]$/;
const FULL_SENTENCE_END = /[.!?](?:["”’»)]|\s*\[\d{1,4}\])*$/;
const SENTENCE_START = /^["“‘«(]*\p{Lu}/u;
// 소프트 하이픈·폭 없는 공백(U+200B~U+200D, BOM)은 지운다 — 보이지 않는 문자라 인용·검색을 방해한다
const norm = (s: string) => s.replace(/[\u00ad\u200b-\u200d\ufeff]/g, "").replace(/\s+/g, " ").trim();

function finalize(items: { page: number | null; pageEnd: number | null; text: string; heading?: boolean; footnote?: boolean }[]): Paragraph[] {
  return items
    .filter((it) => it.text.length > 0)
    .map((it, i) => ({
      paraId: i + 1,
      page: it.page,
      pageEnd: it.pageEnd,
      text: it.text,
      fragment: it.text.length >= 40 && !SENTENCE_END.test(it.text),
      // 표시가 없으면: 짧고(90자 미만·12단어 미만) 문장부호로 끝나지 않는 블록을 소제목으로 본다
      heading: it.heading ?? (it.text.length < 90 && !SENTENCE_END.test(it.text) && it.text.split(" ").length < 12),
      footnote: it.footnote ?? false,
    }));
}

/**
 * HTML → 문단. 블록 경계에서 끊고, 건너뛸 영역 안의 글은 버린다.
 * 남은 본문이 너무 적으면(테마가 본문을 내비처럼 꾸민 경우) class·role 판별 없이 태그 기준으로만 다시 뽑는다.
 */
export function htmlParagraphs(html: string): Paragraph[] {
  const strict = htmlBlocks(html, true);
  const chars = strict.reduce((n, b) => n + b.text.length, 0);
  const blocks = strict.length >= 3 && chars >= 400 ? strict : htmlBlocks(html, false);
  return finalize(blocks.map((b) => ({ page: null, pageEnd: null, text: b.text, heading: b.heading ? true : undefined })));
}

function htmlBlocks(html: string, useAttrs: boolean): { text: string; heading: boolean }[] {
  const blocks: { text: string; heading: boolean }[] = [];
  let buf: string[] = [];
  let skipDepth = 0;
  let headingDepth = 0;
  const stack: { tag: string; skip: boolean }[] = [];

  const flush = () => {
    const text = norm(buf.join(""));
    if (text) blocks.push({ text, heading: headingDepth > 0 });
    buf = [];
  };

  const parser = new Parser(
    {
      onopentag(name, attrs) {
        const tag = name.toLowerCase();
        const voidTag = tag === "br" || tag === "hr" || tag === "img" || tag === "meta" || tag === "link" || tag === "input";
        const skip =
          SKIP_TAGS.has(tag) ||
          (useAttrs &&
            ((attrs.role !== undefined && SKIP_ROLE.test(attrs.role)) ||
              skipByClass(tag, attrs.class) ||
              attrs.hidden !== undefined ||
              attrs["aria-hidden"] === "true"));
        if (BLOCK_TAGS.has(tag) || tag === "hr") flush();
        if (voidTag) return;
        stack.push({ tag, skip });
        if (skip) skipDepth += 1;
        if (/^h[1-6]$/.test(tag)) headingDepth += 1;
      },
      ontext(data) {
        if (skipDepth === 0) buf.push(data);
      },
      onclosetag(name) {
        const tag = name.toLowerCase();
        if (tag === "br" || tag === "hr" || tag === "img" || tag === "meta" || tag === "link" || tag === "input") return;
        // 짝이 안 맞는 HTML: 스택에서 가장 가까운 같은 태그까지 닫는다
        let idx = -1;
        for (let i = stack.length - 1; i >= 0; i--) {
          if (stack[i].tag === tag) {
            idx = i;
            break;
          }
        }
        if (idx === -1) return;
        if (BLOCK_TAGS.has(tag)) flush();
        while (stack.length > idx) {
          const top = stack.pop()!;
          if (top.skip) skipDepth -= 1;
          if (/^h[1-6]$/.test(top.tag)) headingDepth = Math.max(0, headingDepth - 1);
        }
      },
    },
    { decodeEntities: true, lowerCaseTags: true, recognizeSelfClosing: true },
  );
  parser.write(html);
  parser.end();
  flush();

  // 같은 짧은 블록이 여러 번 반복되면(메뉴·꼬리말 잔여) 버린다
  const counts = new Map<string, number>();
  for (const b of blocks) counts.set(b.text, (counts.get(b.text) ?? 0) + 1);
  return blocks.filter((b) => !(b.text.length < 80 && (counts.get(b.text) ?? 0) >= 3));
}

/** pdf.js TextItem 중 필요한 값 */
export interface PdfItem {
  str: string;
  /** [a, b, c, d, e, f] — e=x, f=y(아래가 0) */
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
}

export interface PdfPage {
  number: number;
  width: number;
  height: number;
  items: PdfItem[];
}

interface Line {
  y: number;
  x: number;
  size: number;
  text: string;
  flow: number;
}

type LinePart = { x: number; y: number; w: number; s: string; size: number };

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** 한 쪽의 글자 조각을 줄로 묶는다 (y가 거의 같으면 같은 줄, x 순서로 잇는다) */
function linesOf(page: PdfPage): Line[] {
  const items = page.items
    .filter((it) => it.str.trim().length > 0)
    .map((it) => ({
      x: it.transform[4],
      y: it.transform[5],
      size: Math.abs(it.transform[3]) || it.height || 0,
      width: it.width,
      str: it.str,
    }));
  // 위에서 아래(y 큰 것부터), 같은 줄은 왼쪽부터
  items.sort((a, b) => (Math.abs(b.y - a.y) > 2 ? b.y - a.y : a.x - b.x));
  const lines: { y: number; parts: LinePart[] }[] = [];
  for (const it of items) {
    const tol = Math.max(2, it.size * 0.4);
    const line = lines.find((l) => Math.abs(l.y - it.y) <= tol);
    const part = { x: it.x, y: it.y, w: it.width, s: it.str, size: it.size };
    if (line) {
      line.parts.push(part);
    } else {
      lines.push({ y: it.y, parts: [part] });
    }
  }
  const rows = lines.sort((a, b) => b.y - a.y).map(l => l.parts.sort((a, b) => a.x - b.x));
  return columnRows(rows, page.width).map(({ parts, flow }) => {
    // 줄의 본문 글자 크기: 가장 긴 조각들의 크기 (위첨자 숫자에 끌려가지 않게 글자 수로 가중)
    const bodySize = median(parts.flatMap((p) => Array(Math.min(50, p.s.length)).fill(p.size)));
    // 먼저 들어온 조각이 위첨자일 수 있으므로 문단 간격도 본문 글자의 기준선으로 잰다.
    const baseline = median(parts.filter(p => p.size >= bodySize * 0.8)
      .flatMap(p => Array(Math.min(50, p.s.length)).fill(p.y)));
    let text = "";
    let prevEnd: number | null = null;
    for (const p of parts) {
      // 본문보다 작은 숫자 조각 = 각주 번호(위첨자). 앞 단어에 붙어 "Iran830"이 되지 않게 [830]으로 적는다
      const superscript = parts.length > 1 && p.size < bodySize * 0.8 && /^\s*\d{1,4}\s*$/.test(p.s);
      const piece = superscript ? `[${p.s.trim()}]` : p.s;
      const gap = prevEnd === null ? 0 : p.x - prevEnd;
      const needsSpace = prevEnd !== null && !superscript && gap > 1 && !text.endsWith(" ") && !piece.startsWith(" ");
      text += (needsSpace ? " " : "") + piece;
      prevEnd = p.x + p.w;
    }
    return { y: baseline, x: parts[0].x, size: bodySize, text: norm(text), flow };
  });
}

/** 여러 줄에 걸쳐 중앙 여백 양옆에 본문이 있을 때만 두 단으로 읽는다. */
function columnRows(rows: LinePart[][], width: number): { parts: LinePart[]; flow: number }[] {
  const center = width / 2;
  const gap = width * 0.015;
  const candidates = rows.flatMap(parts => {
    const right = parts.findIndex(part => part.x >= center);
    if (right <= 0) return [];
    const leftEdge = Math.max(...parts.slice(0, right).map(part => part.x + part.w));
    const rightEdge = parts[right].x;
    if (leftEdge > center || rightEdge - leftEdge < gap || rightEdge > width * 0.62) return [];
    const long = (items: LinePart[]) => items.reduce((length, item) => length + item.s.length, 0) >= 25;
    return long(parts.slice(0, right)) && long(parts.slice(right)) ? [(leftEdge + rightEdge) / 2] : [];
  });
  if (candidates.length < 8) return rows.map(parts => ({ parts, flow: 0 }));
  const gutter = median(candidates);
  const result: { parts: LinePart[]; flow: number }[] = [];
  let flow = 0;
  let left: LinePart[][] = [];
  let right: LinePart[][] = [];
  const flush = () => {
    if (left.length) {
      const section = ++flow;
      result.push(...left.map(parts => ({ parts, flow: section })));
    }
    if (right.length) {
      const section = ++flow;
      result.push(...right.map(parts => ({ parts, flow: section })));
    }
    left = [];
    right = [];
  };
  for (const parts of rows) {
    if (parts.some(part => part.x < gutter && part.x + part.w > gutter)) {
      flush();
      result.push({ parts, flow: ++flow });
      continue;
    }
    const leftParts = parts.filter(part => part.x < gutter);
    const rightParts = parts.filter(part => part.x >= gutter);
    if (leftParts.length) left.push(leftParts);
    if (rightParts.length) right.push(rightParts);
  }
  flush();
  return result;
}

/** 줄을 문단으로 이을 때: 하이픈 분철은 붙이고, 아니면 띄어 쓴다 */
function joinLine(acc: string, next: string): string {
  if (/[a-z]-$/.test(acc) && /^[a-z]/.test(next)) return acc.slice(0, -1) + next;
  return acc + " " + next;
}

export function pdfParagraphs(pages: PdfPage[]): Paragraph[] {
  // 문서 전체 본문 글자 크기(중앙값) — 각주·제목 판별 기준
  const allLines = pages.map((p) => ({ page: p, lines: linesOf(p) }));
  const bodySize = median(allLines.flatMap(({ lines }) => lines.filter((l) => l.text.length > 40).map((l) => l.size)));

  // 반복되는 머리말·꼬리말: 위·아래 12% 띠에서 숫자를 지운 모양이 여러 쪽(3쪽 이상·30% 이상)에 반복되는 줄은 버린다
  // (예: "52 | ANNUAL HUMAN RIGHTS REPORT 2014"가 7% 띠보다 아래에 있어 본문 첫머리에 붙은 일이 있었다)
  const bandKey = (t: string) => t.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
  const inBand = (l: Line, h: number) => h - l.y < h * 0.12 || l.y < h * 0.12;
  const bandCount = new Map<string, number>();
  for (const { page, lines } of allLines) {
    const seen = new Set(lines.filter((l) => inBand(l, page.height) && l.text.length < 160).map((l) => bandKey(l.text)));
    for (const k of seen) bandCount.set(k, (bandCount.get(k) ?? 0) + 1);
  }
  const repeated = (l: Line, h: number) =>
    pages.length >= 3 && inBand(l, h) && l.text.length < 160 && (bandCount.get(bandKey(l.text)) ?? 0) >= Math.max(3, pages.length * 0.3);

  type Block = { page: number; text: string; size: number; footnote: boolean; flow: number };
  const perPage: Block[][] = [];
  for (const { page, lines } of allLines) {
    const h = page.height;
    // 쪽 여백(위 7%·아래 7%)의 짧은 줄은 머리말·꼬리말·쪽 번호로 본다 (coi.py와 같은 기준)
    const body = lines.filter((l) => {
      // coi.py와 같은 기준: 줄 전체가 위 7% 안(아래 경계가 7% 위)이거나, 줄 윗변이 93%보다 아래
      const bottomFromTop = h - l.y;
      const topFromTop = h - l.y - l.size;
      const inMargin = bottomFromTop < h * 0.07 || topFromTop > h * 0.93;
      return !(inMargin && l.text.length < 120) && !repeated(l, h);
    });
    // 이 쪽의 일반 줄 간격(중앙값)
    const gaps: number[] = [];
    for (let i = 1; i < body.length; i++) {
      if (body[i].flow === body[i - 1].flow) gaps.push(body[i - 1].y - body[i].y);
    }
    // 줄이 적은 쪽은 중앙값이 문단 간격이 될 수 있으므로 본문 글자 크기의 1.5배를 넘지 않게 한다
    const lineGap = Math.min(median(gaps.filter((g) => g > 0)) || Infinity, (bodySize || 10) * 1.5);

    const blocks: Block[] = [];
    let cur: { text: string; sizes: number[]; lastY: number; lastX: number; flow: number } | null = null;
    const push = () => {
      if (!cur) return;
      const size = median(cur.sizes);
      blocks.push({
        page: page.number,
        text: cur.text,
        flow: cur.flow,
        size,
        footnote: bodySize > 0 && size < bodySize * 0.85,
      });
      cur = null;
    };
    for (const l of body) {
      if (!cur) {
        cur = { text: l.text, sizes: [l.size], lastY: l.y, lastX: l.x, flow: l.flow };
        continue;
      }
      const gap = cur.lastY - l.y;
      const sizeJump = Math.abs(l.size - median(cur.sizes)) > Math.max(1, median(cur.sizes) * 0.15);
      const bigGap = gap > lineGap * 1.45;
      // 촘촘한 편집의 문단 여백은 일반 줄 간격보다 조금만 크다. 문장이 끝나고 새 문장이 시작할 때만 적용한다.
      const sentenceGap = gap > lineGap * 1.3 && FULL_SENTENCE_END.test(cur.text) && SENTENCE_START.test(l.text);
      // 들여쓰기로 시작하는 새 문단 (이전 줄이 문장으로 끝났고 이번 줄이 오른쪽으로 들어감)
      const indent = l.x - cur.lastX > (bodySize || 10) * 1.2 && SENTENCE_END.test(cur.text);
      // 글머리표 항목
      const bullet = /^([•●▪◦‣\-–]|\(?[0-9ivx]{1,4}[.)])\s/.test(l.text) && SENTENCE_END.test(cur.text);
      if (l.flow !== cur.flow || bigGap || sentenceGap || sizeJump || indent || bullet || gap < 0) {
        push();
        cur = { text: l.text, sizes: [l.size], lastY: l.y, lastX: l.x, flow: l.flow };
      } else {
        cur.text = joinLine(cur.text, l.text);
        cur.sizes.push(l.size);
        cur.lastY = l.y;
        cur.lastX = l.x;
      }
    }
    push();
    perPage.push(blocks);
  }

  // 쪽 걸침 잇기: 앞 쪽 마지막 본문 블록이 문장으로 안 끝나고, 다음 쪽 첫 본문 블록이 소문자·쉼표 등으로 이어지면 합친다
  const out: { page: number; pageEnd: number; text: string; footnote: boolean; size: number; flow: number }[] = [];
  for (const blocks of perPage) {
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const prev = out.length > 0 ? out[out.length - 1] : null;
      const firstBodyOfPage = i === blocks.findIndex((x) => !x.footnote);
      if (
        prev &&
        firstBodyOfPage &&
        !b.footnote &&
        !prev.footnote &&
        prev.pageEnd === b.page - 1 &&
        !SENTENCE_END.test(prev.text) &&
        /^[a-z(,;]/.test(b.text) &&
        Math.abs(prev.size - b.size) <= Math.max(1, prev.size * 0.15)
      ) {
        prev.text = joinLine(prev.text, b.text);
        prev.pageEnd = b.page;
        continue;
      }
      // 앞 쪽 마지막 블록이 각주라 바로 잇지 못한 경우: 각주를 건너뛰고 마지막 본문 블록에 잇는다
      if (firstBodyOfPage && !b.footnote && /^[a-z(,;]/.test(b.text)) {
        for (let k = out.length - 1; k >= 0 && out[k].pageEnd === b.page - 1; k--) {
          if (out[k].footnote) continue;
          if (!SENTENCE_END.test(out[k].text) && Math.abs(out[k].size - b.size) <= Math.max(1, out[k].size * 0.15)) {
            out[k].text = joinLine(out[k].text, b.text);
            out[k].pageEnd = b.page;
            b.text = "";
          }
          break;
        }
        if (!b.text) continue;
      }
      // 같은 쪽 안에서 문장 중간에 끊긴 블록(인용·각주 번호로 줄 간격이 벌어진 경우): 앞 블록이 문장으로 안 끝나고
      // 이번 블록이 소문자로 시작하며 글자 크기가 같으면 잇는다
      if (
        prev &&
        !b.footnote &&
        !prev.footnote &&
        prev.pageEnd === b.page &&
        prev.flow === b.flow &&
        !SENTENCE_END.test(prev.text) &&
        /^[a-z]/.test(b.text) &&
        Math.abs(prev.size - b.size) <= Math.max(1, prev.size * 0.15)
      ) {
        prev.text = joinLine(prev.text, b.text);
        continue;
      }
      out.push({ page: b.page, pageEnd: b.page, text: b.text, footnote: b.footnote, size: b.size, flow: b.flow });
    }
  }
  return finalize(
    out.map((o) => ({
      page: o.page,
      pageEnd: o.pageEnd,
      text: norm(o.text),
      footnote: o.footnote,
      heading: bodySize > 0 && o.size > bodySize * 1.15 && o.text.length < 160 ? true : undefined,
    })),
  );
}

/** pdf.js로 바이트를 읽어 쪽별 글자 조각을 꺼낸다 (서버 전용) */
export class PdfTooLongError extends Error {
  constructor(public pages: number) {
    super(`PDF ${pages}쪽`);
  }
}

/** 이벤트 루프에 양보 — 큰 PDF를 읽는 동안 다른 문서·스트림 전송이 멈추지 않게 */
const yieldToLoop = () => new Promise<void>((r) => setImmediate(r));

export async function readPdf(bytes: Uint8Array, maxPages = Infinity, range?: { from: number; to: number }): Promise<PdfPage[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Node에는 Web Worker가 없어 pdf.js가 워커 파일을 경로로 불러오는데, Next 서버 번들에서는 그 경로가 깨진다
  // ("Setting up fake worker failed"). 워커 모듈을 직접 불러 globalThis.pdfjsWorker에 두면 경로 없이 그것을 쓴다.
  const g = globalThis as { pdfjsWorker?: unknown };
  if (!g.pdfjsWorker) g.pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes), // pdf.js가 버퍼를 넘겨받아 비우므로 복사본을 준다
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  try {
    // 쪽 수를 먼저 본다: 상한을 넘는 전권 PDF는 글자를 꺼내기 전에 거절한다
    const from = range?.from ?? 1;
    const to = range?.to ?? doc.numPages;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || from > to || to > doc.numPages) throw new RangeError("Invalid PDF page range");
    if (to - from + 1 > maxPages) throw new PdfTooLongError(to - from + 1);
    const pages: PdfPage[] = [];
    for (let n = from; n <= to; n++) {
      await yieldToLoop();
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items: PdfItem[] = [];
      for (const it of content.items) {
        if ("str" in it) items.push({ str: it.str, transform: it.transform as number[], width: it.width, height: it.height, hasEOL: it.hasEOL });
      }
      pages.push({ number: n, width: vp.width, height: vp.height, items });
      page.cleanup();
    }
    return pages;
  } finally {
    await doc.destroy();
  }
}

/**
 * 웹페이지가 스스로 밝힌 발행일(YYYY-MM-DD). 본문이 아니라 문서 머리의 메타데이터에서만 읽는다:
 * JSON-LD datePublished → article:published_time → 학술 인용 날짜. 없거나 읽을 수 없으면 null(미상).
 * 더블린코어(dcterms.issued)는 쓰지 않는다 — 문서가 아니라 페이지 틀의 생성일인 사이트가 있어(캐나다 IRB) 서로 다른 문서에 같은 날짜가 붙는다.
 * 수정일(modified)은 발행일이 아니므로 쓰지 않는다.
 * 갱신되는 문서는 메타데이터가 첫 게시일인 경우가 있어(영국 내무부), 제목의 연도보다 이르면 버린다.
 */
export function htmlPublished(html: string, title?: string | null): string | null {
  // 제목이 더 나중 연도를 밝히면(예: "…, March 2025", "(2022–July 2024)") 메타데이터 날짜는 그 판의 발행일이 아니다 → 미상
  const titleYear = Math.max(0, ...(title?.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g) ?? []).map(Number));
  const head = html.slice(0, 400_000);
  const metaContent = (name: string) => {
    const tag = head.match(new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${name}["'][^>]*>`, "i"))?.[0];
    return tag?.match(/content=["']([^"']+)["']/i)?.[1] ?? null;
  };
  const publishedTime = head.match(/<time\b[^>]*\bitemprop=["']datePublished["'][^>]*>/i)?.[0];
  const candidates = [
    head.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1] ?? null,
    metaContent("article:published_time"),
    metaContent("citation_publication_date"),
    metaContent("datePublished"),
    publishedTime?.match(/\bdatetime=["']([^"']+)["']/i)?.[1],
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const iso = raw.match(/(?<!\d)(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/);
    const us = raw.match(/(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/);
    const [year, month, day] = iso ? [iso[1], iso[2], iso[3]] : us ? [us[3], us[1], us[2]] : [];
    if (!year) continue;
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    const valid = date.getUTCFullYear() === Number(year) && date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
    if (valid && Number(year) >= 1990 && date.getTime() <= Date.now() + 86_400_000) {
      return Number(year) < titleYear ? null : date.toISOString().slice(0, 10);
    }
  }
  return null;
}

const MONTH = "(?:January|February|March|April|May|June|July|August|September|October|November|December)";
const COVER_DATE = new RegExp(`(?<![\\w.])(?:\\d{1,2}(?:st|nd|rd|th|\\.)?\\s+(?:of\\s+)?${MONTH}\\s+(?:19|20)\\d{2}|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+(?:19|20)\\d{2}|${MONTH}\\s+(?:19|20)\\d{2})(?!\\d)`, "gi");

/**
 * PDF 표지에 적힌 발행일. 문서에 적힌 표기를 그대로 돌려주고, 하나로 정해지지 않으면 null(미상).
 *   - 첫 두 쪽의 날짜 가운데 제목에도 적힌 날짜가 하나뿐이면 그 날짜
 *   - 아니면 첫 두 쪽(표지·판권 쪽)에 날짜가 하나뿐일 때 그 날짜. 게재본은 게재한 곳의 표지가 앞에 붙을 수 있어 이 규칙을 쓰지 않는다
 * 모델이 본 문단에 발행일이 없을 때만 쓰는 보완값이다(표지는 선별 대상이 아니라 모델이 보지 못한다).
 */
export function pdfCoverDate(paragraphs: readonly Pick<Paragraph, "page" | "text">[], title: string | null, publicCopy = false): string | null {
  const datesOn = (lastPage: number) => {
    const found = paragraphs.filter(p => p.page !== null && p.page <= lastPage)
      .flatMap(p => p.text.match(COVER_DATE) ?? []).map(date => date.replace(/\s+/g, " ").trim());
    const unique = [...new Map(found.map(date => [date.toLowerCase(), date])).values()];
    // "April 2020"은 "14 April 2020"과 같은 날짜를 덜 자세히 적은 것이다
    return unique.filter(date => !unique.some(other => other !== date && other.toLowerCase().includes(date.toLowerCase())));
  };
  const front = datesOn(2);
  const heading = (title ?? "").replace(/\s+/g, " ").toLowerCase();
  const named = front.filter(date => heading.includes(date.toLowerCase()));
  if (named.length === 1) return named[0];
  return !publicCopy && front.length === 1 ? front[0] : null;
}

/** 웹페이지가 스스로 밝힌 제목: <title>에서 뒤에 붙은 사이트 이름을 뗀 값. 없으면 null */
export function htmlTitle(html: string): string | null {
  const raw = html.slice(0, 400_000).match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  if (!raw) return null;
  const text = raw.replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&ndash;/g, "–").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ").trim();
  return text.split(/\s[|–—-]\s/)[0].trim() || null;
}

export async function extractParagraphs(
  bytes: Uint8Array,
  kind: "pdf" | "html",
  maxPages = Infinity,
  range?: { from: number; to: number },
  sourceUrl?: string,
): Promise<{ paragraphs: Paragraph[]; pages: number | null }> {
  if (kind === "pdf") {
    const pages = await readPdf(bytes, maxPages, range);
    return { paragraphs: pdfParagraphs(pages), pages: pages.length };
  }
  const html = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const body = sourceUrl ? repositoryPage(sourceUrl, html)?.body : undefined;
  return { paragraphs: htmlParagraphs(body ?? html), pages: null };
}

/** 오류·차단 페이지 판별 (coi.py ERROR_PAGE·CHALLENGE와 같은 문구) */
export const CHALLENGE = /just a moment|captcha|verify you are human|are you human|enable javascript and cookies|not a bot|bot protection|anubis|ddos-guard|attention required/i;
export const ERROR_PAGE =
  /technical difficulties|page not found|404 not found|access denied|forbidden|checking your browser|are you a robot|request blocked|this page (?:is|was) (?:not available|removed)/i;

export function looksLikeErrorPage(paragraphs: Paragraph[]): boolean {
  const body = paragraphs.map((p) => p.text).join(" ");
  return body.length < 3000 && (ERROR_PAGE.test(body) || CHALLENGE.test(body));
}
