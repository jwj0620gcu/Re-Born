import policy from "../../collector/policy.json";
import { detectKind, fetchDocument, readCapped, sha256, stripQuery, urlProblem, type FetchResult } from "./fetchDoc";
import { CHALLENGE } from "./extract";
import { isBlocked } from "./sources";
import { ecoiOriginalLink, repositoryPage } from "./repositoryPage";
import { catalogueMetadata } from "./publication";
import { ecoiRecord, samePublishedAddress } from "./publicMirror";
import { scopedOfficialCopyFor } from "./officialCopies";
import { verifiedSource } from "./verifiedSources";

const allowed = new Set([...policy.automatic, ...policy.robotsRequired]);
const copies = new Map(Object.entries(policy.publicCopies));
const sourceApprovals: readonly {
  hostname: string; exactPaths: string[]; pathPrefixes: string[];
}[] = policy.sourceApprovals;
const canonicalHosts = new Map([["ecoi.net", "www.ecoi.net"], ["refworld.org", "www.refworld.org"], ["www.reliefweb.int", "reliefweb.int"]]);

const repositoryDocumentPaths = new Map([
  ["www.ecoi.net", /^\/(?:en\/document|de\/dokument)\/\d+\.html$|^\/(?:en|de)\/file\/local\/\d+\/[^/]+\.pdf$/i],
  ["reliefweb.int", /^\/report\/[a-z0-9-]+\/[a-z0-9-]+\/?$|^\/attachments\/[0-9a-f-]{36}\/[^/]+\.pdf$/i],
  ["www.refworld.org", /^\/(?:reference|policy|jurisprudence|legal)\/.+\/\d+\/?$|^\/sites\/default\/files\/.+\.pdf$/i],
]);

function hostname(url: string): string | null {
  if (urlProblem(url)) return null;
  const parsed = new URL(url);
  return parsed.protocol === "https:" ? parsed.hostname : null;
}

function canCheckPublicHost(url: URL) {
  const host = url.hostname;
  const approvalPath = !/%(?:25|2e|2f|5c)/i.test(url.pathname);
  const approved = approvalPath && sourceApprovals.some(grant => host === grant.hostname &&
    (grant.exactPaths.includes(url.pathname) || grant.pathPrefixes.some(prefix => prefix.endsWith("/") && url.pathname.startsWith(prefix))));
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host) &&
    (approved || !policy.discoveryOnly.some(domain => host === domain || host.endsWith(`.${domain}`)));
}

function collectionRoute(url: string, verified: boolean) {
  const source = hostname(url) ? verifiedSource(url) : undefined;
  if (source) {
    const urls = [source.url, ...(source.copy ? [source.copy.url] : [])];
    return {
      target: source.url,
      targets: urls.filter((address) => canCheckPublicHost(new URL(address)) && !isBlocked(address)),
      registeredSource: source,
    };
  }
  let clean = stripQuery(url);
  const canonical = canonicalHosts.get(hostname(clean) ?? "");
  if (canonical) {
    const parsed = new URL(clean);
    parsed.hostname = canonical;
    clean = parsed.href;
  }
  const host = hostname(clean);
  const candidate = host ? new URL(clean) : undefined;
  // A search can return the shorter published document URL before its canonical redirect.
  const repositoryDocument = candidate && repositoryDocumentPaths.get(candidate.hostname)?.test(candidate.pathname);
  const officialReport = host === "coi.euaa.europa.eu" &&
    /^\/administration\/easo\/PLib\/[^/]+\.pdf$/i.test(candidate?.pathname ?? "");
  const registered = !!host && allowed.has(host);
  const target = verified && registered ? url.split("#", 1)[0] : clean;
  const original = host ? new URL(url) : undefined;
  const scopedCopy = original ? scopedOfficialCopyFor(original) : undefined;
  const copyLanguageMatches = original && (host !== "www.refworld.org" ||
    original.searchParams.getAll("lang").every(language => language === "en"));
  const copy = scopedCopy?.url ?? (copyLanguageMatches ? copies.get(target) ?? copies.get(clean) : undefined);
  const targets: string[] = [];
  if (registered || (candidate && (verified || repositoryDocument || officialReport) && canCheckPublicHost(candidate) && !isBlocked(clean))) targets.push(target);
  if (copy && hostname(copy) && canCheckPublicHost(new URL(copy))) targets.push(copy);
  if (scopedCopy && host === "www.refworld.org") targets.reverse();
  return { target, targets, scopedCopy, registeredSource: undefined };
}

