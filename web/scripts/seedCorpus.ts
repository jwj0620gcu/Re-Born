/**
 * 문서 창고 미리 채우기 (로컬 실행).
 *
 *   npm run seed:corpus -- --country Iran            # 이란 CPIN 전부
 *   npm run seed:corpus -- --country Iran --dry-run  # 받아서 문단 수만 확인(임베딩·저장 없음)
 *   npm run seed:corpus -- --list                    # CPIN이 있는 국가 이름
 *   npm run seed:corpus -- --source usdos --country Iran --years 2016-2024  # 미 국무부 인권·종교자유보고서
 *   npm run seed:corpus -- --source usdos --country "Myanmar (Burma)" --slug burma --years 2016-2024  # 주소의 국가 이름이 다를 때
 *
 *   npm run seed:corpus -- --source irb --country Iran
 *
 * 국가 이름은 조사가 쓰는 영문 국가명과 같아야 창고 검색에 걸린다.
 * 환경변수(.env.local): OPENAI_API_KEY, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY
 */
import { existsSync } from "node:fs";
import { researchCollector } from "../lib/research/collector";
import { archiveParagraphs, corpusConfig, storedParagraphs } from "../lib/research/corpus";
import { fetchDocument } from "../lib/research/fetchDoc";
import { embed, llmConfigFromEnv } from "../lib/research/openai";
import { setTimeout as delay } from "node:timers/promises";
import { cpinCountries, cpinDocuments, irbDocuments, irbRequest, seedDocument, usdosDocuments, type SeedDeps } from "../lib/research/seed";

/** state.gov robots.txt의 수집 간격(crawl-delay: 5) */
const USDOS_DELAY_MS = 5_000;

function parseArgs(argv: readonly string[]) {
  const value = (name: string) => {
    const at = argv.indexOf(name);
    return at >= 0 ? argv[at + 1] : undefined;
  };
  const limit = Number(value("--limit"));
  const [from, to = from] = (value("--years") ?? "").split("-").map(Number);
  const years = Number.isInteger(from) && Number.isInteger(to) && from >= 2016 && to >= from && to <= 2100
    ? Array.from({ length: to - from + 1 }, (_, n) => from + n)
    : [];
  return {
    source: value("--source") ?? "cpin",
    years,
    country: value("--country")?.trim() ?? "",
    slug: value("--slug")?.trim(),
    limit: Number.isInteger(limit) && limit > 0 ? limit : Infinity,
    dryRun: argv.includes("--dry-run"),
    list: argv.includes("--list"),
  };
}

async function main() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const args = parseArgs(process.argv.slice(2));
  if (args.source !== "cpin" && args.source !== "usdos" && args.source !== "irb") {
    throw new Error("--source는 cpin, usdos 또는 irb");
  }
  if (args.list) {
    if (args.source === "irb") throw new Error("--source irb에는 --country <영문 국가명>을 사용하세요");
    console.log((await cpinCountries()).join("\n"));
    return;
  }
  if (!args.country) throw new Error("--country <영문 국가명>이 필요해요 (--list로 확인)");

  const llm = llmConfigFromEnv();
  const store = corpusConfig();
  if (!args.dryRun && (!llm || !store)) throw new Error("OPENAI_API_KEY, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY가 필요해요");

  const usdos = args.source === "usdos";
  const irb = args.source === "irb";
  if (usdos && args.years.length === 0) throw new Error("--years 2016-2024처럼 연도 범위가 필요해요 (2016년 판부터)");
  const request = irb ? irbRequest() : undefined;
  const sourceLabel = irb ? "캐나다 IRB RIR" : usdos ? "미 국무부 보고서" : "CPIN";
  const listing = request ? await irbDocuments(args.country, request)
    : usdos ? usdosDocuments(args.country, args.years, args.slug) : await cpinDocuments(args.country);
  const items = listing.slice(0, args.limit);
  if (items.length === 0 && !irb) throw new Error(`${args.country}: ${sourceLabel} 목록에 문서가 없어요`);
  console.log(`${args.country}: ${sourceLabel} ${items.length}건${args.dryRun ? " (시험 실행)" : ""}`);

  // IRB 목록·문서는 같은 로컬 HTTP 요청 간격을 공유한다. 확인된 doc 쿼리는 보존한다.
  const collect = request
    ? (url: string) => fetchDocument(url, { verified: true, fetchImpl: (address, init) => request(String(address), init) })
    : researchCollector();
  const deps: SeedDeps = { fetchDocument: collect, embed, stored: storedParagraphs, archive: archiveParagraphs };
  let inserted = 0;
  let existing = 0;
  let added = 0;
  let failed = 0;
  // 같은 사이트에 한 번에 하나씩 요청한다
  for (const [n, item] of items.entries()) {
    if (usdos && n > 0) await delay(USDOS_DELAY_MS);
    let result;
    try {
      result = await seedDocument(item, llm, store, { country: args.country, dryRun: args.dryRun, maxPdfPages: 600 }, deps);
    } catch (e) {
      result = { ok: false as const, url: item.url, title: item.title, reason: e instanceof Error ? e.message : "오류" };
    }
    if (!result.ok) {
      failed += 1;
      console.log(`  실패  ${item.title} — ${result.reason}`);
      continue;
    }
    added += result.added;
    if (!args.dryRun && result.skipped) existing += 1;
    if (result.added > 0) inserted += 1;
    const state = args.dryRun ? "확인" : result.skipped ? "있음" : "넣음";
    console.log(`  ${state}  ${item.title} — 문단 ${result.paragraphs}개 중 검색 대상 ${result.searchable}개${result.skipped ? "" : `, 새로 ${result.added}개`}`);
  }
  const storedCount = args.dryRun ? "" : `, 적재 ${inserted}건, 기존 ${existing}건`;
  console.log(`끝: 문서 ${items.length - failed}/${items.length}건${storedCount}, 새 문단 ${added}개, 실패 ${failed}건`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
