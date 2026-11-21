/**
 * hwpx·docx(둘 다 ZIP 안의 XML)에서 글자를 브라우저 안에서 꺼낸다. 새 패키지·서버 없음.
 * ZIP은 저장(0)·deflate(8) 방식만 읽는다. ZIP64·암호화·손상이면 던진다 → 호출부가 안내 문구로 바꾼다.
 */

/** 압축 해제 후 한 항목 최대 크기 — 25MB 파일이 수 GB로 부푸는 압축 폭탄을 막는다 */
const MAX_ENTRY_BYTES = 100 * 1024 * 1024;

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_ENTRY_BYTES) {
      await reader.cancel();
      throw new Error("zip entry too large");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** ZIP을 열어 이름 목록과 항목 읽기 함수를 돌려준다(필요한 XML만 푼다). */
export function openZip(buf: Uint8Array) {
  // 끝 레코드(EOCD)는 뒤에서 찾는다 — 뒤에 주석(최대 64KB)이 붙을 수 있다
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (u32(buf, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip");
  const count = u16(buf, eocd + 10);
  let p = u32(buf, eocd + 16);
  const entries = new Map<string, { flags: number; method: number; size: number; offset: number }>();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (u32(buf, p) !== 0x02014b50) throw new Error("bad central directory");
    const nameLen = u16(buf, p + 28);
    entries.set(dec.decode(buf.subarray(p + 46, p + 46 + nameLen)), {
      flags: u16(buf, p + 8),
      method: u16(buf, p + 10),
      size: u32(buf, p + 20),
      offset: u32(buf, p + 42),
    });
    p += 46 + nameLen + u16(buf, p + 30) + u16(buf, p + 32);
  }
  return {
    names: [...entries.keys()],
    async read(name: string): Promise<string | null> {
      const e = entries.get(name);
      if (!e) return null;
      if (e.flags & 1) throw new Error("encrypted");
      if (u32(buf, e.offset) !== 0x04034b50) throw new Error("bad local header");
      const start = e.offset + 30 + u16(buf, e.offset + 26) + u16(buf, e.offset + 28);
      const raw = buf.subarray(start, start + e.size);
      if (raw.length < e.size) throw new Error("truncated");
      if (e.method === 0) return dec.decode(raw);
      if (e.method === 8) return dec.decode(await inflateRaw(raw));
      throw new Error(`unsupported method ${e.method}`);
    },
  };
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const decodeEntities = (s: string) =>
  s.replace(/&(#[xX][0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, e: string) =>
    e[0] !== "#" ? ENTITIES[e] : String.fromCodePoint(/x/i.test(e[1]) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)),
  );

/** 표 칸·열 주소 상한 — 손상·악성 파일의 거대한 주소로 큰 배열을 만들지 않는다 */
const MAX_TABLE_COLS = 256;
const MAX_TABLE_ROWS = 4096;

const cellText = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** 표 한 행 → "칸 | 칸 | 칸" 한 줄. 빈 자리(병합된 칸)는 빈 칸 */
const rowLine = (row: (string | undefined)[], cols: number) =>
  Array.from({ length: Math.max(cols, row.length) }, (_, i) => cellText(row[i])).join(" | ") + "\n";

/**
 * 문단 태그(`p`)가 닫힐 때마다 줄바꿈, 글자 태그(`t`) 안의 글자만 모은다. tab·br 태그는 \t·\n.
 * 표(`tbl`→`tr`→`tc`)는 행마다 칸을 " | "로 이은 한 줄로, 표 앞뒤는 빈 줄. 바깥 표만 행으로 나누고 안쪽 표 글자는 바깥 칸에 붙는다.
 * 칸 위치: hwpx는 cellAddr colAddr(세로 병합된 칸은 아예 없다), docx는 차례대로 + gridSpan만큼 빈 칸.
 * DOMParser는 테스트(node)에 없어 태그 단위 정규식으로 훑는다 — 문서 XML은 생성기가 만든 정형 XML이다.
 */
function xmlText(xml: string, pfx: string, tabTags: string[], brTags: string[]): string {
  let out = "";
  let inText = false;
  let depth = 0; // 표 중첩 깊이
  let cols = 0;
  let row: (string | undefined)[] = [];
  let cell: { text: string; col: number | null; span: number } | null = null;
  const put = (s: string) => {
    if (cell) cell.text += s;
    else if (!depth) out += s;
  };
  for (const [tok] of xml.matchAll(/<[^>]*>|[^<]+/g)) {
    if (tok[0] !== "<") {
      if (inText) put(decodeEntities(tok));
      continue;
    }
    const m = /^<(\/?)([\w.-]+:[\w.-]+)[^>]*?(\/?)>$/.exec(tok);
    if (!m) continue;
    const [, close, name, self] = m;
    const num = (attr: string) => {
      const v = new RegExp(`\\s${attr}="(\\d+)"`).exec(tok)?.[1];
      return v === undefined ? null : Math.min(Number(v), MAX_TABLE_COLS);
    };
    if (name === `${pfx}:t`) inText = !close && !self;
    else if (name === `${pfx}:tbl` && !self) {
      if (!close && depth++ === 0) {
        out += "\n";
        cols = num("colCnt") ?? 0;
      } else if (close && depth > 0 && --depth === 0) out += "\n";
    } else if (depth === 1 && name === `${pfx}:tr`) {
      if (close || self) out += rowLine(row, cols);
      row = [];
    } else if (depth === 1 && name === `${pfx}:tc`) {
      if (!close) cell = { text: "", col: null, span: 1 };
      if ((close || self) && cell) {
        const col = cell.col ?? row.length;
        row[col] = cell.text;
        if (cell.span > 1) row[Math.min(col + cell.span, MAX_TABLE_COLS) - 1] ??= "";
        cell = null;
      }
    } else if (depth === 1 && cell && name === "hp:cellAddr") cell.col = num("colAddr");
    else if (depth === 1 && cell && (name === "w:gridSpan" || name === "hp:cellSpan"))
      cell.span = num(name === "w:gridSpan" ? "w:val" : "colSpan") ?? 1;
    else if (name === `${pfx}:p` && (close || self)) put("\n");
    else if (!close && tabTags.includes(name)) put("\t");
    else if (!close && brTags.includes(name)) put("\n");
  }
  return out;
}

const tidy = (s: string) => s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

export async function docxText(buf: Uint8Array): Promise<string> {
  const xml = await openZip(buf).read("word/document.xml");
  if (xml == null) throw new Error("no word/document.xml");
  return tidy(xmlText(xml, "w", ["w:tab"], ["w:br", "w:cr"]));
}

export async function hwpxText(buf: Uint8Array): Promise<string> {
  const zip = openZip(buf);
  const sectionNo = (n: string) => Number(/section(\d+)\.xml$/i.exec(n)?.[1] ?? NaN);
  const isSection = (n: string) => /^Contents\/section\d+\.xml$/i.test(n);
  // content.hpf(OPF)의 spine 순서 → manifest href. 못 읽으면 section 번호 순서로
  let order: string[] = [];
  const hpf = await zip.read("Contents/content.hpf");
  if (hpf) {
    const href = new Map<string, string>();
    for (const [tag] of hpf.matchAll(/<[\w]*:?item\b[^>]*>/g)) {
      const id = /\bid="([^"]+)"/.exec(tag)?.[1];
      const h = /\bhref="([^"]+)"/.exec(tag)?.[1];
      if (id && h) href.set(id, h);
    }
    for (const [, idref] of hpf.matchAll(/<[\w]*:?itemref\b[^>]*\bidref="([^"]+)"/g)) {
      const h = href.get(idref);
      const path = h && [h, `Contents/${h}`].find(isSection);
      if (path && zip.names.includes(path)) order.push(path);
    }
  }
  if (order.length === 0) order = zip.names.filter(isSection).sort((a, b) => sectionNo(a) - sectionNo(b));
  if (order.length === 0) throw new Error("no sections");
  const parts: string[] = [];
  for (const name of order) parts.push(xmlText((await zip.read(name)) ?? "", "hp", ["hp:tab"], ["hp:lineBreak"]));
  return tidy(parts.join("\n\n"));
}

