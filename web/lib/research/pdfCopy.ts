/**
 * 웹페이지 원문(HTML)의 제출용 PDF 사본. (서버 전용)
 *
 * 수집해 둔 HTML 바이트를 그대로 헤드리스 Chrome에 넣어 인쇄한다 — 사이트에서 문서를 다시 받지 않는다.
 * 원본은 여전히 HTML(SHA-256 봉인)이고, PDF는 읽기·제출용 사본이라 바이트·해시가 다르다.
 * 그래서 인용한 문단이 사본에 실제로 찍혔는지 글자를 꺼내 대조한다(missingExcerpts).
 *
 * 수집한 HTML은 신뢰하지 않는다:
 *   - 페이지 스크립트를 실행하지 않는다
 *   - 겉모습에 필요한 것(CSS·이미지·글꼴)만, 공인 주소의 http(s) GET으로만 받는다 (fetchDoc과 같은 SSRF 기준)
 * 로컬 Chrome을 우선 사용하고 Vercel에서는 변환 함수에 포함한 Chromium을 사용한다.
 */
import { existsSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { readPdf } from "./extract";
import { isPublicAddress, urlProblem, USER_AGENT } from "./fetchDoc";

export const MAX_HTML_BYTES = 10 * 1024 * 1024;
const RENDER_TIMEOUT_MS = 25_000;
/** 겉모습 자료(CSS·이미지·글꼴)를 기다리는 한도 — 넘으면 받던 것을 끊고 그때까지 그려진 대로 인쇄한다 */
const LOAD_TIMEOUT_MS = 12_000;
const ASSET_TYPES = new Set(["stylesheet", "image", "font"]);
const CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

let bundledChrome: Promise<string> | undefined;

function bundledChromePath(getPath: () => Promise<string>): Promise<string> {
  bundledChrome ??= getPath().catch((error: unknown) => {
    bundledChrome = undefined;
    throw error;
  });
  return bundledChrome;
}

export function chromePath(): string | null {
  const configured = process.env.COI_PDF_CHROME_PATH;
  if (configured) return existsSync(configured) ? configured : null;
  return CHROME_PATHS.find(existsSync) ?? null;
}

/** 대조용 정규화: 글자·숫자만 남긴다 (줄바꿈·하이픈·합자·공백 차이를 무시) */
export function comparable(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** PDF에서 꺼낸 글자에 없는 발췌문의 번호(0부터) */
export function missingExcerpts(pdfText: string, excerpts: readonly string[]): number[] {
  const haystack = comparable(pdfText);
  return excerpts.flatMap((excerpt, index) => {
    const needle = comparable(excerpt);
    return needle && haystack.includes(needle) ? [] : [index];
  });
}

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

async function publicHost(host: string, cache: Map<string, boolean>): Promise<boolean> {
  const cached = cache.get(host);
  if (cached !== undefined) return cached;
  let ok = false;
  try {
    const bare = host.replace(/^\[|\]$/g, "");
    const addresses = isIP(bare) ? [bare] : (await lookup(bare, { all: true, verbatim: true })).map(r => r.address);
    ok = addresses.length > 0 && addresses.every(isPublicAddress);
  } catch {
    ok = false;
  }
  cache.set(host, ok);
  return ok;
}

/** 한도 안에 끝나지 않거나 실패해도 다음 단계로 넘어간다 */
async function within(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work.catch(() => undefined), new Promise(done => { timer = setTimeout(done, ms); })]);
  clearTimeout(timer);
}

export type PdfCopyResult =
  | { ok: true; pdf: Uint8Array; pages: number; missing: number[] }
  | { ok: false; reason: "no_browser" | "bad_url" | "render_failed" };

