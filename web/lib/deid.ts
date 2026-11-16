/**
 * 브라우저 내 비식별화 + 로컬 추출.
 *
 * 원칙:
 * - 여기서 하는 일은 모두 브라우저에서 실행된다. 원본은 서버로 보내지 않는다.
 * - 완벽한 개인정보 제거를 보장하지 않는다. 자동 탐지 + 사용자 확인/추가 마스킹의 조합이다.
 * - 추출은 LLM이 아니라 키워드/패턴 휴리스틱이다(조사 에이전트 백엔드 연결 전 임시).
 *   찾지 못한 값은 추측하지 않고 비운다 → 호출부에서 '확인 필요'로 표시.
 */

export const MASK_TYPES = ["이름", "연락처", "이메일", "주민번호", "여권번호", "사업자번호", "주소", "기타"] as const;

export type MaskType = (typeof MASK_TYPES)[number];

/** 자리표시자: 자동 탐지 "[이름1]"·"[연락처2]"… 와 수동 "[가림12]" */
const PLACEHOLDER_RE = new RegExp(`\\[(?:${MASK_TYPES.join("|")}|가림)\\d+\\]`, "g");

export interface Mask {
  id: string;
  type: MaskType;
  original: string;
  placeholder: string;
  enabled: boolean;
  source: "auto" | "manual";
  count: number;
}

/** 값 자체를 찾는 패턴 (라벨 없이도 매칭) */
const VALUE_PATTERNS: { type: MaskType; re: RegExp }[] = [
  { type: "이메일", re: /[\w.+-]+@[\w-]+\.[\w.-]{2,}/g },
  { type: "주민번호", re: /\b\d{6}[-\s]?[1-4]\d{6}\b/g },
  { type: "연락처", re: /(?:\+?\d{1,3}[-\s]?)?01[016789][-\s]?\d{3,4}[-\s]?\d{4}\b/g },
  { type: "여권번호", re: /\b[A-Z]{1,2}\d{7,8}\b/g },
  // 사업자등록번호 (000-00-00000)
  { type: "사업자번호", re: /\b\d{3}-\d{2}-\d{5}\b/g },
];

/** 라벨이 붙은 값을 찾는 패턴 (예: "이름: 홍길동") — 값 그룹을 캡처 */
const LABEL_PATTERNS: { type: MaskType; re: RegExp }[] = [
  { type: "이름", re: /(?:이름|성명|신청인\s*성?명?|의뢰인|대표자|대표)\s*[:：)]\s*([^\s,.;()]{1,20})/g },
  { type: "주소", re: /(?:주소|거주지|현\s*주소|본적|사업장\s*주소|소재지)\s*[:：)]\s*([^\n;]{2,70})/g },
  { type: "연락처", re: /(?:연락처|전화|휴대폰|핸드폰|tel)\s*[:：)]\s*([0-9+][0-9\-\s]{6,20})/gi },
];

/** 주소 다음 줄을 이어 붙일 최대 길이(앞뒤 trim 후). 더 긴 줄은 본문 문장으로 본다. */
const ADDRESS_CONT_MAX_LEN = 40;
/** 주소 둘째 줄로 볼 단어. "으로" 같은 조사 오탐을 줄이려 토큰 끝(뒤가 공백·숫자·구두점·줄끝)에서만 인정한다. */
const ADDRESS_CONT_WORDS = ["번지", "아파트", "빌딩", "빌라", "오피스텔", "맨션", "타워", "로", "길", "동", "호", "층", "리", "가"];
/** 둘째 줄 판정: 숫자가 있거나 주소 단어가 토큰 끝에 있다. */
const ADDRESS_CONT_RE = new RegExp(`\\d|(?:${ADDRESS_CONT_WORDS.join("|")})(?=[\\s\\d,.)\\]]|$)`);
/** 줄 첫머리가 "라벨:" 형태(한두 단어 + 콜론)면 다음 항목이므로 주소에 붙이지 않는다. */
const LABEL_LINE_RE = /^[^\s:：]{1,12}(?:\s[^\s:：]{1,12})?\s*[:：]/;

