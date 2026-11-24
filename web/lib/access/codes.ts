/** 접근 코드: "COI" + 무작위 9자. 헷갈리는 0/O/1/I를 뺀 32자를 써서 45비트다. */
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_PREFIX = "COI";
export const CODE_LENGTH = 12;

/** 운영자 브라우저에서 만든다. 2^32가 32의 배수라 나머지 연산에 치우침이 없다 */
export function generateCode(): string {
  const buf = new Uint32Array(CODE_LENGTH - CODE_PREFIX.length);
  crypto.getRandomValues(buf);
  return CODE_PREFIX + Array.from(buf, (n) => CODE_CHARS[n % CODE_CHARS.length]).join("");
}

/** 붙여넣은 코드에서 공백·줄표를 빼고 대문자로 */
export function normalizeCode(input: string): string {
  return input.replace(/[\s-]/g, "").toUpperCase();
}

export function isCodeShape(code: string): boolean {
  return new RegExp(`^[A-Z0-9]{${CODE_LENGTH}}$`).test(code);
}

/** 전달용 링크 — 받은 사람이 열면 코드가 채워진 입장 화면이 뜬다 */
export function accessLink(origin: string, orgSlug: string, code: string): string {
  return `${origin}/?org=${encodeURIComponent(orgSlug)}&code=${encodeURIComponent(code)}`;
}

export interface AccessOrg {
  id: string;
  slug: string;
  name: string;
}

export interface Access {
  isOperator: boolean;
  org: AccessOrg | null;
}

function parseOrg(v: unknown): AccessOrg | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  return typeof o.id === "string" && typeof o.slug === "string" && typeof o.name === "string"
    ? { id: o.id, slug: o.slug, name: o.name }
    : null;
}

/** current_access() 응답 해석. 형식이 다르면 권한 없음으로 본다 */
export function parseAccess(v: unknown): Access {
  if (typeof v !== "object" || v === null) return { isOperator: false, org: null };
  const o = v as Record<string, unknown>;
  return { isOperator: o.isOperator === true, org: parseOrg(o.org) };
}

export { parseOrg };
