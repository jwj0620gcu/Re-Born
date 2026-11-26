import { describe, expect, it } from "vitest";
import { hwpHeader, hwpRecordsText, openCfb } from "@/lib/docText";
import { DOC_EMPTY, DOC_UNREADABLE, DOC_WRONG_FORMAT, HWP_DISTRIBUTION, HWP_PASSWORD, readFileText } from "@/lib/deid";

const SS = 512;
const FREE = 0xffffffff;
const EOC = 0xfffffffe;

const cat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const u32le = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};
/** 문자열·제어 코드 배열 → UTF-16LE */
const utf16 = (...xs: (string | number)[]) => {
  const units = xs.flatMap((x) => (typeof x === "number" ? [x] : [...x].map((c) => c.charCodeAt(0))));
  const b = new Uint8Array(units.length * 2);
  units.forEach((u, i) => new DataView(b.buffer).setUint16(i * 2, u, true));
  return b;
};
/** 레코드 헤더 + 데이터. 4095바이트 이상이면 크기 0xFFF + 4바이트 크기 */
const rec = (tag: number, data: Uint8Array, level = 0) => {
  const long = data.length >= 0xfff;
  const head = u32le((tag | (level << 10) | ((long ? 0xfff : data.length) << 20)) >>> 0);
  return cat([head, long ? u32le(data.length) : new Uint8Array(0), data]);
};
const PARA_TEXT = 67;
/** 인라인·확장 제어(8글자 폭): 코드 + 6글자 정보 + 같은 코드 */
const ctrl = (c: number) => [c, 0x6c62, 0x7420, 0, 0, 0, 0, c];

const fileHeader = (prop: number) => {
  const h = new Uint8Array(256);
  h.set(new TextEncoder().encode("HWP Document File"));
  h.set(u32le(0x05000300), 32);
  h.set(u32le(prop), 36);
  return h;
};

/** 최소 CFB: FAT 1섹터, 4096바이트 미만 스트림은 미니 스트림에, 이상은 일반 섹터에 둔다 */
function buildHwp(header: Uint8Array, sections: Uint8Array[]): Uint8Array {
  const sectors: Uint8Array[] = [new Uint8Array(SS)];
  const fat = [0xfffffffd]; // 0번 섹터 = FAT 자신
  const alloc = (data: Uint8Array) => {
    const n = Math.max(1, Math.ceil(data.length / SS));
    const start = sectors.length;
    for (let i = 0; i < n; i++) {
      const s = new Uint8Array(SS);
      s.set(data.subarray(i * SS, (i + 1) * SS));
      sectors.push(s);
      fat.push(i === n - 1 ? EOC : start + i + 1);
    }
    return start;
  };
  const miniParts: Uint8Array[] = [];
  const miniFat: number[] = [];
  const place = (data: Uint8Array) => {
    if (data.length >= 4096) return alloc(data);
    const n = Math.max(1, Math.ceil(data.length / 64));
    const start = miniFat.length;
    const padded = new Uint8Array(n * 64);
    padded.set(data);
    miniParts.push(padded);
    for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? EOC : start + i + 1);
    return start;
  };
  const streams = [header, ...sections].map((d) => ({ start: place(d), size: d.length }));
  const mini = cat(miniParts);
  const miniStart = alloc(mini);
  const miniFatStart = alloc(cat(miniFat.map(u32le)));

  const entry = (name: string, type: number, right: number, child: number, start: number, size: number) => {
    const e = new Uint8Array(128);
    e.set(utf16(name));
    const v = new DataView(e.buffer);
    v.setUint16(0x40, (name.length + 1) * 2, true);
    e[0x42] = type;
    v.setUint32(0x44, FREE, true);
    v.setUint32(0x48, right, true);
    v.setUint32(0x4c, child, true);
    v.setUint32(0x74, start, true);
    v.setUint32(0x78, size, true);
    return e;
  };
  const dirs = [
    entry("Root Entry", 5, FREE, 1, miniStart, mini.length),
    entry("FileHeader", 2, 2, FREE, streams[0].start, streams[0].size),
    entry("BodyText", 1, FREE, 3, 0, 0),
    ...sections.map((_, i) =>
      entry(`Section${i}`, 2, i + 1 < sections.length ? 4 + i : FREE, FREE, streams[i + 1].start, streams[i + 1].size),
    ),
  ];
  const dirStart = alloc(cat(dirs));

  const fatSec = new Uint8Array(SS).fill(0xff);
  fat.forEach((n, i) => fatSec.set(u32le(n), i * 4));
  sectors[0] = fatSec;
  const h = new Uint8Array(SS).fill(0xff, 0x4c);
  h.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const v = new DataView(h.buffer);
  v.setUint16(0x1a, 3, true);
  v.setUint16(0x1c, 0xfffe, true);
  v.setUint16(0x1e, 9, true);
  v.setUint16(0x20, 6, true);
  v.setUint32(0x2c, 1, true);
  v.setUint32(0x30, dirStart, true);
  v.setUint32(0x38, 4096, true);
  v.setUint32(0x3c, miniFatStart, true);
  v.setUint32(0x40, 1, true);
  v.setUint32(0x44, EOC, true);
  v.setUint32(0x48, 0, true);
  v.setUint32(0x4c, 0, true);
  return cat([h, ...sectors]);
}

