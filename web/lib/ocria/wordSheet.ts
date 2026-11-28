/**
 * OCRia-nano-1의 약점 세 가지를 한 번에 메우는 "낱말 시트".
 *
 * OCRia는 줄 하나를 통째로 문자 체계(한·중·일 / 라틴 …) 하나의 인식기에 보낸다. 그래서
 *  ① 한·영이 섞인 줄에서 한쪽 글자가 깨지고("성명(Name in Full)" → "(Narme in Ful)"),
 *  ② 한글 띄어쓰기를 자주 빼먹고("신청인홍길동은"),
 *  ③ 낱말 상자 없이 줄 상자만 준다.
 * 줄 이미지를 글자 사이 흰 틈으로 낱말 조각으로 자르고, 조각을 한 줄에 하나씩 쌓은 이미지(시트)를 한 번 더 읽힌다.
 * 조각 하나는 대개 한 문자 체계라 알맞은 인식기로 가고(①), 자른 자리가 띄어쓰기이며(②), 조각 상자가 곧 낱말 상자다(③).
 *
 * 이 파일은 픽셀 버퍼만 다루는 순수 함수 — 브라우저 Worker와 Node 테스트가 같이 쓴다.
 */

/** 회색조 이미지: 한 픽셀 한 바이트(0=검정, 255=흰색) */
export interface Gray {
  width: number;
  height: number;
  data: Uint8Array;
}
/** 이미지 픽셀 상자 [x0, x1) × [y0, y1) */
export interface PxBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** RGBA(canvas ImageData) → 회색조 */
export function toGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Gray {
  const data = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) {
    data[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  }
  return { width, height, data };
}

/** 상자 안 픽셀의 오츠(Otsu) 문턱값 — 이 값 이하(어두운 쪽)가 잉크 */
export function otsu(img: Gray, box: PxBox): number {
  const hist = new Uint32Array(256);
  let n = 0;
  for (let y = box.y0; y < box.y1; y++) {
    const row = y * img.width;
    for (let x = box.x0; x < box.x1; x++) {
      hist[img.data[row + x]]++;
      n++;
    }
  }
  if (!n) return 128;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      thr = t;
    }
  }
  return thr;
}

const clampBox = (b: PxBox, img: Gray): PxBox => ({
  x0: Math.max(0, Math.floor(b.x0)),
  y0: Math.max(0, Math.floor(b.y0)),
  x1: Math.min(img.width, Math.ceil(b.x1)),
  y1: Math.min(img.height, Math.ceil(b.y1)),
});

/**
 * 낱말로 볼 틈: 줄 글자 높이(잉크 높이)의 이 비율 이상인 흰 세로 띠.
 * 한글 음절 사이 틈은 글자 높이의 0~0.2, 띄어쓰기는 0.3~0.6이다(lib/ocr.ts JOIN_GAP_RATIO 실측과 같은 근거).
 */
export const WORD_GAP_RATIO = 0.28;

/**
 * 줄 상자 안을 낱말 조각으로 자른다. 세로로 잉크가 하나도 없는 열이 이어진 틈이 글자 높이 × WORD_GAP_RATIO 이상이면 자른다.
 * 조각 상자는 잉크에 맞게 줄인 뒤 돌려준다. 표 세로선처럼 줄 전체 높이를 채우는 가는 선은 잉크에서 뺀다.
 */