/**
 * 주소 값이 줄끝에서 끝났고 다음 한 줄이 주소의 연속이면 그 줄의 끝 위치를, 아니면 null.
 * PDF 줄바꿈 보존 후 두 줄로 나뉜 주소의 둘째 줄이 마스킹에서 빠지던 회귀를 막는다. 최대 1줄만 붙인다.
 */
function addressContinuationEnd(text: string, valueEnd: number): number | null {
  const nl = text.slice(valueEnd).match(/^[ \t]*\r?\n/);
  if (!nl) return null;
  const start = valueEnd + nl[0].length;
  const lineEnd = text.indexOf("\n", start);
  const end = lineEnd === -1 ? text.length : lineEnd;
  const line = text.slice(start, end).trim();
  if (!line || line.length > ADDRESS_CONT_MAX_LEN) return null;
  if (LABEL_LINE_RE.test(line) || !ADDRESS_CONT_RE.test(line)) return null;
  return end;
}

function clean(s: string): string {
  return s.trim().replace(/\s+/g, " ");
}

/**
 * 텍스트에서 개인식별정보 후보를 탐지한다.
 * 같은 원문은 한 번만, 유형별로 [이름1], [이름2]… 식의 자리표시자를 붙인다.
 */
export function detectMasks(text: string): Mask[] {
  const seen = new Map<string, Mask>();
  const counters: Partial<Record<MaskType, number>> = {};
  // 라벨 패턴과 값 패턴이 같은 자리를 둘 다 잡으면 한 곳으로 센다
  const hits = new Set<string>();

  // exact: 줄바꿈 포함 원문을 그대로 둔다 — applyMasks가 원문 문자열 그대로 찾아 바꾸므로 공백을 정규화하면 못 찾는다
  function add(type: MaskType, raw: string, start: number, source: "auto", exact = false) {
    const original = exact ? raw.trim() : clean(raw);
    if (original.length < 2) return;
    const key = `${type}::${original}`;
    const hit = `${key}@${start}`;
    if (hits.has(hit)) return;
    hits.add(hit);
    const existing = seen.get(key);
    if (existing) {
      existing.count += 1;
      return;
    }
    counters[type] = (counters[type] ?? 0) + 1;
    seen.set(key, {
      id: key,
      type,
      original,
      placeholder: `[${type}${counters[type]}]`,
      enabled: true,
      source,
      count: 1,
    });
  }

  for (const { type, re } of LABEL_PATTERNS) {
    for (const m of text.matchAll(re)) {
      if (!m[1]) continue;
      const valueEnd = m.index + m[0].length;
      const valueStart = valueEnd - m[1].length;
      const contEnd = type === "주소" ? addressContinuationEnd(text, valueEnd) : null;
      if (contEnd === null) add(type, m[1], valueStart, "auto");
      else add(type, text.slice(valueStart, contEnd), valueStart, "auto", true);
    }
  }
  for (const { type, re } of VALUE_PATTERNS) {
    for (const m of text.matchAll(re)) add(type, m[0], m.index, "auto");
  }

  return [...seen.values()];
}

/** 사용자가 직접 지정한 마스킹 항목 */
export function makeManualMask(term: string, text: string): Mask | null {
  const original = clean(term);
  if (original.length < 1) return null;
  const count = text.split(original).length - 1;
  return {
    id: `수동::${original}`,
    type: "기타",
    original,
    placeholder: `[가림${Math.floor(Math.random() * 90 + 10)}]`,
    enabled: true,
    source: "manual",
    count: Math.max(count, 0),
  };
}

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 활성화된 마스킹을 적용한다. 긴 원문을 먼저 치환해 부분 겹침을 피한다. */
export function applyMasks(text: string, masks: Mask[]): string {
  const active = masks
    .filter((m) => m.enabled && m.original)
    .sort((a, b) => b.original.length - a.original.length);
  let out = text;
  for (const m of active) {
    out = out.replace(new RegExp(escapeRe(m.original), "g"), m.placeholder);
  }
  return out;
}