/** 현재 수집 정책에 원문 또는 등록된 대체본 경로가 있는지 확인한다. */
export function hasCollectorRoute(url: string, verified: boolean): boolean {
  return collectionRoute(url, verified).targets.length > 0;
}

async function collectRemote(endpoint: string, token: string, target: string, signal?: AbortSignal): Promise<FetchResult> {
  const failed = (reason: string): FetchResult => ({ ok: false, url: target, reason });
  try {
    const timeout = AbortSignal.timeout(55_000);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url: target }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) {
      const payload = response.status === 422 ? await response.json() : null;
      const detail = typeof payload?.reason === "string" && /^[a-z0-9_]{1,40}$/.test(payload.reason)
        ? payload.reason : `http_${response.status}`;
      return failed(`Scrapling: ${detail}`);
    }
    const finalUrl = response.headers.get("x-coi-final-url");
    if (!finalUrl || hostname(finalUrl) !== hostname(target)) return failed("Scrapling: 최종 URL 검증 실패");
    const bytes = await readCapped(response);
    if (!bytes) return failed("Scrapling: 응답 크기 초과");
    const digest = sha256(bytes);
    if (digest !== response.headers.get("x-coi-sha256")) return failed("Scrapling: 원본 해시 불일치");
    const kind = detectKind(bytes, response.headers.get("content-type") ?? "");
    if (!kind) return failed("Scrapling: 지원하지 않는 원본 형식");
    if (kind === "html" && CHALLENGE.test(new TextDecoder().decode(bytes.subarray(0, 20_000)))) {
      return failed("Scrapling: 사람 확인·봇 차단 화면");
    }
    const collectionMethod = allowed.has(hostname(target) ?? "") ? "scrapling_http" : "public_http";
    return { ok: true, url: target, finalUrl, kind, bytes, sha256: digest, accessedAt: new Date().toISOString(), collectionMethod };
  } catch {
    return failed("Scrapling: 연결 실패 또는 시간 초과");
  }
}