export function segmentWords(img: Gray, lineBox: PxBox, gapRatio = WORD_GAP_RATIO): PxBox[] {
  const b = clampBox(lineBox, img);
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  if (w <= 0 || h <= 0) return [];
  const thr = Math.min(otsu(img, b), 200);
  const ink = new Uint16Array(w);
  for (let y = b.y0; y < b.y1; y++) {
    const row = y * img.width;
    for (let x = b.x0; x < b.x1; x++) if (img.data[row + x] <= thr) ink[x - b.x0]++;
  }
  // 줄 높이의 90% 이상을 채우는 열 = 표 세로선·테두리 → 잉크가 아닌 것으로
  for (let i = 0; i < w; i++) if (ink[i] >= h * 0.9) ink[i] = 0;
  // 잉크 높이(위아래로 잉크가 있는 범위) — 틈 문턱의 기준
  let top = b.y1;
  let bottom = b.y0;
  for (let y = b.y0; y < b.y1; y++) {
    const row = y * img.width;
    for (let x = b.x0; x < b.x1; x++) {
      if (img.data[row + x] <= thr && ink[x - b.x0]) {
        if (y < top) top = y;
        if (y > bottom) bottom = y;
        break;
      }
    }
  }
  if (bottom < top) return [];
  const gapMin = Math.max(2, (bottom - top + 1) * gapRatio);
  const runs: [number, number][] = [];
  let start = -1;
  let gap = 0;
  for (let i = 0; i <= w; i++) {
    const on = i < w && ink[i] > 0;
    if (on) {
      if (start < 0) start = i;
      gap = 0;
    } else if (start >= 0) {
      gap++;
      if (gap >= gapMin || i === w) {
        runs.push([start, i - gap + 1]);
        start = -1;
        gap = 0;
      }
    }
  }
  // 조각마다 잉크에 맞게 위아래를 줄인다
  return runs.map(([a, c]) => {
    let y0 = b.y1;
    let y1 = b.y0;
    for (let y = b.y0; y < b.y1; y++) {
      const row = y * img.width;
      for (let x = b.x0 + a; x < b.x0 + c; x++) {
        if (img.data[row + x] <= thr && ink[x - b.x0]) {
          if (y < y0) y0 = y;
          y1 = y + 1;
          break;
        }
      }
    }
    return { x0: b.x0 + a, y0: Math.min(y0, y1 - 1), x1: b.x0 + c, y1 };
  });
}

/** 시트: 낱말 조각을 한 줄에 하나씩 흰 여백을 두고 왼쪽 정렬로 쌓은 이미지. rows[i] = 조각 i가 놓인 세로 범위 */
export interface Sheet {
  image: Gray;
  rows: { y0: number; y1: number }[];
}

/**
 * 조각들을 쌓는다. 조각 높이를 줄 높이(target)에 맞춰 키우거나 줄이지 않고 원래 크기 그대로 둔다 —
 * 인식기는 쪽 전체를 볼 때와 같은 글자 크기를 본다. 조각 사이 여백은 조각 높이만큼(검출기가 따로 된 줄로 보게).
 */
export function buildSheet(img: Gray, words: PxBox[], pad = 16): Sheet {
  const width = Math.max(64, ...words.map((b) => b.x1 - b.x0 + pad * 2));
  const rows: { y0: number; y1: number }[] = [];
  let y = pad;
  for (const b of words) {
    const h = b.y1 - b.y0;
    rows.push({ y0: y, y1: y + h });
    y += h + Math.max(pad, h);
  }
  const height = Math.max(64, y + pad);
  const data = new Uint8Array(width * height).fill(255);
  words.forEach((b, i) => {
    const dy = rows[i].y0;
    for (let sy = b.y0; sy < b.y1; sy++) {
      data.set(img.data.subarray(sy * img.width + b.x0, sy * img.width + b.x1), (dy + sy - b.y0) * width + pad);
    }
  });
  return { image: { width, height, data }, rows };
}

/** 회색조 → 8비트 BMP(회색 팔레트). LiteParse는 이미지 바이트를 그대로 받고 해상도는 BMP 머리의 dpi로 읽는다 */
export function encodeBmp(img: Gray, dpi: number): Uint8Array {
  const rowSize = Math.ceil(img.width / 4) * 4;
  const palette = 256 * 4;
  const offset = 14 + 40 + palette;
  const size = offset + rowSize * img.height;
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  v.setUint32(2, size, true);
  v.setUint32(10, offset, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, img.width, true);
  v.setInt32(22, img.height, true); // 양수 = 아래 줄부터
  v.setUint16(26, 1, true);
  v.setUint16(28, 8, true);
  v.setUint32(34, rowSize * img.height, true);
  const ppm = Math.round(dpi / 0.0254);
  v.setInt32(38, ppm, true);
  v.setInt32(42, ppm, true);
  v.setUint32(46, 256, true);
  for (let i = 0; i < 256; i++) {
    const p = 54 + i * 4;
    out[p] = out[p + 1] = out[p + 2] = i;
  }
  for (let y = 0; y < img.height; y++) {
    out.set(img.data.subarray(y * img.width, (y + 1) * img.width), offset + (img.height - 1 - y) * rowSize);
  }
  return out;
}

const HANGUL = /[가-힣ㄱ-ㅣ]/;
const LATIN = /[A-Za-z]/;
/** 한글이 아닌 한·중·일 글자(한자·가나) — 우리 문서엔 거의 없고, 나오면 잘못 읽은 잡글자다 */
const CJK_OTHER = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