const deflate = async (b: Uint8Array) =>
  new Uint8Array(await new Response(new Blob([b as BlobPart]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
const file = (data: Uint8Array) => new File([data as BlobPart], "a.hwp");

// 본문: 탭(인라인 제어)·표(확장 제어) 뒤 셀 문단(레벨 2)·줄바꿈, 4095바이트 넘는 다른 레코드(긴 크기 헤더)
const SECTION0 = cat([
  rec(66, new Uint8Array(22)),
  rec(PARA_TEXT, utf16("가나", ...ctrl(9), "다", ...ctrl(11), 13)),
  rec(PARA_TEXT, utf16("셀", 10, "둘째 줄", 13), 2),
  rec(80, new Uint8Array(5000)),
  rec(PARA_TEXT, utf16("끝", 30, "말", 13)),
]);
const SECTION1 = rec(PARA_TEXT, utf16("다음 구역", 13));

describe("hwp 레코드 해석", () => {
  it("PARA_TEXT 글자만, 제어 문자 처리, 긴 크기 헤더 건너뛰기", () => {
    expect(hwpRecordsText(SECTION0)).toBe("가나\t다\n셀\n둘째 줄\n끝 말\n");
  });
  it("잘린 레코드는 던진다", () => {
    expect(() => hwpRecordsText(SECTION0.subarray(0, SECTION0.length - 3))).toThrow();
  });
});

describe("FileHeader 속성", () => {
  it("압축·암호·배포용 비트", () => {
    expect(hwpHeader(fileHeader(1))).toEqual({ compressed: true, password: false, distribution: false });
    expect(hwpHeader(fileHeader(2))).toEqual({ compressed: false, password: true, distribution: false });
    expect(hwpHeader(fileHeader(5))).toEqual({ compressed: true, password: false, distribution: true });
  });
  it("서명이 다르면 던진다", () => {
    expect(() => hwpHeader(new Uint8Array(256))).toThrow();
  });
});

describe("hwp 글자 추출", () => {
  it("비압축: 일반 섹터 + 미니 스트림, 구역 순서대로", async () => {
    expect(await readFileText(file(buildHwp(fileHeader(0), [SECTION0, SECTION1])))).toEqual({
      supported: true,
      text: "가나\t다\n셀\n둘째 줄\n끝 말\n\n다음 구역",
    });
  });
  it("압축(deflate-raw)", async () => {
    const hwp = buildHwp(fileHeader(1), [await deflate(SECTION0)]);
    expect((await readFileText(file(hwp))).text).toBe("가나\t다\n셀\n둘째 줄\n끝 말");
  });
  it("압축 뒤 8바이트 꼬리(CRC32·원래 크기) — 실제 한글 저장 파일", async () => {
    const tail = cat([u32le(0x3f8cf054), u32le(SECTION0.length)]);
    const hwp = buildHwp(fileHeader(1), [cat([await deflate(SECTION0), tail])]);
    expect((await readFileText(file(hwp))).text).toBe("가나\t다\n셀\n둘째 줄\n끝 말");
  });
  it("꼬리 크기가 안 맞으면 읽지 못함", async () => {
    const hwp = buildHwp(fileHeader(1), [cat([await deflate(SECTION0), u32le(0), u32le(1)])]);
    expect((await readFileText(file(hwp))).reason).toBe(DOC_UNREADABLE);
  });
  it("암호 문서", async () => {
    expect((await readFileText(file(buildHwp(fileHeader(3), [SECTION1])))).reason).toBe(HWP_PASSWORD);
  });
  it("배포용 문서", async () => {
    expect((await readFileText(file(buildHwp(fileHeader(4), [SECTION1])))).reason).toBe(HWP_DISTRIBUTION);
  });
});

describe("읽지 못하는 hwp", () => {
  const fail = (reason: string) => ({ supported: false, text: "", reason });
  it("CFB가 아님 → 확장자와 형식이 다름", async () => {
    expect(await readFileText(file(new Uint8Array(1024)))).toEqual(fail(DOC_WRONG_FORMAT));
  });
  it("잘린 파일 → 깨짐", async () => {
    const hwp = buildHwp(fileHeader(0), [SECTION0]);
    expect(await readFileText(file(hwp.subarray(0, 2048)))).toEqual(fail(DOC_UNREADABLE));
  });
  it("글자 0자 → 글자 없음", async () => {
    expect(await readFileText(file(buildHwp(fileHeader(0), [rec(66, new Uint8Array(22))])))).toEqual(fail(DOC_EMPTY));
  });
  it("순환 FAT 사슬에서 멈춘다", () => {
    const hwp = buildHwp(fileHeader(0), [SECTION0]);
    hwp.set(u32le(1), SS + 4); // FAT 1번 칸이 자기 자신을 가리키게
    expect(() => openCfb(hwp).read("BodyText/Section0")).toThrow();
  });
});

describe("hwp 표를 행 단위로 읽기 (#79)", () => {
  const u16le = (...ns: number[]) => {
    const b = new Uint8Array(ns.length * 2);
    ns.forEach((n, i) => new DataView(b.buffer).setUint16(i * 2, n, true));
    return b;
  };
  // 표 컨트롤(레벨 1) → TABLE(레벨 2: 속성 4바이트, 행 수, 열 수) → 칸마다 LIST_HEADER(레벨 2: 8바이트 뒤 열·행 주소) + 칸 문단(레벨 3)
  const tblCtrl = rec(71, cat([u32le(0x74626c20), new Uint8Array(40)]), 1);
  const table = (rows: number, cols: number) => rec(77, cat([u32le(0), u16le(rows, cols), new Uint8Array(10)]), 2);
  const cellHead = (col: number, row: number) => rec(72, cat([new Uint8Array(8), u16le(col, row, 1, 1), new Uint8Array(31)]), 2);
  const cellText = (s: string) => rec(PARA_TEXT, utf16(s, 13), 3);
  const SECTION = cat([
    rec(PARA_TEXT, utf16("앞", ...ctrl(11), 13)),
    tblCtrl,
    table(2, 3),
    cellHead(0, 0), cellText("관계"),
    cellHead(1, 0), cellText("성명"),
    cellHead(2, 0), cellText("주소"),
    cellHead(0, 1), cellText("배우자"),
    // (1,1)은 병합으로 빠짐
    cellHead(2, 1), cellText("줄1"), cellText("줄2"),
    rec(PARA_TEXT, utf16("뒤", 13)),
  ]);
  it("칸 주소대로 행마다 ' | '로 잇고, 빠진 칸은 빈 칸, 칸 안 문단은 공백, 표 앞뒤 빈 줄", async () => {
    expect((await readFileText(file(buildHwp(fileHeader(0), [SECTION])))).text).toBe("앞\n\n관계 | 성명 | 주소\n배우자 |  | 줄1 줄2\n\n뒤");
  });
  it("TABLE 레코드 전의 목록(캡션)·범위 밖 주소 글자는 버리지 않고 일반 줄로", () => {
    const s = cat([tblCtrl, cellHead(0, 0), cellText("캡션"), table(1, 1), cellHead(0, 9999), cellText("밖"), cellHead(0, 0), cellText("칸")]);
    expect(hwpRecordsText(s)).toBe("캡션\n밖\n\n칸\n\n");
  });
});