/**
 * 외부로 나가는 문자열의 마스킹본을 만든다. 화면에 보여 줄 원문은 건드리지 않는다.
 *
 * 외부 전송(서버·AI)·ZIP에 들어가는 문자열은 반드시 이 함수를 거친다.
 *
 * - 문서에서 만든 마스킹(docMasks)을 재사용하고, 답변에서 새로 찾은 항목도 함께 가린다.
 * - 비식별 화면에서 사용자가 해제한 항목은 해제된 그대로 둔다(해제 = 사용자 확정).
 * - 새 항목의 번호는 같은 유형의 기존 번호 다음부터 매긴다. 번호가 겹치지 않고, 같은 값은 같은 자리표시자가 된다.
 * - 한계: 라벨 없는 이름·사건번호는 찾지 못한다(detectMasks와 같음).
 */
export function maskOutbound(texts: readonly string[], docMasks: readonly Mask[]): string[] {
  const all: Mask[] = [...docMasks];
  for (const text of texts) {
    for (const found of detectMasks(text)) {
      if (all.some((m) => m.id === found.id)) continue;
      const next = all.filter((m) => m.type === found.type).length + 1;
      all.push({ ...found, placeholder: `[${found.type}${next}]` });
    }
  }
  return texts.map((t) => applyMasks(t, all));
}

/**
 * 자리표시자를 뺀 뒤에도 개인정보 후보가 남아 있는지 본다 — 서버 이중 방어용.
 * 자리표시자는 ";"로 바꾼다. ";"는 라벨 패턴의 값 자리에 올 수 없는 문자라
 * "이름: [이름1] 연락처" 같은 글에서 다음 낱말을 이름으로 잘못 잡지 않는다.
 */
export function hasUnmaskedPii(text: string): boolean {
  return detectMasks(text.replace(PLACEHOLDER_RE, ";")).length > 0;
}

// ── 로컬 추출 (휴리스틱 — 조사 에이전트 백엔드 연결 전 임시) ──────────────

export interface EventItem {
  when: string | null;
  what: string;
}
export interface RiskItem {
  risk: string;
  actor: string | null;
}
export interface Extracted {
  country: string | null;
  region: string | null;
  events: EventItem[];
  risks: RiskItem[];
  issues: string[]; // AI(휴리스틱)가 제안한 조사 쟁점 후보 — 추출값과 구분
  needsConfirm: string[];
}

/** COI 조사에서 자주 등장하는 국가 (한국어 표기). 매칭은 '맥락 유지' 대상. */
const COUNTRIES = [
  "가나", "카메룬", "방글라데시", "나이지리아", "에티오피아", "이집트", "우간다",
  "콩고", "수단", "소말리아", "파키스탄", "아프가니스탄", "이란", "이라크", "시리아",
  "예멘", "미얀마", "네팔", "스리랑카", "인도", "중국", "러시아", "우즈베키스탄",
  "카자흐스탄", "튀르키예", "터키", "라이베리아", "시에라리온", "코트디부아르",
  "기니", "말리", "짐바브웨", "르완다", "부룬디", "앙골라",
];

const RISK_KEYWORDS: { risk: string; words: string[] }[] = [
  { risk: "체포·구금", words: ["체포", "구금", "연행", "구속", "수감", "억류"] },
  { risk: "고문·가혹행위", words: ["고문", "폭행", "구타", "가혹"] },
  { risk: "박해·협박", words: ["박해", "협박", "위협", "살해", "살인", "암살"] },
  { risk: "기소·처벌", words: ["기소", "수배", "처벌", "유죄", "사형"] },
  { risk: "성적 박해·젠더", words: ["성폭력", "강간", "할례", "강제결혼", "명예살인"] },
  { risk: "종교·개종", words: ["개종", "배교", "신성모독", "종교"] },
  { risk: "정치활동", words: ["야당", "시위", "정치활동", "반정부", "운동권"] },
];

const ACTOR_KEYWORDS = ["경찰", "군", "정부", "정보기관", "민병대", "무장단체", "부족", "가족", "집단"];

/** 라벨된 값 우선, 없으면 본문에서 탐지 */
function firstLabel(text: string, labels: string[]): string | null {
  for (const l of labels) {
    const m = text.match(new RegExp(`${l}\\s*[:：)]\\s*([^\\n,;]{1,30})`));
    if (m && m[1]) return clean(m[1]);
  }
  return null;
}