/**
 * 한 줄의 두 읽기를 글자 단위로 합친다.
 * - whole: 줄 전체 읽기(첫 읽기). 줄이 한·중·일 인식기로 가면 한글은 맞고 영문이 깨진다("KIMGAJA는").
 * - words: 낱말 조각 읽기(시트). 영문 조각은 맞지만 한 글자짜리 조각("성"·"1"·"두")은 자주 빠지고,
 *   영문에 붙은 조사("GAJJA는")는 라틴 인식기가 엉뚱한 글자로 읽는다("GAJJAE").
 * 공백을 뺀 두 글자열을 편집거리로 맞춘 뒤:
 *   같으면 그 글자, 다르면 첫 읽기 글자가 한글일 때 그것(첫 읽기가 한글을 잘 읽는다), 아니면 낱말 읽기.
 *   첫 읽기에만 있는 글자는 영문이 아니면 넣는다(빠진 한 글자 조각·조사), 영문이면 버린다(깨진 영문 "Narme"의 r).
 *   낱말 읽기에만 있는 글자는 영문·숫자·기호만 넣는다(한글·한자·가나는 이웃 줄이 섞여 든 잡글자일 때가 많다).
 * 넣는 글자는 앞뒤 조각 사이에 글자를 못 받은 빈 조각이 있으면 그 조각에, 없으면 앞 조각(맨 앞이면 뒤 조각)에 붙인다.
 * 돌려주는 배열은 words와 같은 길이 — 조각마다 합친 글자(빈 조각은 "").
 */
export function fuseLine(whole: string, words: readonly string[]): string[] {
  const a = [...whole.replace(/\s+/g, "")];
  // 낱말 읽기의 조각 안 띄어쓰기는 그 앞 글자에 표시해 두었다가 다시 넣는다
  const b: { ch: string; w: number; sp: boolean }[] = [];
  words.forEach((t, w) => {
    for (const ch of t.trim()) {
      if (/\s/.test(ch)) {
        if (b.length && b[b.length - 1].w === w) b[b.length - 1].sp = true;
      } else b.push({ ch, w, sp: false });
    }
  });
  const out = words.map(() => "");
  if (!b.length) {
    // 낱말 읽기가 하나도 없으면 첫 읽기를 첫 조각에
    if (words.length) out[0] = a.join("");
    return out;
  }
  const n = a.length;
  const m = b.length;
  const d = Array.from({ length: n + 1 }, (_, i) => {
    const r = new Uint16Array(m + 1);
    r[0] = i;
    return r;
  });
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1].ch ? 0 : 1));
  // 뒤에서부터 짝을 찾아 앞에서부터 순서로 만든다: [첫 읽기 글자 | null, 낱말 글자 | null]
  const ops: [string | null, { ch: string; w: number; sp: boolean } | null][] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (a[i - 1] === b[j - 1].ch ? 0 : 1)) {
      ops.push([a[i - 1], b[j - 1]]);
      i--;
      j--;
    } else if (j > 0 && d[i][j] === d[i][j - 1] + 1) {
      ops.push([null, b[j - 1]]);
      j--;
    } else {
      ops.push([a[i - 1], null]);
      i--;
    }
  }
  ops.reverse();
  let prevW = -1;
  let pending: string[] = [];
  const place = (nextW: number) => {
    if (!pending.length) return;
    const text = pending.join("");
    pending = [];
    if (prevW < 0) out[nextW] = text + out[nextW];
    else {
      // 앞뒤 조각 사이에 빈 조각이 있으면 그 자리(빠진 한 글자 조각)
      const empty = words.findIndex((t, k) => k > prevW && k < nextW && !t.replace(/\s+/g, ""));
      out[empty >= 0 ? empty : prevW] += text;
    }
  };
  for (const [x, y] of ops) {
    // 낱말 읽기에만 있는 한글·한자·가나는 버린다 — 한글은 줄 읽기가 더 정확하고, 이웃 줄이 조각에 섞여 든 잡글자가 대개 이것이다
    if (y && x === null && (HANGUL.test(y.ch) || CJK_OTHER.test(y.ch))) continue;
    if (y) {
      place(y.w);
      // 다르면: 줄 읽기 글자가 한글이면 그것(한글은 줄 읽기가 문맥이 있어 더 정확 — "월"을 "원"으로 읽지 않게), 아니면 낱말 읽기
      const ch = x !== null && x !== y.ch && HANGUL.test(x) ? x : y.ch;
      out[y.w] += ch + (y.sp ? " " : "");
      prevW = y.w;
    } else if (x !== null && !LATIN.test(x)) pending.push(x);
  }
  if (pending.length) out[prevW] += pending.join("");
  return out.map((t) => t.replace(/\s+/g, " ").trim());
}

