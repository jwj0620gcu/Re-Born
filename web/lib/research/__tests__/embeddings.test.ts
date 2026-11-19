import { afterEach, expect, it, vi } from "vitest";
import { embed } from "../openai";

const config = { apiKey: "test-key", model: "test-model", embeddingModel: "test-embedding" };
const encode = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeFloatLE(value);
  return bytes.toString("base64");
};
const response = (inputs: string[]) =>
  Response.json({ data: inputs.map((input, index) => ({ index, embedding: encode(Number(input)) })).reverse() });
const body = (init?: RequestInit) => JSON.parse(String(init?.body)) as { input: string[]; encoding_format: string };

afterEach(() => vi.unstubAllGlobals());

it("requests compact embeddings and preserves input order across batches", async () => {
  const fetchMock = vi.fn<typeof fetch>(async (_url, init) => response(body(init).input));
  vi.stubGlobal("fetch", fetchMock);
  const inputs = Array.from({ length: 257 }, (_, index) => String(index));
  expect(await embed(config, inputs)).toEqual(inputs.map((input) => [Number(input)]));
  expect(fetchMock.mock.calls.map(([, init]) => body(init).input.length)).toEqual([128, 128, 1]);
  expect(fetchMock.mock.calls.every(([, init]) => body(init).encoding_format === "base64")).toBe(true);
});

it("splits a batch whose response body times out and keeps the batches that succeeded", async () => {
  const fetchMock = vi.fn<typeof fetch>(async (_url, init) => response(body(init).input));
  const timeout = new Response();
  vi.spyOn(timeout, "json").mockRejectedValue(new DOMException("Body timeout", "TimeoutError"));
  fetchMock.mockImplementationOnce(async (_url, init) => response(body(init).input)).mockResolvedValueOnce(timeout);
  vi.stubGlobal("fetch", fetchMock);
  const inputs = Array.from({ length: 256 }, (_, index) => String(index));
  expect(await embed(config, inputs)).toEqual(inputs.map((input) => [Number(input)]));
  expect(fetchMock.mock.calls.map(([, init]) => body(init).input.length)).toEqual([128, 128, 64, 64]);
  expect(body(fetchMock.mock.calls[2][1]).input[0]).toBe("128");
});

it("rejects a response that repeats an index and omits another input", async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    data: [{ index: 0, embedding: encode(10) }, { index: 0, embedding: encode(20) }],
  })));
  await expect(embed(config, ["10", "20"])).rejects.toMatchObject({ code: "embed_bad_format" });
});