export function extract(text: string): Extracted {
  const country =
    COUNTRIES.find((c) => text.includes(c)) ??
    firstLabel(text, ["출신국", "국적", "출신 국가"]);
  const region = firstLabel(text, ["출신지", "출신 지역", "거주 지역", "지역"]);

  // 사건·시기: 연도(2019년 / 2019.3 / 2019-03)가 든 문장 조각.
  // 줄바꿈·문장부호로 끊어, 라벨 헤더 줄이 본문과 뭉치지 않게 한다.
  const events: EventItem[] = [];
  const sentences = text
    .split(/[\n.。!?]+/)
    .map((s) => clean(s))
    .filter((s) => s.length > 6);
  for (const s of sentences) {
    // 라벨 줄(이름:/출신국: …)은 사건 문장이 아니므로 건너뛴다
    if (/^(?:이름|성명|출신국|국적|출신지|주소|거주지|연락처|전화|이메일|여권|본적)\s*[:：]/.test(s)) continue;
    const ym = s.match(/((?:19|20)\d{2})\s*[년.\-/]?\s*(\d{1,2})?\s*월?/);
    if (ym) {
      const when = ym[2] ? `${ym[1]}년 ${ym[2]}월` : `${ym[1]}년`;
      events.push({ when, what: s.slice(0, 90) });
      if (events.length >= 5) break;
    }
  }

  // 위험 유형 + (근처) 행위자
  const risks: RiskItem[] = [];
  for (const { risk, words } of RISK_KEYWORDS) {
    const hit = words.find((w) => text.includes(w));
    if (!hit) continue;
    const idx = text.indexOf(hit);
    const around = text.slice(Math.max(0, idx - 40), idx + 40);
    const actor = ACTOR_KEYWORDS.find((a) => around.includes(a)) ?? null;
    risks.push({ risk, actor });
  }

  // AI(휴리스틱) 제안 쟁점 — 추출값에서 파생. 명확히 '제안'으로 표시해 쓰는 곳에서 구분.
  const issues: string[] = [];
  const where = country ?? "출신국";
  for (const r of risks) {
    issues.push(`${where}의 ${r.risk} 실태${r.actor ? ` (${r.actor}에 의한)` : ""}`);
  }
  if (text.match(/보호|신고|도움/) && !issues.some((i) => i.includes("보호"))) {
    issues.push(`${where} 당국의 보호 실태 및 실효성`);
  }
  if (text.match(/귀국|송환|강제송환/)) {
    issues.push(`귀국 시 공항·당국 심문 등 재박해 위험`);
  }

  const needsConfirm: string[] = [];
  if (!country) needsConfirm.push("출신 국가");
  if (!region) needsConfirm.push("출신 지역(도·주 단위)");
  if (events.length === 0) needsConfirm.push("주요 사건과 시기");
  if (risks.length === 0) needsConfirm.push("주장하는 위험과 행위자");

  return { country, region, events, risks, issues, needsConfirm: [...new Set(needsConfirm)] };
}

// ── 파일 읽기 (PDF 텍스트를 브라우저 안에서 추출) ──────────────────────────
//
// 원칙: 추출·비식별화는 모두 브라우저에서 한다. pdf.js 워커도 앱에 번들해
// 로컬에서 실행하므로, PDF 원본 바이트는 어떤 서버로도 나가지 않는다.
// 글자가 없는 스캔(이미지) PDF는 읽을 수 없으므로 자동 전송하지 않고 안내만 한다.

/** 다음 항목의 y가 글자 높이의 이 배수보다 많이 움직이면 다른 줄로 보고 줄바꿈한다. */
const LINE_BREAK_Y_RATIO = 0.5;
/** 같은 줄에서 항목 사이 가로 간격이 글자 높이의 이 배수 이하면 한 단어(글자 쪼개짐)로 보고 붙인다. */
const JOIN_GAP_RATIO = 0.2;

/** pdf.js getTextContent()의 항목 중 필요한 필드만 (TextMarkedContent는 str이 없어 건너뛴다) */
type PdfTextItem =
  | { str: string; transform: number[]; width: number; hasEOL: boolean }
  | { type: string };

