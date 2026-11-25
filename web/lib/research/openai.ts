/**
 * OpenAI 호출 (서버 전용). Responses API(구조화 출력·웹 검색)와 임베딩.
 * 오류 본문은 입력을 되돌려줄 수 있으므로 읽지 않고 상태 코드만 남긴다(인터뷰 라우트와 같은 방침).
 */

const RESPONSES_URL = "https://api.openai.com/v1/responses";
const EMBEDDINGS_URL = "https://api.openai.com/v1/embeddings";

export interface LlmConfig {
  apiKey: string;
  model: string;
  embeddingModel: string;
  /** 조사 전체 취소(시간 예산 종료·연결 끊김). 진행 중인 호출도 즉시 멈춘다 */
  signal?: AbortSignal;
  /** 호출 하나가 끝날 때마다 사용량을 알린다(기록용). 조사 동작에는 영향을 주지 않는다 */
  onUsage?: (event: UsageEvent) => void;
}

/** AI 호출 한 번의 사용량. 토큰 수와 시간만 담는다 — 입력·출력 내용은 담지 않는다 */
export interface UsageEvent {
  /** 호출 종류: 구조화 출력은 스키마 이름(evidence_selection 등), 임베딩은 "embedding" */
  kind: string;
  model: string;
  input: number;
  /** input 중 프롬프트 캐시에서 읽은 토큰 */
  cached: number;
  output: number;
  /** output 중 추론 토큰 */
  reasoning: number;
  webSearches: number;
  /** 느려서 같은 요청을 한 번 더 보냈는가. 취소된 쪽의 토큰은 응답이 없어 알 수 없다 */
  hedged: boolean;
  failed: boolean;
  ms: number;
}

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** 응답의 usage에서 토큰 수를 읽는다. 없으면 0 */
export function usageOf(data: unknown): Pick<UsageEvent, "input" | "cached" | "output" | "reasoning" | "webSearches"> {
  const usage = isRecord(data) && isRecord(data.usage) ? data.usage : {};
  const inputDetails = isRecord(usage.input_tokens_details) ? usage.input_tokens_details : {};
  const outputDetails = isRecord(usage.output_tokens_details) ? usage.output_tokens_details : {};
  const output = isRecord(data) && Array.isArray(data.output) ? data.output : [];
  return {
    // 임베딩 응답은 prompt_tokens만 준다
    input: count(usage.input_tokens) || count(usage.prompt_tokens),
    cached: count(inputDetails.cached_tokens),
    output: count(usage.output_tokens),
    reasoning: count(outputDetails.reasoning_tokens),
    webSearches: output.filter((o) => isRecord(o) && o.type === "web_search_call").length,
  };
}

function report(cfg: LlmConfig, event: UsageEvent): void {
  try {
    cfg.onUsage?.(event);
  } catch {
    // 기록 실패가 조사를 멈추게 하지 않는다
  }
}

const NO_USAGE = { input: 0, cached: 0, output: 0, reasoning: 0, webSearches: 0 };

export function llmConfigFromEnv(): LlmConfig | null {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_RESEARCH_MODEL || process.env.OPENAI_MODEL;
  if (!apiKey || !model) return null;
  return { apiKey, model, embeddingModel: process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-large" };
}

export class LlmError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function postJson(url: string, apiKey: string, body: unknown, timeoutMs: number, cancel?: AbortSignal): Promise<unknown> {
  let lastCode = "llm_failed";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (cancel?.aborted) throw new LlmError("cancelled");
    let res: Response;
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: cancel ? AbortSignal.any([timeout, cancel]) : timeout,
        cache: "no-store",
      });
    } catch (e) {
      if (cancel?.aborted) throw new LlmError("cancelled");
      lastCode = e instanceof Error && e.name === "TimeoutError" ? "llm_timeout" : "llm_failed";
      if (attempt < 2) await sleep(1500 * (attempt + 1));
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      lastCode = `llm_http_${res.status}`;
      await res.body?.cancel();
      if (attempt < 2) await sleep(2000 * (attempt + 1));
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new LlmError(`llm_http_${res.status}`);
    }
    try {
      return await res.json();
    } catch (error) {
      if (cancel?.aborted) throw new LlmError("cancelled");
      if (timeout.aborted || (error instanceof Error && error.name === "TimeoutError")) throw new LlmError("llm_timeout");
      if (error instanceof TypeError) throw new LlmError("llm_body_read_failed");
      throw new LlmError("llm_bad_format");
    }
  }
  throw new LlmError(lastCode);
}

/**
 * 헤지 요청: 첫 요청이 hedgeAfterMs 안에 안 끝나면 두 번째 요청을 보내고, 먼저 성공한 쪽을 쓴 뒤 나머지는 취소한다.
 * 실측(2026-11-18): 같은 요청의 응답 시간이 5초·8초·80초·150초로 들쭉날쭉했다. 느린 꼬리를 자르는 표준 방법이며,
 * 두 번째 요청은 느린 경우에만 나가므로 비용 증가는 작다. 둘 다 실패하면 마지막 오류를 던진다.
 */
