/**
 * 자동 비식별(마스킹)을 브라우저 없이 바로 확인한다 — 무엇을 찾았고, 문서가 어떻게 가려지는지.
 * 웹 화면과 같은 코드(lib/deid.ts의 detectMasks·applyMasks)와 같은 글자 추출(lib/docText.ts)을 쓴다.
 * 외부로 아무것도 보내지 않는다.
 *
 *   npm run deid:check -- fixtures/deid-names/01_한글이름_띄어쓰기.docx
 *   npm run deid:check -- fixtures/deid-names/*.docx
 *   npm run deid:check -- --text "성명: 홍길동\n신청인 홍 길동은"
 *   npm run deid:check -- --all 파일.docx      # 이름 말고 다른 유형(연락처·주소…)도 보기
 *
 * 받는 파일: .txt .docx .hwpx. PDF·스캔본(OCR)은 브라우저에서 읽으므로 웹 화면에서 확인한다(fixtures/deid-names/README.md).
 */
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { applyMasks, detectMasks } from "../lib/deid";
import { docxText, hwpxText } from "../lib/docText";

async function readText(path: string): Promise<string> {
  const ext = extname(path).toLowerCase();
  if (ext === ".txt") return readFileSync(path, "utf8");
  const buf = new Uint8Array(readFileSync(path));
  if (ext === ".docx") return docxText(buf);
  if (ext === ".hwpx") return hwpxText(buf);
  throw new Error(`${ext} 파일은 여기서 못 읽어요 — .txt .docx .hwpx만 (PDF·이미지는 웹 화면에서 확인)`);
}

function report(label: string, text: string, all: boolean) {
  const masks = detectMasks(text).filter((m) => all || m.type === "이름");
  console.log(`\n━━ ${label}`);
  console.log(masks.length ? "찾은 항목:" : "찾은 항목: 없음");
  for (const m of masks) console.log(`  ${m.placeholder.padEnd(8)} ${m.type}: ${m.original}${m.count > 1 ? ` (${m.count}곳)` : ""}`);
  console.log("가린 결과:");
  for (const line of applyMasks(text, masks).split("\n")) console.log(`  │ ${line}`);
}

async function main() {
  const args = process.argv.slice(2);
  const all = args.includes("--all");
  const rest = args.filter((a) => a !== "--all");
  if (!rest.length) {
    console.error('사용법: npm run deid:check -- [--all] <파일...> | --text "문장"');
    process.exit(1);
  }
  const t = rest.indexOf("--text");
  if (t !== -1) return report("--text", (rest[t + 1] ?? "").replace(/\\n/g, "\n"), all);
  for (const path of rest) report(path, await readText(path), all);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