/** 같은 호스트는 조사 내에서 한 번에 문서 하나를 요청한다. */
export function researchCollector(
  signal?: AbortSignal,
  endpoint = process.env.COI_SCRAPLING_URL,
  token = process.env.COI_SCRAPLING_TOKEN,
): (url: string, verified: boolean, originalUrl?: string) => Promise<FetchResult> {
  const local = !endpoint && !token;
  const waiting = new Map<string, Promise<FetchResult>>();
  const requestDocument = (url: string, respectRobots = false, requestSignal = signal) => {
    const host = new URL(url).hostname.replace(/^www\./, "");
    const request = Promise.resolve(waiting.get(host)).then(() => requestSignal?.aborted
      ? { ok: false as const, url, reason: "조사가 중단됐어요" }
      : endpoint && token ? collectRemote(endpoint, token, url, requestSignal) : fetchDocument(url, { verified: false, respectRobots, signal: requestSignal }));
    waiting.set(host, request);
    return request.finally(() => {
      if (waiting.get(host) === request) waiting.delete(host);
    });
  };
  const withAttachmentLookup = (result: FetchResult): FetchResult => {
    if (!result.ok || (result.cataloguePublished && result.cataloguePublisher)) return result;
    const record = ecoiRecord(result.finalUrl);
    if (result.kind === "html" && record && samePublishedAddress(record, result.finalUrl)) {
      const metadata = catalogueMetadata(new URL(record), new TextDecoder().decode(result.bytes));
      return metadata ? { ...result, cataloguePublished: metadata.published ?? undefined, cataloguePublisher: metadata.publisher ?? undefined } : result;
    }
    if (result.kind !== "pdf") return result;
    if (!record || !collectionRoute(record, false).targets.includes(record)) return result;
    return { ...result, lookupCatalogue: async (documentSignal) => {
      const lookupSignal = AbortSignal.any([documentSignal, AbortSignal.timeout(6_000)]);
      const got = await requestDocument(record, true, lookupSignal);
      if (!got.ok || got.kind !== "html" || !samePublishedAddress(record, got.finalUrl)) return null;
      const html = new TextDecoder().decode(got.bytes);
      const linked = repositoryPage(got.finalUrl, html)?.attachment;
      return linked && samePublishedAddress(linked, result.finalUrl)
        ? catalogueMetadata(new URL(got.finalUrl), html) : null;
    } };
  };
  const archives = new Map<string, Promise<FetchResult>>();
  return async (url, verified, originalUrl) => {
    if (local && !originalUrl && !verifiedSource(url)) return withAttachmentLookup(await fetchDocument(url, { verified, signal }));
    if (originalUrl && ecoiRecord(url) !== url) return { ok: false, url, reason: "게재본 기록 주소를 확인하지 못했어요" };
    const { target, targets, scopedCopy, registeredSource } = collectionRoute(url, verified);
    if (!targets.length) {
      return { ok: false, url, reason: "자동 수집 대상 외 출처 · 원문 수동 확인" };
    }
    if (!local && (!endpoint || !token || !hostname(endpoint))) return { ok: false, url, reason: "Scrapling 설정 오류" };
    const failures: string[] = [];
    for (const candidate of targets) {
      const host = new URL(candidate).hostname;
      const isScopedCopy = scopedCopy?.url === candidate;
      let request = isScopedCopy ? archives.get(candidate) : undefined;
      if (!request) {
        request = requestDocument(candidate, Boolean(registeredSource));
        if (isScopedCopy) archives.set(candidate, request);
      }
      const next = await request;
      if (next.ok) {
        const copy = registeredSource?.copy;
        if (copy && candidate === copy.url && next.sha256 !== copy.sha256) {
          failures.push("등록된 게재본의 SHA-256 불일치");
          continue;
        }
        if (registeredSource && new URL(candidate).pathname.endsWith(".pdf") && next.kind !== "pdf") {
          failures.push("등록된 PDF 주소가 PDF 원문을 반환하지 않음");
          continue;
        }
        const html = next.kind === "html" && repositoryDocumentPaths.has(host) ? new TextDecoder().decode(next.bytes) : undefined;
        if (originalUrl) {
          const publishedOriginal = html && ecoiRecord(next.finalUrl) === next.finalUrl
            ? ecoiOriginalLink(html, next.finalUrl) : undefined;
          if (!publishedOriginal || !samePublishedAddress(originalUrl, publishedOriginal)) {
            failures.push("게재본의 원본 주소가 일치하지 않아요");
            continue;
          }
        }
        const page = html ? repositoryPage(next.finalUrl, html) : undefined;
        if (originalUrl && !page?.body && !page?.attachment) {
          failures.push("게재본에 인용할 원문이 없어요");
          continue;
        }
        if (page?.attachment) {
          const attachment = await requestDocument(page.attachment);
          if (attachment.ok && attachment.kind === "pdf" &&
            (!originalUrl || samePublishedAddress(page.attachment, attachment.finalUrl))) {
            const meta = html && samePublishedAddress(page.attachment, attachment.finalUrl)
              ? catalogueMetadata(new URL(next.finalUrl), html) : null;
            return { ...attachment, url, publicCopy: true,
              cataloguePublished: meta?.published ?? undefined, cataloguePublisher: meta?.publisher ?? undefined };
          }
          if (!page.body) {
            failures.push(attachment.ok ? "첨부 파일이 PDF로 열리지 않았어요" : `첨부 원문: ${attachment.reason}`);
            continue;
          }
        }
        if (page?.body === "") {
          failures.push("문서 소개만 있고 인용할 원문이 없어요");
          continue;
        }
        const meta = html ? catalogueMetadata(new URL(next.finalUrl), html) : null;
        return withAttachmentLookup({ ...next, url, publicCopy: !!originalUrl || registeredSource?.publicCopy || candidate !== target,
          cataloguePublisher: meta?.publisher ?? undefined, scopedCopy: isScopedCopy ? scopedCopy : undefined });
      }
      failures.push(candidate === target ? next.reason : `공식 대체본: ${next.reason}`);
    }
    return { ok: false, url, reason: failures.join(" / ") };
  };
}
