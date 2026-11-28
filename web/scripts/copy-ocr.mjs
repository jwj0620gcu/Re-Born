// tesseract.js의 worker·wasm 코어를 public/ocr/로 복사한다 — OCR을 CDN 없이 앱 안 경로에서 불러오기 위해.
// postinstall·predev·prebuild에서 실행. 여러 번 실행해도 같은 결과(덮어쓰기). 원본이 없으면 분명히 실패한다.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const mod = (...p) => join(web, "node_modules", ...p);
const out = (...p) => join(web, "public", "ocr", ...p);

// LSTM 전용 코어 3종(기본·simd·relaxedsimd) — 브라우저가 지원에 맞춰 하나만 받는다
const files = [
  [mod("tesseract.js", "dist", "worker.min.js"), out("worker.min.js")],
  [mod("tesseract.js", "dist", "worker.min.js.LICENSE.txt"), out("worker.min.js.LICENSE.txt")],
  ...["", "-simd", "-relaxedsimd"].map((v) => [mod("tesseract.js-core", `tesseract-core${v}-lstm.wasm.js`), out("core", `tesseract-core${v}-lstm.wasm.js`)]),
  [mod("tesseract.js-core", "LICENSE"), out("core", "LICENSE")],
  // OCRia-nano-1을 돌리는 LiteParse WASM — 번들러를 거치지 않고 앱 경로에서 불러온다(lib/ocria/worker.ts). 모델 파일은 fetch-ocria.mjs
  [mod("@llamaindex", "liteparse-wasm", "pkg", "liteparse_wasm.js"), out("ocria", "liteparse_wasm.js")],
  [mod("@llamaindex", "liteparse-wasm", "pkg", "liteparse_wasm_bg.wasm"), out("ocria", "liteparse_wasm_bg.wasm")],
];

const missing = files.filter(([src]) => !existsSync(src)).map(([src]) => src);
if (missing.length) {
  console.error("[copy-ocr] OCR 파일을 node_modules에서 찾지 못했어요:");
  for (const m of missing) console.error("  - " + m);
  console.error("[copy-ocr] web 폴더에서 npm install을 다시 하세요.");
  process.exit(1);
}
for (const [src, dst] of files) {
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
}
console.log(`[copy-ocr] ${files.length}개 파일을 public/ocr/에 복사했어요.`);
