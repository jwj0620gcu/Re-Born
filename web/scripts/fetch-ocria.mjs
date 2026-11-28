// OCRia-nano-1 모델 파일을 Hugging Face의 고정 판(v1.0.0)에서 받아 public/ocr/ocria/에 둔다 — 브라우저가 앱 경로에서 받아 돌린다.
// 파일마다 크기·sha256을 확인한다(LiteParse WASM 2.21.4에 박힌 값과 같다). 이미 맞는 파일이 있으면 다시 받지 않는다.
// 받지 못하면 경고만 하고 넘어간다 — 앱은 OCRia를 못 불러오면 tesseract로 읽는다(lib/ocr.ts).
// 모델 라이선스: OCRia-nano-1 Model License(LICENSE). Re:Born은 LlamaIndex로부터 브라우저 측 운영 사용 허가를 받았다(public/ocr/NOTICE).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://huggingface.co/llamaindex/OCRia-nano-1/resolve/v1.0.0";
// 인식기 넷(latin·cjk·rtl·world)을 다 받는다 — 표 모델(17MB)은 받지 않는다
const FILES = {
  "det.onnx": "70ea641d74c4d7d3acb734002cc1507350d8350ad44aeedc6f8ac6017dbcff7a",
  "det.meta.json": "ada6b3c5de0800eb43fa81dbec714d47cd2a712a22952ef23cf38c805b27350e",
  "router.onnx": "daccb2e3ce3891b7cb95037ada3861e05fd288d7678d2a1e662d9483e04dd361",
  "rec_latin.onnx": "7ac8f6815b4b127f244c14f86c51f65224c82e022c1ee71f867f2be955be4da4",
  "rec_latin.charset.json": "d386eea5691a4f3d9e40f48a3979cf859caf626c3ec43214c7911a713e1f4ed0",
  "rec_cjk.onnx": "ad7154b54a549dbfead48dd49142bcc76ee168cb0cd874f6efacab543f0b9262",
  "rec_cjk.charset.json": "0e48eca81c1c0afa5a3e081fdf5fcbdc669e746e7e0a7f264e85ac76c496035b",
  // 아랍·페르시아·우르두·히브리
  "rec_rtl.onnx": "9ccee36bb07b81ef310c6b50e707adabe8c6b92caea61105213686ea8977f4cf",
  "rec_rtl.charset.json": "8ad9b8f6c1bdc17b42a2351948e84a73c487f5bed7f783bc5e8474efad126a80",
  "rec_rtl.meta.json": "31fd2893cc4d48ec50b4b21a1f113f527ae9a4ac1b3ea395b0cc5969f56d46b5",
  // 암하라·티그리냐(에티오피아 문자)·버마·데바나가리·벵골·타밀·싱할라·크메르·태국·조지아·아르메니아 등
  "rec_world.onnx": "c57d01a945d741886d356bdedc636f0572d0810c6a7c2f26dbb9ce0466b92220",
  "rec_world.charset.json": "ebfd39142cec3f267eda2b81b42966ac9b0f73841a52285770f4db40a016d689",
  LICENSE: "f1cee1fc810a9ba0553df347ca1238eb43efb4c9c87f590a8b17a06af6dcfd46",
};

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "ocr", "ocria");
mkdirSync(out, { recursive: true });
const sha = (buf) => createHash("sha256").update(buf).digest("hex");

let fetched = 0;
const failed = [];
for (const [name, want] of Object.entries(FILES)) {
  const dst = join(out, name);
  if (existsSync(dst) && sha(readFileSync(dst)) === want) continue;
  try {
    const res = await fetch(`${BASE}/${name}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (sha(buf) !== want) throw new Error("sha256 불일치");
    writeFileSync(dst, buf);
    fetched++;
  } catch (err) {
    failed.push(`${name} (${err instanceof Error ? err.message : err})`);
  }
}
if (failed.length) {
  console.warn("[fetch-ocria] OCRia 모델 파일을 받지 못했어요 — 스캔본은 tesseract로 읽어요:");
  for (const f of failed) console.warn("  - " + f);
} else console.log(`[fetch-ocria] OCRia 모델 준비됨 (${fetched}개 새로 받음) → public/ocr/ocria/`);