// ── 예전 한글(hwp, 한글 문서 파일 형식 5.0) ─────────────────────────────────
// hwp는 CFB(OLE 복합 문서) 컨테이너 안에 FileHeader·BodyText/SectionN 스트림이 든다.

/** 암호·배포용 hwp — 호출부가 형식별 안내 문구를 보여 준다 */
export class HwpLockedError extends Error {
  constructor(readonly kind: "password" | "distribution") {
    super(`hwp ${kind}`);
  }
}

const END_OF_CHAIN = 0xfffffffe;

/** CFB를 열어 경로("BodyText/Section0")로 스트림을 읽는 함수와 저장소 하위 이름 목록을 돌려준다. 이상 값이면 던진다. */
export function openCfb(buf: Uint8Array) {
  const SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (buf.length < 512 || SIG.some((b, i) => buf[i] !== b)) throw new Error("not a cfb");
  const shift = u16(buf, 0x1e);
  if (shift !== 9 && shift !== 12) throw new Error("bad sector size");
  const ssz = 1 << shift;
  const nSectors = Math.floor(buf.length / ssz) - 1; // 헤더 뒤 온전한 섹터만
  const sector = (n: number) => {
    if (n >= nSectors) throw new Error("sector out of range");
    return buf.subarray((n + 1) * ssz, (n + 2) * ssz);
  };

  // FAT 섹터 목록: 헤더의 DIFAT 109칸 + DIFAT 섹터 사슬
  const fatSectors: number[] = [];
  const nFat = u32(buf, 0x2c);
  if (nFat > nSectors) throw new Error("bad fat count");
  for (let i = 0; i < 109 && fatSectors.length < nFat; i++) fatSectors.push(u32(buf, 0x4c + i * 4));
  for (let d = u32(buf, 0x44), hops = 0; fatSectors.length < nFat && d !== END_OF_CHAIN; hops++) {
    if (hops > nSectors) throw new Error("difat loop");
    const s = sector(d);
    for (let i = 0; i < ssz / 4 - 1 && fatSectors.length < nFat; i++) fatSectors.push(u32(s, i * 4));
    d = u32(s, ssz - 4);
  }
  const fat: number[] = [];
  for (const f of fatSectors) {
    const s = sector(f);
    for (let i = 0; i < ssz; i += 4) fat.push(u32(s, i));
  }

  /** 사슬을 따라 섹터 번호를 모은다 — 길이를 표 크기로 묶어 순환 사슬에서 멈춘다 */
  const chain = (start: number, table: number[]) => {
    const out: number[] = [];
    for (let n = start; n !== END_OF_CHAIN; n = table[n]) {
      if (n >= table.length || out.length >= table.length) throw new Error("bad chain");
      out.push(n);
    }
    return out;
  };
  const readChain = (start: number, size: number) => {
    const out = new Uint8Array(size);
    let o = 0;
    for (const n of chain(start, fat)) {
      if (o >= size) break;
      const s = sector(n).subarray(0, size - o);
      out.set(s, o);
      o += s.length;
    }
    if (o < size) throw new Error("truncated stream");
    return out;
  };

  // 디렉터리: 128바이트 항목들
  const dirChain = chain(u32(buf, 0x30), fat);
  type Dir = { name: string; type: number; left: number; right: number; child: number; start: number; size: number };
  const dirs: Dir[] = [];
  for (const n of dirChain) {
    const s = sector(n);
    for (let o = 0; o < ssz; o += 128) {
      const nameLen = Math.min(u16(s, o + 0x40), 64);
      let name = "";
      for (let i = 0; i + 2 < nameLen; i += 2) name += String.fromCharCode(u16(s, o + i));
      dirs.push({ name, type: s[o + 0x42], left: u32(s, o + 0x44), right: u32(s, o + 0x48), child: u32(s, o + 0x4c), start: u32(s, o + 0x74), size: u32(s, o + 0x78) });
    }
  }
  const root = dirs[0];
  if (!root || root.type !== 5) throw new Error("no root");

  // 미니 스트림(작은 스트림을 64바이트 단위로 담는 곳)과 미니 FAT
  const cutoff = u32(buf, 0x38);
  const nMiniFat = u32(buf, 0x40);
  if (nMiniFat > nSectors || root.size > buf.length) throw new Error("bad mini stream");
  const miniFatBytes = nMiniFat ? readChain(u32(buf, 0x3c), nMiniFat * ssz) : new Uint8Array(0);
  const miniFat: number[] = [];
  for (let i = 0; i < miniFatBytes.length; i += 4) miniFat.push(u32(miniFatBytes, i));
  let mini: Uint8Array | null = null;

  /** 저장소 아래 항목(레드-블랙 트리를 훑는다). 방문 수를 항목 수로 묶어 순환을 막는다 */
  const children = (storage: Dir) => {
    const out: Dir[] = [];
    const stack = [storage.child];
    while (stack.length) {
      const i = stack.pop()!;
      if (i >= dirs.length) continue; // NOSTREAM(0xFFFFFFFF) 포함
      if (out.length >= dirs.length) throw new Error("dir loop");
      const d = dirs[i];
      out.push(d);
      stack.push(d.left, d.right);
    }
    return out;
  };
  const find = (path: string) => {
    let cur: Dir | undefined = root;
    for (const part of path.split("/")) cur = cur && children(cur).find((d) => d.name.toLowerCase() === part.toLowerCase());
    return cur;
  };

  return {
    /** 저장소 바로 아래 이름들 (없으면 빈 배열) */
    list(path: string): string[] {
      const d = find(path);
      return d && d.type === 1 ? children(d).map((c) => c.name) : [];
    },
    read(path: string): Uint8Array | null {
      const d = find(path);
      if (!d || d.type !== 2) return null;
      if (d.size > buf.length) throw new Error("stream too large");
      if (d.size >= cutoff) return readChain(d.start, d.size);
      mini ??= readChain(root.start, root.size);
      const out = new Uint8Array(d.size);
      let o = 0;
      for (const n of chain(d.start, miniFat)) {
        if (o >= d.size) break;
        const s = mini.subarray(n * 64, n * 64 + Math.min(64, d.size - o));
        if (s.length === 0) throw new Error("mini sector out of range");
        out.set(s, o);
        o += s.length;
      }
      if (o < d.size) throw new Error("truncated mini stream");
      return out;
    },
  };
}

