/**
 * POST /api/interview — 마스킹된 인터뷰 이력을 받아 다음 질문 1개를 LLM에 묻는다.
 *
 * - 키(OPENAI_API_KEY)와 모델(OPENAI_MODEL)이 둘 다 있을 때만 LLM을 쓴다. 없으면 503 → 클라이언트가 규칙 기반 질문으로 폴백.
 * - 서버는 원문을 받지 않는다: 받은 문자열에 개인정보 후보가 남아 있으면 400, OpenAI로 보내지 않는다.
 * - 로그를 남기지 않는다(키·사건 내용 보호). 오류는 일반 코드로만 응답한다.
 */
import { hasUnmaskedPii } from "@/lib/deid";
import {
  MAX_BODY_BYTES,
  MAX_QUESTIONS,
  MAX_QUESTION_TEXT,
  NEXT_QUESTION_SCHEMA,
  byteLength,
  parseInterviewRequest,
  parseNextQuestion,
  type InterviewRequest,
  type NextQuestion,
} from "@/lib/interviewApi";

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const OPENAI_TIMEOUT_MS = 15_000;
/** 추론 모델은 추론 토큰도 이 한도에 포함된다 — 작으면 답이 잘린다(llm_truncated) */
const MAX_COMPLETION_TOKENS = 1500;
/**
 * GPT-5 계열(gpt-5·mini·nano)은 "minimal"을 지원한다(OpenAI 문서, 2025-08 변경 기록).
 * OPENAI_MODEL을 이 값을 지원하지 않는 모델로 바꾸면 llm_http_400이 난다 — 그때 이 값을 맞춘다.
 * temperature·top_p·logprobs는 추론 모델이 거부하므로 보내지 않는다.
 */
const REASONING_EFFORT = "minimal";

const SYSTEM_PROMPT = `너는 난민 사건을 맡은 변호사를 돕는 COI(출신국정보) 리서치 어시스턴트다.
입력으로 지금까지의 질문·답변 이력(history), 쟁점 요약(issues), 이미 확인된 조건(known: country·region·period·profile, 모르면 null), 아직 확인하지 않은 항목(missing: country·region·period·profile·issues 중)을 받는다. 모두 비식별된 내용이다.
할 일: 조사에 필요한데 아직 비어 있는 점을 채우는 다음 질문을 한국어로 정확히 1개 만든다.
- 확인할 것: 출신 국가, 출신 지역(도·주 단위), 사건 시기(연도 또는 연 단위 기간), 박해·위험과 그 행위자, 신청인 특성, 조사할 쟁점.
- 이름·사건번호·생년월일·정확한 주소·연락처는 절대 묻지 않는다.
- [이름1]·[연락처2]처럼 대괄호로 된 값은 가려진 개인정보다. 추측하거나 되묻지 않는다.
- 사실을 추정해 채우지 않는다. 이미 답한 내용은 다시 묻지 않는다.
- known에 값이 있는 항목은 이미 확인된 것이므로 다시 묻지 않는다. known 값을 바꾸거나 추정하지 않는다.
- 시기는 연도(또는 연 단위 기간)까지만 묻는다. 월·일·주·초순·중순 같은 세부 시점은 묻지 않는다.
- history에 같은 kind의 답변이 이미 있으면 그 kind로 다시 묻지 않는다. 답이 모호하거나 "모름"이어도 되묻지 않고 다음 항목으로 넘어간다.
- 선택지를 나열해 고르게 하지 않는다("A, B 중 선택" 금지). 질문은 한 문장의 열린 질문으로 한다.
- question은 ${MAX_QUESTION_TEXT}자 이내 한 문장, ctx는 왜 묻는지 짧게(없으면 빈 문자열).
- kind: country(국가) countryRegion(국가+지역) region(지역) time(시기) persecution(박해·행위자) profile(신청인 특성) issue(쟁점) confirm(제안한 쟁점 확인, 예/아니오) open(자유 보완).
- kind는 question 문장이 실제로 묻는 내용과 일치해야 한다. 국가와 지역을 함께 물을 때만 countryRegion을 쓴다.
- history에 이미 출신 국가 답변이 있으면 country·countryRegion을 쓰지 않는다. 지역·도시를 물을 때는 region을 쓴다.
- kind=issue 질문은 조사하고 싶은 쟁점 하나만 묻는다. 예: 국가 보호의 실효성, 내부 이주 가능성, 귀국 시 재박해 위험. 이미 답한 국가·지역·시기를 다시 언급하거나 두 가지 중 고르게 하는 질문은 하지 않는다.
- 입력에 missing(아직 확인하지 않은 항목)이 있으면, 그 항목부터 하나씩 묻는다.
- missing에 issues가 남아 있으면 done=true로 끝내지 않고 조사할 쟁점을 반드시 한 번 묻는다(kind=issue).
- kind=persecution 질문은 박해의 주체(누가)와 구체적 행위(무엇을)를 짧게 한 문장으로 묻는다. 예: 누가 어떤 위해를 가했거나 가할 것으로 우려하는지 알려 주세요. 시기별·가능성 같은 표현은 쓰지 않는다.
- kind=profile 질문은 신청인의 특성(종교·민족·성별·정치적 활동·직업 등 박해와 관련될 수 있는 범주)을 범주 수준으로 한 번만 묻는다. 이름·나이·생년월일·주소는 묻지 않는다. 구체적 경위를 길게 쓰라고 하지 않는다. known.profile에 값이 있으면 다시 묻지 않는다.
- kind=confirm이면 ctx에는 확인하려는 쟁점 문구만 적는다.
- 더 물을 것이 없으면 done=true, question은 빈 문자열.`;

