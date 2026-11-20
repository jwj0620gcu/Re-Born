import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { POST } from "@/app/api/research/route";
import { collectOriginalChunk, type PartialOriginal } from "../originalChunks";
import { parseNdjsonChunk } from "../researchApi";
import { runResearch } from "../pipeline";

vi.mock("../openai", () => ({ llmConfigFromEnv: () => ({ apiKey: "test" }) }));
vi.mock("../pipeline", () => ({ DEFAULT_OPTIONS: {}, runResearch: vi.fn() }));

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