/**
 * 한 페이지의 텍스트 항목을 위치 기준으로 잇는다.
 * 글자 단위로 쪼개진 PDF("홍","길","동")도 단어로 붙이고, 줄이 바뀌면 \n을 넣는다.
 * 회전·세로쓰기 항목은 가로 간격을 잴 수 없으므로 기존처럼 공백으로 잇는다.
 */
export function joinTextItems(items: readonly PdfTextItem[]): string {
  return joinTextItemsWithSpans(items).text;
}

/** joinTextItems와 같은 텍스트 + 항목마다 그 텍스트에서 차지하는 [시작, 끝) 위치(이어 붙이지 않은 항목은 null). */
export function joinTextItemsWithSpans(items: readonly PdfTextItem[]): { text: string; spans: ([number, number] | null)[] } {
  let out = "";
  const spans: ([number, number] | null)[] = [];
  let prev: { transform: number[]; width: number } | null = null;
  let eol = false;
  for (const it of items) {
    if (!("str" in it)) {
      spans.push(null);
      continue;
    }
    // 빈 항목은 대개 줄끝 표시뿐이고 위치값이 실제 글자와 달라 간격 계산에 쓰지 않는다
    if (!it.str) {
      spans.push(null);
      eol ||= it.hasEOL;
      continue;
    }
    if (prev) {
      const [a, b, c, d, x, y] = it.transform;
      const [pa, pb, pc, pd, px, py] = prev.transform;
      // 회전·세로쓰기·뒤집힌 글자: 가로 간격이 의미 없으므로 공백
      const rotated = b !== 0 || c !== 0 || pb !== 0 || pc !== 0 || a <= 0 || pa <= 0;
      const h = Math.max(Math.abs(d), Math.abs(pd));
      if (rotated) out += " ";
      else if (eol) out += "\n";
      else if (Math.abs(y - py) > LINE_BREAK_Y_RATIO * h) out += "\n";
      else if (x - (px + prev.width) > JOIN_GAP_RATIO * h) out += " ";
    }
    const start = out.length;
    out += it.str;
    spans.push([start, out.length]);
    prev = it;
    eol = it.hasEOL;
  }
  return { text: out, spans };
}

export interface ReadResult {
  supported: boolean;
  text: string;
  reason?: string;
}

function isPdf(file: File): boolean {
  return (
    file.type === "application/pdf" ||
    (file.name.split(".").pop() ?? "").toLowerCase() === "pdf"
  );
}

async function readPdfText(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<ReadResult> {
  try {
    const pdfjs = await import("pdfjs-dist");
    // 워커를 앱에 번들해 로컬 실행 (CDN·서버로 데이터가 나가지 않음)
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.min.mjs",
      import.meta.url,
    ).toString();

    const data = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data }).promise;
    let out = "";
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      onProgress?.(Math.round((p / doc.numPages) * 100));
      const line = joinTextItems(content.items)
        .replace(/[ \t]+/g, " ")
        .trim();
      if (line) out += line + "\n\n";
    }
    await doc.destroy();

    if (!out.trim()) {
      return {
        supported: false,
        text: "",
        reason:
          "이 PDF에서 글자를 찾지 못했어요. 스캔·사진으로 된 PDF일 수 있어요. " +
          "비식별화는 브라우저 안에서만 하므로 원본을 서버로 자동 전송하지 않습니다. " +
          "글자가 선택되는(복사되는) PDF로 다시 올려 주세요.",
      };
    }
    return { supported: true, text: out };
  } catch (err) {
    // 원인 파악용: 실제 오류를 브라우저 콘솔에 남긴다 (파일 이름·내용은 남기지 않음 — 개인정보가 있을 수 있음)
    console.warn("[readPdfText] PDF 읽기 실패:", err);
    return {
      supported: false,
      text: "",
      reason: "PDF를 읽는 중 문제가 생겼어요. 다른 PDF를 올리거나 내용을 붙여넣어 주세요.",
    };
  }
}

export async function readFileText(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<ReadResult> {
  if (isPdf(file)) return readPdfText(file, onProgress);
  return {
    supported: false,
    text: "",
    reason: "지금은 PDF 파일만 받아요. PDF로 저장해 올려 주세요.",
  };
}