/** FileHeader 속성 비트: 0 압축, 1 암호, 2 배포용 */
export function hwpHeader(h: Uint8Array) {
  if (h.length < 40 || new TextDecoder().decode(h.subarray(0, 17)) !== "HWP Document File") throw new Error("not hwp");
  const prop = u32(h, 36);
  return { compressed: !!(prop & 1), password: !!(prop & 2), distribution: !!(prop & 4) };
}

const HWPTAG_PARA_TEXT = 67;
const HWPTAG_CTRL_HEADER = 71;
const HWPTAG_LIST_HEADER = 72;
const HWPTAG_TABLE = 77;
/** 표 컨트롤 ID 'tbl ' (MAKE_4CHID) */
const CTRL_TBL = 0x74626c20;

/** PARA_TEXT 한 레코드의 글자 */
function hwpParaText(b: Uint8Array, p: number, size: number): string {
  let line = "";
  for (let i = p; i + 1 < p + size; i += 2) {
    const c = u16(b, i);
    if (c >= 32) line += String.fromCharCode(c);
    else if (c === 10 || c === 13) line += "\n";
    else if (c === 30 || c === 31) line += " "; // 묶음 빈칸·고정폭 빈칸
    else if (c === 0 || (c >= 24 && c <= 29)) continue; // 글자 하나 폭 제어
    else {
      if (c === 9) line += "\t";
      i += 14; // 인라인·확장 제어: 8글자(16바이트) 폭
    }
  }
  return line.endsWith("\n") ? line : line + "\n";
}

