import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { POST } from "@/app/api/research/route";
import { collectOriginalChunk, type PartialOriginal } from "../originalChunks";
import { parseNdjsonChunk } from "../researchApi";
import { runResearch } from "../pipeline";
import { saveUsage } from "../usageLog";

vi.mock("../openai", () => ({ llmConfigFromEnv: () => ({ apiKey: "test" }) }));
vi.mock("../pipeline", () => ({ DEFAULT_OPTIONS: {}, runResearch: vi.fn() }));
vi.mock("../corpus", async (original) => ({
  ...(await original<typeof import("../corpus")>()),
  corpusConfig: () => ({ url: "https://store.test", key: "test", model: "test", search: false }),
}));
vi.mock("../usageLog", async (original) => ({
  ...(await original<typeof import("../usageLog")>()),
  saveUsage: vi.fn(async () => {}),
  saveTranslations: vi.fn(async () => {}),
}));

it("조사 응답에서 원본을 분할 전송하고 마지막 이벤트 전에 원본 바이트를 복원할 수 있다", async () => {
  const bytes = Uint8Array.from({ length: 400_000 }, (_, i) => i % 256);
  const digest = createHash("sha256").update(bytes).digest("hex");
  vi.mocked(runResearch).mockImplementation(async (_, __, emit, options) => {
    emit({ type: "log", message: "collecting" });
    await options.preserveOriginal!(digest, bytes, new AbortController().signal);
    emit({ type: "done", cards: 0, docs: 0, elapsedMs: 1, keptIds: [] });
    return [];
  });

  const url = "https://example.test/api/research";
  const response = await POST(new Request(url, {
    method: "POST",
    headers: { origin: "https://example.test", host: "example.test", "content-type": "application/json" },
    body: JSON.stringify({ issues: [{ id: "1", text: "구금 위험" }], country: "샘플랜드" }),
  }));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store, no-transform");
  const { events } = parseNdjsonChunk(await response.text());
  expect(events.map(event => event.type)).toEqual(["log", "original", "original", "original", "done"]);
  const parts = new Map<string, PartialOriginal>();
  let original: Blob | undefined;
  for (const event of events) {
    if (event.type === "original") original = collectOriginalChunk(parts, event);
  }
  expect(original?.size).toBe(bytes.length);
  expect(createHash("sha256").update(new Uint8Array(await original!.arrayBuffer())).digest("hex")).toBe(digest);
});

const post = (signal?: AbortSignal) => POST(new Request("https://example.test/api/research", {
  method: "POST",
  headers: { origin: "https://example.test", host: "example.test", "content-type": "application/json" },
  body: JSON.stringify({ issues: [{ id: "1", text: "구금 위험" }], country: "샘플랜드" }),
  signal,
}));
const lastStatus = () => vi.mocked(saveUsage).mock.calls.at(-1)?.[1].status;

it("연결이 끊기면 조사를 멈추고 사용량을 cancelled로 남긴다", async () => {
  const client = new AbortController();
  let seen: AbortSignal | undefined;
  vi.mocked(runResearch).mockImplementation(async (cfg, _, emit) => {
    seen = cfg.signal;
    await new Promise<void>(resolve => cfg.signal!.addEventListener("abort", () => resolve(), { once: true }));
    // 파이프라인은 취소돼도 그때까지의 결과로 done을 낸다
    emit({ type: "done", cards: 0, docs: 0, elapsedMs: 1, keptIds: [] });
    return [];
  });
  const response = await post(client.signal);
  expect(seen?.aborted).toBe(false);
  client.abort();
  await response.text().catch(() => "");
  expect(seen?.aborted).toBe(true);
  await vi.waitFor(() => expect(lastStatus()).toBe("cancelled"));
});

it("끝까지 마친 조사는 done으로 남긴다", async () => {
  vi.mocked(saveUsage).mockClear();
  vi.mocked(runResearch).mockImplementation(async (_, __, emit) => {
    emit({ type: "done", cards: 0, docs: 0, elapsedMs: 1, keptIds: [] });
    return [];
  });
  await (await post()).text();
  await vi.waitFor(() => expect(lastStatus()).toBe("done"));
});