/**
 * 낱말 틈으로 잘못 갈린 조각을 다시 잇는다: "1 990년" → "1990년", "m. hassan@example . com" → "m.hassan@example.com".
 * 숫자 "1"·마침표는 양옆 여백이 넓어 띄어쓰기만큼 틈이 난다 — 틈 크기로는 구별이 안 된다.
 * 그래서 이음매 양쪽이 한글이 아니면 줄 읽기(whole)를 믿는다: 줄 읽기에 두 조각이 붙어 있으면 잇는다.
 * (한글끼리는 줄 읽기가 띄어쓰기를 자주 빼먹으므로 틈을 믿는다.) 기호만 있는 조각(":"·"."·")")은 앞 낱말에, "("는 뒤 낱말에 붙인다.
 */
export function joinSplitWords<T extends { text: string; bbox: PxBox }>(words: readonly T[], whole: string): T[] {
  const flat = whole.replace(/\s+/g, " ");
  const merge = (a: T, b: T): T => ({
    ...a,
    text: a.text + b.text,
    bbox: { x0: Math.min(a.bbox.x0, b.bbox.x0), y0: Math.min(a.bbox.y0, b.bbox.y0), x1: Math.max(a.bbox.x1, b.bbox.x1), y1: Math.max(a.bbox.y1, b.bbox.y1) },
  });
  const out: T[] = [];
  let carry: T | null = null; // "(" 처럼 뒤에 붙일 조각
  for (const w0 of words) {
    const w: T = carry ? merge(carry, w0) : w0;
    carry = null;
    if (/^[(（\[「『"“'‘]+$/.test(w.text)) {
      carry = w;
      continue;
    }
    const prev = out.at(-1);
    if (prev) {
      const a = prev.text.at(-1) ?? "";
      const b = w.text[0] ?? "";
      const punctOnly = /^[:：.,;)）\]」』"”'’%]+$/.test(w.text);
      // 이음매 앞 1~3글자 + 뒤 3글자가 줄 읽기에 띄어쓰기 없이 붙어 있는지 (짧은 것부터 — "생년월일: 1990"의 ":1"처럼 앞이 기호여도)
      const head = w.text.slice(0, 3);
      const together =
        !HANGUL.test(a) && !HANGUL.test(b) && [1, 2, 3].some((t) => flat.includes(prev.text.slice(-t) + head) && !flat.includes(`${prev.text.slice(-t)} ${head}`));
      // 숫자끼리 이음매: 줄 읽기도 숫자 사이를 띄울 때가 있다("88072 1-…"). 틈이 글자 높이의 절반보다 좁으면 잇는다.
      // 따로 쓴 두 수를 붙이는 일보다 번호·날짜가 갈려 가리기를 피하는 일이 더 나쁘다 — 붙는 쪽으로 기운다
      const h = Math.max(1, Math.min(prev.bbox.y1 - prev.bbox.y0, w.bbox.y1 - w.bbox.y0));
      const digitSeam = /[\d-]/.test(a) && /\d/.test(b) && /\d/.test(prev.text) && w.bbox.x0 - prev.bbox.x1 < h * 0.5;
      if (punctOnly || together || digitSeam) {
        out[out.length - 1] = merge(prev, w);
        continue;
      }
    }
    out.push(w);
  }
  if (carry) out.push(carry);
  return out;
}

/** 띄어쓰기가 든 글자를 낱말로 나누고, 상자는 글자 수에 비례해 나눠 준다(낱말 상자를 모를 때의 추정) */
export function splitWords(text: string, box: PxBox): { text: string; bbox: PxBox }[] {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts.map((t) => ({ text: t, bbox: box }));
  const total = parts.reduce((n, t) => n + t.length, 0) + (parts.length - 1);
  const unit = (box.x1 - box.x0) / Math.max(1, total);
  // 아랍·페르시아·히브리 문자 줄은 읽는 순서(첫 낱말)가 오른쪽 끝이다 — 상자를 오른쪽부터 나눈다
  const rtl = isRtl(text);
  let x = rtl ? box.x1 : box.x0;
  return parts.map((t) => {
    const w = t.length * unit;
    const bbox = rtl ? { x0: x - w, y0: box.y0, x1: x, y1: box.y1 } : { x0: x, y0: box.y0, x1: x + w, y1: box.y1 };
    x += (rtl ? -1 : 1) * (t.length + 1) * unit;
    return { text: t, bbox };
  });
}

const RTL_CHAR = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/gu;
/** 오른쪽→왼쪽 문자(아랍·페르시아·우르두·히브리)가 다른 글자(한글·라틴 등)보다 많은 줄인가 */
export function isRtl(text: string): boolean {
  const rtl = text.match(RTL_CHAR)?.length ?? 0;
  if (!rtl) return false;
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  return rtl > letters - rtl;
}

/** 같은 높이(세로로 반 이상 겹치는)의 줄을 한 줄로 — 표 칸마다 따로 나온 항목("성 명" | "아무개 가나다")을 라벨·값 한 줄로 잇는다 */
export function groupRows<T extends { bbox: PxBox; text?: string }>(lines: readonly T[][]): T[][] {
  const rows: { y0: number; y1: number; words: T[] }[] = [];
  const span = (ws: readonly T[]) => ({ y0: Math.min(...ws.map((w) => w.bbox.y0)), y1: Math.max(...ws.map((w) => w.bbox.y1)) });
  for (const ws of lines) {
    if (!ws.length) continue;
    const s = span(ws);
    const x0 = Math.min(...ws.map((w) => w.bbox.x0));
    const x1 = Math.max(...ws.map((w) => w.bbox.x1));
    // 옆으로 나란한 칸만 잇는다: 세로로 반 이상 겹치고, 가로로는 이미 든 낱말과 겹치지 않을 때.
    // 기울어진 사진의 위아래 두 줄은 세로로 겹쳐도 가로로 겹치므로 잇지 않는다(낱말이 뒤섞이지 않게)
    const row = rows.find(
      (r) =>
        Math.min(r.y1, s.y1) - Math.max(r.y0, s.y0) >= 0.5 * Math.min(r.y1 - r.y0, s.y1 - s.y0) &&
        r.words.every((w) => w.bbox.x1 <= x0 || w.bbox.x0 >= x1),
    );
    if (row) {
      row.words.push(...ws);
      row.y0 = Math.min(row.y0, s.y0);
      row.y1 = Math.max(row.y1, s.y1);
    } else rows.push({ ...s, words: [...ws] });
  }
  // 줄 안 낱말은 읽는 순서로: 보통은 왼쪽부터, 오른쪽→왼쪽 문자 줄은 오른쪽부터
  return rows
    .sort((a, b) => a.y0 - b.y0)
    .map((r) =>
      isRtl(r.words.map((w) => w.text ?? "").join(" "))
        ? r.words.sort((a, b) => b.bbox.x1 - a.bbox.x1)
        : r.words.sort((a, b) => a.bbox.x0 - b.bbox.x0),
    );
}

/** 두 글자열이 얼마나 다른지(공백 무시, 0=같음 1=전혀 다름) */
export function disagreement(a: string, b: string): number {
  const x = a.replace(/\s+/g, "");
  const y = b.replace(/\s+/g, "");
  if (!x.length && !y.length) return 0;
  const prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= y.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (x[i - 1] === y[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[y.length] / Math.max(x.length, y.length);
}

/** LiteParse가 돌려준 글자 항목(쪽 좌표 pt, 왼쪽 위 원점) */
export interface ParsedItem {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence?: number;
}

/** 시트를 읽은 항목들 → 조각마다의 글자. 항목 세로 가운데가 든 줄(조각)에 붙이고, 한 조각에 여럿이면 왼쪽부터 잇는다 */
export function assignSheetText(sheet: Sheet, items: readonly ParsedItem[], pxPerPt: number): string[] {
  const out = sheet.rows.map((): { x: number; t: string }[] => []);
  for (const it of items) {
    const cy = (it.y + it.height / 2) * pxPerPt;
    let best = -1;
    let dist = Infinity;
    sheet.rows.forEach((r, i) => {
      const d = cy < r.y0 ? r.y0 - cy : cy > r.y1 ? cy - r.y1 : 0;
      if (d < dist) {
        dist = d;
        best = i;
      }
    });
    if (best >= 0 && dist <= (sheet.rows[best].y1 - sheet.rows[best].y0) * 0.75) out[best].push({ x: it.x, t: it.text.replace(/\s+/g, " ").trim() });
  }
  // 조각 안 띄어쓰기는 남긴다 — 조각이 덜 잘렸을 때(기울어진 줄 등) 인식기가 본 띄어쓰기가 유일한 단서다
  return out.map((parts) => parts.sort((a, b) => a.x - b.x).map((p) => p.t).filter(Boolean).join(" "));
}