// shortcut: 메모리 방식 횟수 제한(IP당 10분 20회). 서버리스에서는 인스턴스끼리 메모리를 공유하지 않고
// 콜드 스타트마다 초기화되며, 인스턴스가 늘면 한도도 늘어난다. x-forwarded-for는 위조할 수 있다.
// 로그인(PRD 전제)이나 외부 저장소 기반 제한이 생기면 그쪽으로 바꾼다.
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 20;
const hits = new Map<string, number[]>();

function rateLimited(key: string, now: number): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  const limited = recent.length >= RATE_MAX;
  if (!limited) recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) {
    for (const [k, ts] of hits) if (!ts.some((t) => now - t < RATE_WINDOW_MS)) hits.delete(k);
  }
  return limited;
}

function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "unknown";
}

/** 같은 출처의 브라우저 요청만 받는다 (curl 등은 못 막음 — 남용 방지의 보조 수단) */
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status });
}

function outboundTexts(req: InterviewRequest): string[] {
  const known = Object.values(req.known).filter((v): v is string => v !== null);
  return [...req.history.flatMap((h) => [h.q, h.a]), ...req.issues, ...known];
}

/**
 * 실패 원인 코드 — 응답에는 이 코드만 싣는다(질문·답변·OpenAI 오류 본문은 싣지 않는다).
 * llm_http_<상태> · llm_timeout · llm_truncated · llm_empty · llm_bad_format · llm_pii_output · llm_failed(그 밖의 네트워크 오류)
 */
type OpenAIResult = { ok: true; next: NextQuestion } | { ok: false; code: string };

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

async function askOpenAI(req: InterviewRequest, apiKey: string, model: string): Promise<OpenAIResult> {
  let res: Response;
  try {
    res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: JSON.stringify(req) },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: "next_question", strict: true, schema: NEXT_QUESTION_SCHEMA },
        },
        reasoning_effort: REASONING_EFFORT,
        max_completion_tokens: MAX_COMPLETION_TOKENS,
      }),
      signal: AbortSignal.timeout(OPENAI_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (e) {
    return { ok: false, code: isTimeout(e) ? "llm_timeout" : "llm_failed" };
  }
  // OpenAI 오류 본문은 입력을 되돌려줄 수 있으므로 읽지도, 싣지도 않는다 — 상태 코드 숫자만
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

  let parsed: unknown;
  try {
    parsed = JSON.parse(choice.content);
  } catch {
    return { ok: false, code: "llm_bad_format" };
  }
  const next = parseNextQuestion(parsed);
  if (!next) return { ok: false, code: "llm_bad_format" };
  // LLM이 개인정보처럼 보이는 값을 지어내 돌려주면 쓰지 않는다
  if (hasUnmaskedPii(next.question) || hasUnmaskedPii(next.ctx)) return { ok: false, code: "llm_pii_output" };
  return { ok: true, next };
}

export async function POST(request: Request): Promise<Response> {
  try {
    if (!sameOrigin(request)) return fail(403, "forbidden");

    const apiKey = process.env.OPENAI_API_KEY;
    const model = process.env.OPENAI_MODEL;
    if (!apiKey || !model) return fail(503, "llm_unavailable");

    // shortcut: content-length가 없거나 거짓이면 본문을 다 읽은 뒤에야 길이를 안다. 플랫폼 본문 제한에 기댄다.
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return fail(413, "too_large");
    const raw = await request.text();
    if (byteLength(raw) > MAX_BODY_BYTES) return fail(413, "too_large");

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return fail(400, "invalid_json");
    }
    const req = parseInterviewRequest(body);
    if (!req) return fail(400, "invalid_request");

    // 이중 방어: 자리표시자 밖에 개인정보 후보가 남아 있으면 OpenAI로 보내지 않는다
    if (outboundTexts(req).some(hasUnmaskedPii)) return fail(400, "unmasked_pii");

    if (req.history.length >= MAX_QUESTIONS) {
      const finished: NextQuestion = { question: "", kind: "open", ctx: "", done: true };
      return Response.json(finished);
    }

    if (rateLimited(clientKey(request), Date.now())) return fail(429, "rate_limited");

    const result = await askOpenAI(req, apiKey, model);
    if (!result.ok) return fail(502, result.code);
    return Response.json(result.next);
  } catch {
    // 예상하지 못한 오류. 내용은 남기지 않는다.
    return fail(502, "llm_failed");
  }
}