export function hedged<T>(run: (signal: AbortSignal, isHedge: boolean) => Promise<T>, hedgeAfterMs: number, parent?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const legs: AbortController[] = [];
    let settled = false;
    let failures = 0;
    let lastError: unknown = new LlmError("llm_failed");
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      settled = true;
      if (timer) clearTimeout(timer);
      for (const c of legs) c.abort();
      parent?.removeEventListener("abort", onParentAbort);
    };
    const onParentAbort = () => {
      if (settled) return;
      finish();
      reject(new LlmError("cancelled"));
    };
    if (parent?.aborted) return reject(new LlmError("cancelled"));
    parent?.addEventListener("abort", onParentAbort, { once: true });
    const launch = () => {
      const ctrl = new AbortController();
      const isHedge = legs.length > 0;
      legs.push(ctrl);
      run(parent ? AbortSignal.any([ctrl.signal, parent]) : ctrl.signal, isHedge).then(
        (v) => {
          if (settled) return;
          finish();
          resolve(v);
        },
        (e) => {
          if (settled) return;
          failures += 1;
          lastError = e;
          // 첫 요청이 일찍 실패했으면 기다리지 않고 바로 두 번째를 보낸다
          if (legs.length === 1) {
            if (timer) clearTimeout(timer);
            launch();
            return;
          }
          if (failures >= legs.length) {
            finish();
            reject(lastError);
          }
        },
      );
    };
    launch();
    timer = setTimeout(() => {
      if (!settled && legs.length === 1) launch();
    }, hedgeAfterMs);
  });
}

export interface WebSource {
  url: string;
  title: string;
}

export interface StructuredResult<T> {
  value: T;
  /** 웹 검색이 실제로 방문·인용한 URL (모델이 지어낸 URL과 구분하는 데 쓴다) */
  sources: WebSource[];
  searchQueries: string[];
}

/** output 배열에서 최종 메시지 텍스트·검색 출처를 모은다 */
function collect(data: unknown): { text: string; sources: WebSource[]; queries: string[]; incomplete: boolean } {
  if (!isRecord(data) || !Array.isArray(data.output)) throw new LlmError("llm_bad_format");
  let text = "";
  const sources: WebSource[] = [];
  const queries: string[] = [];
  for (const o of data.output) {
    if (!isRecord(o)) continue;
    if (o.type === "web_search_call" && isRecord(o.action)) {
      const a = o.action;
      if (typeof a.query === "string") queries.push(a.query);
      if (Array.isArray(a.queries)) for (const q of a.queries) if (typeof q === "string") queries.push(q);
      if (Array.isArray(a.sources)) {
        for (const s of a.sources) if (isRecord(s) && typeof s.url === "string") sources.push({ url: s.url, title: typeof s.title === "string" ? s.title : "" });
      }
    }
    if (o.type === "message" && Array.isArray(o.content)) {
      for (const c of o.content) {
        if (!isRecord(c) || c.type !== "output_text" || typeof c.text !== "string") continue;
        text += c.text;
        if (Array.isArray(c.annotations)) {
          for (const an of c.annotations) {
            if (isRecord(an) && an.type === "url_citation" && typeof an.url === "string") {
              sources.push({ url: an.url, title: typeof an.title === "string" ? an.title : "" });
            }
          }
        }
      }
    }
  }
  const incomplete = data.status === "incomplete";
  return { text, sources, queries, incomplete };
}

/**
 * 구조화 출력(JSON 스키마, strict) 한 번 호출.
 * webSearch=true면 웹 검색 도구를 켠다.
 */
