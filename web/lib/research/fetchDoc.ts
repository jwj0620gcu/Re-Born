import type { CatalogueMetadata } from "./publication";
/**
 * ⑥ 수집: 원문 바이트를 받아 SHA-256으로 봉인한다. (서버 전용)
 *
 * URL은 웹 검색·모델이 준 값이므로 신뢰하지 않는다 → SSRF 방어:
 *   - http/https, 기본 포트만
 *   - DNS로 푼 모든 주소가 공인 주소여야 한다(사설·루프백·링크로컬·메타데이터 주소 차단)
 *   - 리다이렉트는 직접 따라가며 매 단계 다시 검사한다
 *   shortcut: DNS 확인과 실제 연결 사이에 주소가 바뀌는 DNS 리바인딩은 막지 못한다. 배포 시 송신 프록시/방화벽으로 사설 대역을 막는다.
 * 접근 통제는 깨지 않는다: 로그인·페이월·CAPTCHA·봇 차단 화면이면 우회하지 않고 실패로 기록한다(PRD §5-3).
 */
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import robotsParser from "robots-parser";
import { CHALLENGE } from "./extract";
import type { ScopedOfficialCopy } from "./officialCopies";
import type { CollectionMethod, DocKind } from "./types";

export const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const MAX_BYTES = 30 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 5;
const COI_CRAWLER = "ReBorn-COI/1.0";

export type FetchResult =
  | { ok: true; url: string; finalUrl: string; kind: DocKind; bytes: Uint8Array; sha256: string; accessedAt: string; collectionMethod?: CollectionMethod; publicCopy?: boolean; cataloguePublished?: string; cataloguePublisher?: string; lookupCatalogue?: (signal: AbortSignal) => Promise<CatalogueMetadata | null>; scopedCopy?: ScopedOfficialCopy }
  | { ok: false; url: string; reason: string };

/** IPv4/IPv6 주소가 공인 주소인지 */
export function isPublicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 169 && b === 254) return false; // 링크로컬·클라우드 메타데이터
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
    if (a === 192 && b === 0) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a >= 224) return false; // 멀티캐스트·예약
    return true;
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === "::1" || s === "::") return false;
    if (s.startsWith("fc") || s.startsWith("fd")) return false; // ULA
    if (s.startsWith("fe8") || s.startsWith("fe9") || s.startsWith("fea") || s.startsWith("feb")) return false; // 링크로컬
    if (s.startsWith("ff")) return false;
    const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]);
    return true;
  }
  return false;
}

/** URL 형식 검사 (DNS 전). 실패 사유를 돌려준다. */
export function urlProblem(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "URL 형식 아님";
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "http(s)만 허용";
  if (u.username || u.password) return "URL에 계정 정보 포함";
  if (u.port && u.port !== "80" && u.port !== "443") return "기본 포트만 허용";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return "내부 주소";
  if (isIP(host) && !isPublicAddress(host)) return "내부 주소";
  return null;
}

export type Resolver = (host: string) => Promise<string[]>;
const defaultResolver: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((r) => r.address);

async function assertPublic(raw: string, resolve: Resolver): Promise<string | null> {
  const problem = urlProblem(raw);
  if (problem) return problem;
  const host = new URL(raw).hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return null;
  let addrs: string[];
  try {
    addrs = await resolve(host);
  } catch {
    return "DNS 실패";
  }
  if (addrs.length === 0 || !addrs.every(isPublicAddress)) return "내부 주소로 풀림";
  return null;
}

/** 본문을 MAX_BYTES까지만 읽는다 */
export async function readCapped(res: Response, maxBytes = MAX_BYTES): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function detectKind(bytes: Uint8Array, contentType: string): DocKind | null {
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 5));
  if (head === "%PDF-" || /application\/pdf/i.test(contentType)) return head === "%PDF-" ? "pdf" : null;
  if (/text\/html|application\/xhtml/i.test(contentType)) return "html";
  // content-type이 없거나 틀린 서버: 앞부분이 HTML처럼 보이면 HTML
  const start = new TextDecoder("utf-8", { fatal: false }).decode(bytes.slice(0, 2048)).trimStart().toLowerCase();
  if (start.startsWith("<!doctype html") || start.startsWith("<html")) return "html";
  return null;
}

/** 쿼리스트링·해시를 뗀 URL (형식이 틀리면 그대로 — urlProblem이 거른다) */
export function stripQuery(raw: string): string {
  try {
    const u = new URL(raw);
    u.search = "";
    u.hash = "";
    return u.toString();
  } catch {
    return raw;
  }
}

