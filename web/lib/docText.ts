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

/**
 * 문단 태그(`p`)가 닫힐 때마다 줄바꿈, 글자 태그(`t`) 안의 글자만 모은다. tab·br 태그는 \t·\n.
 * DOMParser는 테스트(node)에 없어 태그 단위 정규식으로 훑는다 — 문서 XML은 생성기가 만든 정형 XML이다.
 */
function xmlText(xml: string, pfx: string, tabTags: string[], brTags: string[]): string {
  let out = "";
  let inText = false;
  for (const [tok] of xml.matchAll(/<[^>]*>|[^<]+/g)) {
    if (tok[0] !== "<") {
      if (inText) out += decodeEntities(tok);
      continue;
    }
    const m = /^<(\/?)([\w.-]+:[\w.-]+)[^>]*?(\/?)>$/.exec(tok);
    if (!m) continue;
    const [, close, name, self] = m;
    if (name === `${pfx}:t`) inText = !close && !self;
    else if (name === `${pfx}:p` && (close || self)) out += "\n";
    else if (!close && tabTags.includes(name)) out += "\t";
    else if (!close && brTags.includes(name)) out += "\n";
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