export async function structured<T>(
  cfg: LlmConfig,
  opts: {
    name: string;
    schema: Record<string, unknown>;
    instructions: string;
    input: string;
    webSearch?: boolean;
    effort?: "none" | "low" | "medium" | "high";
    maxOutputTokens?: number;
    timeoutMs?: number;
    /** 이 시간 안에 응답이 없으면 두 번째 요청을 보내 먼저 성공한 쪽을 쓴다. */
    hedgeAfterMs?: number;
    /** 두 번째 요청에만 덧붙이는 지시. 입력과 응답 형식은 공유한다. */
    hedgeInstructions?: string;
    parse: (v: unknown) => T | null;
  },
): Promise<StructuredResult<T>> {
  const body: Record<string, unknown> = {
    model: cfg.model,
    instructions: opts.instructions,
    input: opts.input,
    reasoning: { effort: opts.effort ?? "low" },
    max_output_tokens: opts.maxOutputTokens ?? 8000,
    store: false,
    text: { format: { type: "json_schema", name: opts.name, strict: true, schema: opts.schema } },
  };
  if (opts.webSearch) {
    body.tools = [{ type: "web_search" }];
    body.include = ["web_search_call.action.sources"];
  }
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const hedgeBody = opts.hedgeInstructions ? { ...body, instructions: `${opts.instructions}\n\n${opts.hedgeInstructions}` } : body;
  const startedAt = Date.now();
  let hedgeSent = false;
  let data: unknown;
  try {
    data =
      opts.hedgeAfterMs !== undefined
        ? await hedged((signal, isHedge) => {
            if (isHedge) hedgeSent = true;
            return postJson(RESPONSES_URL, cfg.apiKey, isHedge ? hedgeBody : body, timeoutMs, signal);
          }, opts.hedgeAfterMs, cfg.signal)
        : await postJson(RESPONSES_URL, cfg.apiKey, body, timeoutMs, cfg.signal);
  } catch (error) {
    report(cfg, { kind: opts.name, model: cfg.model, ...NO_USAGE, hedged: hedgeSent, failed: true, ms: Date.now() - startedAt });
    throw error;
  }
  report(cfg, { kind: opts.name, model: cfg.model, ...usageOf(data), hedged: hedgeSent, failed: false, ms: Date.now() - startedAt });
  const { text, sources, queries, incomplete } = collect(data);
  if (incomplete) throw new LlmError("llm_truncated");
  if (!text.trim()) throw new LlmError("llm_empty");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new LlmError("llm_bad_format");
  }
  const value = opts.parse(parsed);
  if (value === null) throw new LlmError("llm_bad_format");
  return { value, sources, searchQueries: queries };
}

const EMBEDDING_BATCH_SIZE = 128;
const MIN_EMBEDDING_SPLIT_SIZE = 16;

function decodeEmbeddingBatch(result: unknown, size: number): number[][] {
  if (!isRecord(result) || !Array.isArray(result.data) || result.data.length !== size) {
    throw new LlmError("embed_bad_format");
  }
  const vectors: number[][] = new Array(size);
  for (const row of result.data) {
    if (!isRecord(row) || typeof row.index !== "number" || !Number.isInteger(row.index)
      || row.index < 0 || row.index >= size || vectors[row.index] || typeof row.embedding !== "string") {
      throw new LlmError("embed_bad_format");
    }
    const bytes = Buffer.from(row.embedding, "base64");
    if (bytes.length === 0 || bytes.length % 4 !== 0) throw new LlmError("embed_bad_format");
    const vector = Array.from({ length: bytes.length / 4 }, (_, i) => bytes.readFloatLE(i * 4));
    if (!vector.every(Number.isFinite)) throw new LlmError("embed_bad_format");
    vectors[row.index] = vector;
  }
  return vectors;
}

async function embedBatch(cfg: LlmConfig, texts: readonly string[]): Promise<number[][]> {
  try {
    // Base64 transports the model's float32 values without the larger JSON number arrays.
    const body = { model: cfg.embeddingModel, input: texts, encoding_format: "base64" };
    const startedAt = Date.now();
    const result = await postJson(EMBEDDINGS_URL, cfg.apiKey, body, 20_000, cfg.signal);
    report(cfg, { kind: "embedding", model: cfg.embeddingModel, ...usageOf(result), hedged: false, failed: false, ms: Date.now() - startedAt });
    return decodeEmbeddingBatch(result, texts.length);
  } catch (error) {
    const canSplit = error instanceof LlmError && ["llm_timeout", "llm_body_read_failed", "llm_http_413"].includes(error.code);
    if (!canSplit || texts.length < MIN_EMBEDDING_SPLIT_SIZE * 2 || cfg.signal?.aborted) throw error;
    const middle = Math.floor(texts.length / 2);
    const first = await embedBatch(cfg, texts.slice(0, middle));
    const second = await embedBatch(cfg, texts.slice(middle));
    return first.concat(second);
  }
}

/** 임베딩 벡터를 원래 입력 순서대로 돌려준다. */
export async function embed(cfg: LlmConfig, texts: readonly string[]): Promise<number[][]> {
  const vectors: number[][] = [];
  for (let offset = 0; offset < texts.length; offset += EMBEDDING_BATCH_SIZE * 2) {
    // 두 묶음씩 진행해 한 요청의 지연이 다른 묶음까지 막지 않게 한다.
    const requests = [];
    for (const start of [offset, offset + EMBEDDING_BATCH_SIZE]) {
      if (start >= texts.length) break;
      // 검색에만 쓰이는 입력을 자른다. 카드의 원문 문단은 그대로 사용한다.
      const chunk = texts.slice(start, start + EMBEDDING_BATCH_SIZE).map((text) => text.slice(0, 6000));
      requests.push(embedBatch(cfg, chunk));
    }
    for (const batch of await Promise.all(requests)) vectors.push(...batch);
  }
  return vectors;
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