export async function renderPdfCopy(input: {
  html: Uint8Array;
  /** 수집 당시 최종 주소 — 상대 경로(CSS·이미지)의 기준 */
  url: string;
  sha256: string;
  accessedAt?: string;
  excerpts: readonly string[];
}): Promise<PdfCopyResult> {
  if (urlProblem(input.url)) return { ok: false, reason: "bad_url" };
  const localChrome = chromePath();
  const serverless = !localChrome && process.env.VERCEL === "1" && !process.env.COI_PDF_CHROME_PATH;
  if (!localChrome && !serverless) return { ok: false, reason: "no_browser" };
  const { default: puppeteer } = await import("puppeteer-core");
  const browser = await (async () => {
    const chromium = serverless ? (await import("@sparticuz/chromium")).default : null;
    const executablePath = chromium ? await bundledChromePath(() => chromium.executablePath()) : localChrome ?? undefined;
    return puppeteer.launch({
      executablePath,
      headless: chromium ? "shell" : true,
      protocolTimeout: 40_000,
      args: chromium ? chromium.args : ["--disable-gpu", "--no-first-run", "--disable-extensions"],
    });
  })().catch(() => null);
  if (!browser) return { ok: false, reason: "render_failed" };
  try {
    const page = await browser.newPage();
    await page.setUserAgent(USER_AGENT);
    await page.setJavaScriptEnabled(false);
    await page.setViewport({ width: 1100, height: 1400 });
    await page.setRequestInterception(true);
    const hosts = new Map<string, boolean>();
    let served = false;
    let loading = true;
    page.on("request", request => {
      void (async () => {
        try {
          // 문서 자체는 사이트에서 다시 받지 않고, 수집해 둔 바이트로 답한다
          if (request.isNavigationRequest() && request.frame() === page.mainFrame() && !served) {
            served = true;
            return await request.respond({ status: 200, contentType: "text/html", body: Buffer.from(input.html) });
          }
          const target = request.url();
          if (target.startsWith("data:")) return await request.continue();
          if (!loading) return await request.abort();
          if (request.method() !== "GET" || !ASSET_TYPES.has(request.resourceType()) || urlProblem(target)) return await request.abort();
          if (!(await publicHost(new URL(target).hostname, hosts))) return await request.abort();
          return await request.continue();
        } catch {
          // 이미 처리된 요청 — 무시
        }
      })();
    });
    try {
      await page.goto(input.url, { waitUntil: "networkidle2", timeout: LOAD_TIMEOUT_MS });
    } catch {
      // 느린 이미지 등으로 시간이 넘으면 그때까지 그려진 대로 인쇄한다
      if (!served) return { ok: false, reason: "render_failed" };
      // 답이 오지 않는 요청이 남아 있으면 인쇄가 그 요청(특히 글꼴)을 기다리다 멈춘다 — 받던 것을 끊는다
      loading = false;
      const session = await page.createCDPSession();
      await session.send("Page.stopLoading").catch(() => undefined);
      await session.detach().catch(() => undefined);
    }
    // 화면 고정 요소(상단 메뉴·쿠키 배너)가 모든 쪽에 겹쳐 찍히지 않게 풀고, 늦게 불러오는 이미지를 바로 불러온다
    await within(page.evaluate(() => {
      for (const element of document.querySelectorAll<HTMLElement>("*")) {
        const position = getComputedStyle(element).position;
        if (position === "fixed" || position === "sticky") element.style.setProperty("position", "static", "important");
      }
      for (const image of document.querySelectorAll("img")) {
        image.loading = "eager";
        const lazy = image.getAttribute("data-src") ?? image.getAttribute("data-lazy-src");
        if (lazy && !image.getAttribute("src")) image.setAttribute("src", lazy);
      }
    }), 5000);
    // 스크립트를 꺼 둔 페이지에서는 페이지 안의 타이머가 돌지 않는다 — 기다리는 한도는 서버 쪽에서 건다
    await within(page.evaluate(() => Promise.all(
      [...document.images].map(image => image.complete ? null : new Promise(done => { image.onload = image.onerror = done; })),
    )), loading ? 6000 : 500);

    const stamp = "font-size:7px;color:#666;width:100%;padding:0 12mm;display:flex;justify-content:space-between;gap:8mm;font-family:sans-serif";
    const clip = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0";
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "16mm", bottom: "16mm", left: "12mm", right: "12mm" },
      displayHeaderFooter: true,
      headerTemplate: `<div style="${stamp}"><span style="${clip}">PDF 사본 · 수집한 웹페이지(HTML 원본)를 인쇄한 것</span><span style="flex:none">${escapeHtml(input.accessedAt?.slice(0, 10) ?? "")}</span></div>`,
      footerTemplate: `<div style="${stamp}"><span style="${clip}">${escapeHtml(input.url)} · 원본 SHA-256 ${escapeHtml(input.sha256.slice(0, 16))}…</span><span style="flex:none"><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
      timeout: RENDER_TIMEOUT_MS,
    });
    const pages = await readPdf(pdf);
    const text = pages.map(p => p.items.map(item => item.str).join(" ")).join(" ");
    return { ok: true, pdf, pages: pages.length, missing: missingExcerpts(text, input.excerpts) };
  } catch {
    return { ok: false, reason: "render_failed" };
  } finally {
    await browser.close().catch(() => undefined);
  }
}
