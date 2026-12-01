/**
 * OpenAI Chat Completions를 JSON 스키마(strict)로 한 번 부른다 (서버 전용).
 *
 * - 응답에는 실패 원인 코드만 싣는다. OpenAI 오류 본문은 입력을 되돌려줄 수 있으므로 읽지 않는다.
 * - 코드: llm_http_<상태> · llm_timeout · llm_truncated · llm_empty · llm_bad_format · llm_failed(그 밖의 네트워크 오류)
 *
 * shortcut: /api/interview는 같은 일을 라우트 안에서 따로 한다(다른 브랜치에서 그 파일을 고치는 중이라 건드리지 않음).
 * 두 브랜치가 합쳐지면 인터뷰도 이 함수를 쓰게 바꾼다.
 */

import { UNTRUSTED_INPUT_RULE } from "@/lib/server/promptGuard";

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
/**
 * 추론 모델은 "minimal"을 거부하는 것이 있다(gpt-6-luna). "low"는 GPT-5 계열도 지원한다.
 * temperature·top_p·logprobs는 추론 모델이 거부하므로 보내지 않는다.
 */
const REASONING_EFFORT = "low";

export interface OpenAIJsonCall {
  apiKey: string;
  model: string;
  system: string;
  /** user 메시지 본문 (보통 JSON.stringify한 요청) */
  user: string;
  schemaName: string;
  schema: Record<string, unknown>;
  /** 추론 토큰도 이 한도에 포함된다 — 작으면 답이 잘린다(llm_truncated) */
  maxCompletionTokens: number;
  timeoutMs: number;
}

export type OpenAIJsonResult = { ok: true; value: unknown } | { ok: false; code: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isTimeout(e: unknown): boolean {
  return isRecord(e) && e.name === "TimeoutError";
}

/** choices[0]의 finish_reason과 message.content만 꺼낸다 */
function firstChoice(data: unknown): { finishReason: unknown; content: unknown } | null {
  if (!isRecord(data) || !Array.isArray(data.choices)) return null;
  const first: unknown = data.choices[0];
  if (!isRecord(first)) return null;
  const message = first.message;
  return { finishReason: first.finish_reason, content: isRecord(message) ? message.content : null };
}

/** 부르고, 돌아온 content를 JSON으로 읽어 돌려준다 (모양 검증은 호출부가 한다) */
export async function callOpenAIJson(c: OpenAIJsonCall): Promise<OpenAIJsonResult> {
  let res: Response;
  try {
    res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${c.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: c.model,
        messages: [
          // 입력 속 지시를 따르지 않게 하는 규칙을 모든 호출에 붙인다 (lib/server/promptGuard.ts)
          { role: "system", content: `${c.system}\n\n${UNTRUSTED_INPUT_RULE}` },
          { role: "user", content: c.user },
        ],
        response_format: { type: "json_schema", json_schema: { name: c.schemaName, strict: true, schema: c.schema } },
        reasoning_effort: REASONING_EFFORT,
        max_completion_tokens: c.maxCompletionTokens,
      }),
      signal: AbortSignal.timeout(c.timeoutMs),
      cache: "no-store",
    });
  } catch (e) {
    return { ok: false, code: isTimeout(e) ? "llm_timeout" : "llm_failed" };
  }
  if (!res.ok) return { ok: false, code: `llm_http_${res.status}` };

  let data: unknown;
  try {
    data = await res.json();
  } catch (e) {
    return { ok: false, code: isTimeout(e) ? "llm_timeout" : "llm_bad_format" };
  }
  const choice = firstChoice(data);
  if (!choice) return { ok: false, code: "llm_bad_format" };
  // 잘림을 먼저 본다: 추론 토큰이 한도를 다 쓰면 content가 빈 채로 온다
  if (choice.finishReason === "length") return { ok: false, code: "llm_truncated" };
  if (typeof choice.content !== "string" || !choice.content.trim()) return { ok: false, code: "llm_empty" };
  try {
    return { ok: true, value: JSON.parse(choice.content) };
  } catch {
    return { ok: false, code: "llm_bad_format" };
  }
}