async function checkRobots(url: string, doFetch: typeof fetch, signal: AbortSignal): Promise<string | null> {
  const robotsUrl = new URL("/robots.txt", url);
  let location = robotsUrl;
  try {
    for (let hop = 0; hop < 3; hop++) {
      const res = await doFetch(location.href, {
        redirect: "manual", signal, cache: "no-store", headers: { "User-Agent": COI_CRAWLER },
      });
      if (res.status >= 300 && res.status < 400) {
        const next = res.headers.get("location");
        if (!next) return "robots_redirect";
        location = new URL(next, location);
        if (location.origin !== robotsUrl.origin || location.username || location.password) return "robots_redirect";
        continue;
      }
      if (res.headers.has("cf-mitigated")) return "robots_challenge";
      if (res.status === 404 || res.status === 410) {
        await delay(2000, undefined, { signal });
        return null;
      }
      if (res.status !== 200) return `robots_http_${res.status}`;
      if (!/^text\/plain(?:;|$)/i.test(res.headers.get("content-type") ?? "")) return "robots_invalid";
      const body = await readCapped(res, 512_000);
      if (!body) return "robots_invalid";
      const text = new TextDecoder().decode(body);
      if (/^\s*</.test(text)) return "robots_invalid";
      const rules = robotsParser(robotsUrl.href, text);
      if (rules.isAllowed(url, COI_CRAWLER) !== true) return "robots_denied";
      const seconds = Math.max(2, rules.getCrawlDelay(COI_CRAWLER) ?? 0);
      if (seconds > 5) return "robots_delay";
      await delay(seconds * 1000, undefined, { signal });
      return null;
    }
  } catch {
    return "robots_unavailable";
  }
  return "robots_redirect";
}

/**
 * verified=false(검색 출처에 없던, 모델이 정한 URL)면 쿼리·해시를 떼고 요청한다 — 모델이 URL에 실은 값을 외부로 보내지 않는다.
 * 기본값은 검증됨: 기존 호출자는 동작이 그대로다. 서버가 준 리다이렉트 주소는 손대지 않는다.
 */
export async function fetchDocument(
  url: string,
  opts: { resolve?: Resolver; fetchImpl?: typeof fetch; verified?: boolean; respectRobots?: boolean; signal?: AbortSignal } = {},
): Promise<FetchResult> {
  const resolve = opts.resolve ?? defaultResolver;
  const doFetch = opts.fetchImpl ?? fetch;
  let current = opts.verified === false ? stripQuery(url) : url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const problem = await assertPublic(current, resolve);
    if (problem) return { ok: false, url, reason: `접근 차단(${problem})` };
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    if (opts.respectRobots) {
      const reason = await checkRobots(current, doFetch, signal);
      if (reason) return { ok: false, url, reason };
    }
    let res: Response;
    try {
      res = await doFetch(current, {
        redirect: "manual",
        headers: {
          "User-Agent": opts.respectRobots ? COI_CRAWLER : USER_AGENT,
          Accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5",
          "Accept-Language": "en-US,en;q=0.9",
        },
        signal,
        cache: "no-store",
      });
    } catch (e) {
      const name = e instanceof Error ? e.name : "";
      return { ok: false, url, reason: name === "TimeoutError" ? "시간 초과" : "연결 실패" };
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return { ok: false, url, reason: `HTTP ${res.status} (이동 주소 없음)` };
      current = new URL(loc, current).toString();
      continue;
    }
    if (res.status === 401 || res.status === 402 || res.status === 407) {
      return { ok: false, url, reason: `HTTP ${res.status} 로그인·결제 필요 — 우회하지 않음` };
    }
    if (!res.ok) return { ok: false, url, reason: `HTTP ${res.status}` };
    let bytes: Uint8Array | null;
    try {
      bytes = await readCapped(res);
    } catch {
      return { ok: false, url, reason: "본문을 받는 중 연결이 끊김" };
    }
    if (!bytes) return { ok: false, url, reason: `파일이 너무 큼(${MAX_BYTES / 1024 / 1024}MB 초과)` };
    const kind = detectKind(bytes, res.headers.get("content-type") ?? "");
    if (!kind) return { ok: false, url, reason: `지원하지 않는 형식(${res.headers.get("content-type") ?? "알 수 없음"})` };
    if (kind === "html" && bytes.byteLength < 200_000) {
      const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.slice(0, 20_000));
      if (CHALLENGE.test(head)) return { ok: false, url, reason: "사람 확인·봇 차단 화면 — 우회하지 않음" };
    }
    return { ok: true, url, finalUrl: current, kind, bytes, sha256: sha256(bytes), accessedAt: new Date().toISOString() };
  }
  return { ok: false, url, reason: "리다이렉트가 너무 많음" };
}

/** 같은 문서를 가리키는 URL을 하나로 (coi.py canon과 같은 규칙: 호스트 www 제거, 끝 / 제거, 소문자) */
export function canonUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    return `${host}${path}${u.search}`.toLowerCase();
  } catch {
    return raw.trim().toLowerCase();
  }
}

/** coi.py doc_id_for와 같은 형식: 도메인 슬러그 + canon URL 해시 8자 */
export function docIdFor(url: string): string {
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    host = "doc";
  }
  const slug = host.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${slug}-${createHash("sha256").update(canonUrl(url)).digest("hex").slice(0, 8)}`;
}