/**
 * 레코드(태그 10비트·레벨 10비트·크기 12비트, 크기 0xFFF면 다음 4바이트)를 따라가며 PARA_TEXT 글자만 모은다.
 * 표: CTRL_HEADER('tbl ', 레벨 L) 아래 TABLE(L+1, 열 수)과 칸마다 LIST_HEADER(L+1, 열·행 주소)가 오고 칸 문단은 더 깊다.
 * 칸 글자를 주소대로 모아 표가 끝나면(레벨 ≤ L인 레코드) 행마다 " | "로 이은 한 줄로 낸다. 안쪽 표 글자는 바깥 칸에 붙는다.
 * 칸 주소가 없는 목록(캡션 등)·범위 밖 주소의 글자는 표 앞에 일반 줄로 낸다 — 글자를 버리지 않는다.
 */
export function hwpRecordsText(b: Uint8Array): string {
  let out = "";
  let table: { level: number; cols: number; grid: (string[] | undefined)[]; cell: [number, number] | null } | null = null;
  const flush = () => {
    if (!table) return;
    out += "\n";
    for (const row of table.grid) out += rowLine(row ?? [], table.cols);
    out += "\n";
    table = null;
  };
  for (let p = 0; p < b.length; ) {
    if (p + 4 > b.length) throw new Error("truncated record header");
    const h = u32(b, p);
    p += 4;
    let size = h >>> 20;
    if (size === 0xfff) {
      if (p + 4 > b.length) throw new Error("truncated record header");
      size = u32(b, p);
      p += 4;
    }
    if (p + size > b.length) throw new Error("truncated record");
    const tag = h & 0x3ff;
    const level = (h >>> 10) & 0x3ff;
    if (table && level <= table.level) flush();
    if (tag === HWPTAG_PARA_TEXT) {
      const line = hwpParaText(b, p, size);
      if (table?.cell) {
        const [r, c] = table.cell;
        const row = (table.grid[r] ??= []);
        row[c] = (row[c] ?? "") + " " + line;
      } else out += line;
    } else if (!table && tag === HWPTAG_CTRL_HEADER && size >= 4 && u32(b, p) === CTRL_TBL) {
      table = { level, cols: 0, grid: [], cell: null };
    } else if (table && level === table.level + 1) {
      if (tag === HWPTAG_TABLE && size >= 8) table.cols = Math.min(u16(b, p + 6), MAX_TABLE_COLS);
      else if (tag === HWPTAG_LIST_HEADER) {
        const c = size >= 12 ? u16(b, p + 8) : MAX_TABLE_COLS;
        const r = size >= 12 ? u16(b, p + 10) : MAX_TABLE_ROWS;
        table.cell = table.cols && c < MAX_TABLE_COLS && r < MAX_TABLE_ROWS ? [r, c] : null;
      }
    }
    p += size;
  }
  flush();
  return out;
}

/**
 * 한글은 deflate 뒤에 8바이트 꼬리(CRC32·원래 크기, gzip 꼬리 꼴)를 붙이기도 한다.
 * 꼬리 뒤 데이터를 브라우저(Chrome)는 "trailing junk"로 던지지만 Node는 조용히 무시한다 —
 * 그래서 던짐에 기대지 않고, 마지막 8바이트를 떼고도 압축이 끝나면 꼬리로 보고 크기를 검사한다.
 * (꼬리가 없는 스트림은 8바이트를 떼면 잘린 압축이 되어 풀리지 않는다)
 */
async function inflateHwp(raw: Uint8Array): Promise<Uint8Array> {
  if (raw.length >= 8) {
    let out: Uint8Array | null = null;
    try {
      out = await inflateRaw(raw.subarray(0, raw.length - 8));
    } catch {
      // 마지막 8바이트까지 압축 데이터 → 꼬리 없음, 아래에서 통째로 푼다
    }
    if (out) {
      if (out.length !== u32(raw, raw.length - 4)) throw new Error("hwp tail size mismatch");
      return out;
    }
  }
  return inflateRaw(raw);
}

export async function hwpText(buf: Uint8Array): Promise<string> {
  const cfb = openCfb(buf);
  const header = cfb.read("FileHeader");
  if (!header) throw new Error("no FileHeader");
  const { compressed, password, distribution } = hwpHeader(header);
  if (password) throw new HwpLockedError("password");
  if (distribution) throw new HwpLockedError("distribution");
  const sections = cfb
    .list("BodyText")
    .filter((n) => /^Section\d+$/.test(n))
    .sort((a, b) => Number(a.slice(7)) - Number(b.slice(7)));
  if (sections.length === 0) throw new Error("no sections");
  const parts: string[] = [];
  for (const name of sections) {
    const raw = cfb.read(`BodyText/${name}`)!;
    parts.push(hwpRecordsText(compressed ? await inflateHwp(raw) : raw));
  }
  return tidy(parts.join("\n\n"));
}
