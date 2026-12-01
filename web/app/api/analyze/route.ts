/**
 * POST /api/analyze — 가린 사건 자료를 받아 출신 국가·지역·사건(연도)·위험과 행위자·조사 쟁점 후보를 LLM에 뽑게 한다.
 *
 * - 키(OPENAI_API_KEY)와 모델(OPENAI_MODEL)이 둘 다 있을 때만 LLM을 쓴다. 없으면 503 → 클라이언트가 규칙 추출로 폴백.
 * - 서버는 원문을 받지 않는다: 받은 글에 개인정보 후보가 남아 있으면 400, OpenAI로 보내지 않는다.
 * - 로그를 남기지 않는다(키·사건 내용 보호). 오류는 일반 코드로만 응답한다.
 */
import { clientKey, createRateLimiter, fail, sameOrigin } from "@/lib/server/apiGuard";
import { requireAccess } from "@/lib/access/server";
import { hasUnmaskedPii } from "@/lib/deid";
import { callOpenAIJson } from "@/lib/server/openaiJson";
import {
  ANALYZE_SCHEMA,
  MAX_ANALYZE_BODY_BYTES,
  MAX_ANALYZE_ISSUES,
  MAX_EVENTS,
  MAX_RISKS,
  byteLength,
  parseAnalyzeRequest,
  parseAnalyzeResult,
  resultTexts,
} from "@/lib/analyzeApi";

export const runtime = "nodejs";
export const maxDuration = 60;

/** 자료가 길어 읽는 데 인터뷰보다 오래 걸린다 */
const OPENAI_TIMEOUT_MS = 40_000;
/** 추론 토큰도 포함 — 작으면 답이 잘린다(llm_truncated) */
const MAX_COMPLETION_TOKENS = 4000;

const SYSTEM_PROMPT = `너는 난민 사건을 맡은 변호사를 돕는 COI(출신국정보) 리서치 어시스턴트다.
변호사가 올린 사건 자료(비식별본)를 읽고, 출신국정보 조사에 필요한 사건의 윤곽을 뽑는다.

입력(JSON): text(가린 사건 자료), truncated(자료가 길어 뒷부분이 잘렸으면 true).
[이름1]·[연락처2]·[장소]·[날짜]처럼 대괄호로 된 값은 가려진 개인정보다. 추측하거나 되살리지 않는다.

뽑을 것 — 자료에 적힌 것만. 추정·일반화해서 채우지 않는다. 자료에 없으면 null 또는 빈 배열.
- country: 신청인의 출신 국가(국적, 돌아갈 나라). 지금 머무는 한국이나 거쳐 온 나라는 아니다. 자료만으로 어느 나라인지 정할 수 없으면 null.
- region: 신청인의 출신 지역. 도·주 단위까지만(예: "라카인주"). 시·군·마을 이름이면 그 지역이 속한 도·주를 자료가 밝힌 경우에만 그 도·주를, 아니면 null.
- events: 신청인에게 실제로 일어난 주요 사건, 일어난 순서대로 최대 ${MAX_EVENTS}개. 각각 when(연도만, 예: "2019년". 자료에 연도가 없으면 null)과 what(무슨 일이 누구에 의해, 한 문장 60자 안팎).
  신청인과 상관없는 배경 설명·법 조문·절차 기록(접수·면접 일정 등)은 넣지 않는다.
- risks: 신청인이 주장하는 박해·위험, 최대 ${MAX_RISKS}개. 각각 risk(짧은 이름, 예: "체포·구금", "고문", "강제징집", "종교 박해")와 actor(누가, 예: "군", "경찰", "무장단체", "가족". 자료에 없으면 null).
  "구금된 적은 없다"처럼 일어나지 않았다고 적힌 일은 넣지 않는다. 일어난 일과 앞으로 두려워하는 일은 모두 넣는다.
- issues: 이 사건에서 출신국정보로 확인해야 할 조사 쟁점 후보, 최대 ${MAX_ANALYZE_ISSUES}개. 짧은 명사구로, 사건에 맞게 구체적으로.
  예: "미얀마 군의 로힝야족 체포·구금 실태", "귀국한 난민 신청자에 대한 공항 심문과 처벌 위험", "여성 할례에 대한 국가 보호의 실효성".
  자료에 근거가 없는 쟁점은 만들지 않는다. 난민 인정 여부나 결과는 판단하지 않는다.

모든 값은 한국어로. 이름·사건번호·생년월일·정확한 날짜·주소·연락처는 어디에도 넣지 않는다.`;

// IP당 10분 10회 (메모리 방식 — 한계는 lib/server/apiGuard.ts 주석 참고)
const rateLimited = createRateLimiter(10 * 60 * 1000, 10);

export async function POST(request: Request): Promise<Response> {
  try {
    if (!sameOrigin(request)) return fail(403, "forbidden");
    const denied = await requireAccess(request);
    if (denied) return denied;

    const apiKey = process.env.OPENAI_API_KEY;
    const model = process.env.OPENAI_MODEL;
    if (!apiKey || !model) return fail(503, "llm_unavailable");

    // shortcut: content-length가 없거나 거짓이면 본문을 다 읽은 뒤에야 길이를 안다. 플랫폼 본문 제한에 기댄다.
    if (Number(request.headers.get("content-length") ?? 0) > MAX_ANALYZE_BODY_BYTES) return fail(413, "too_large");
    const raw = await request.text();
    if (byteLength(raw) > MAX_ANALYZE_BODY_BYTES) return fail(413, "too_large");

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return fail(400, "invalid_json");
    }
    const req = parseAnalyzeRequest(body);
    if (!req) return fail(400, "invalid_request");

    // 이중 방어: 자리표시자 밖에 개인정보 후보가 남아 있으면 OpenAI로 보내지 않는다
    if (hasUnmaskedPii(req.text)) return fail(400, "unmasked_pii");

    if (rateLimited(clientKey(request), Date.now())) return fail(429, "rate_limited");

    const out = await callOpenAIJson({
      apiKey,
      model,
      system: SYSTEM_PROMPT,
      user: JSON.stringify(req),
      schemaName: "case_analysis",
      schema: ANALYZE_SCHEMA,
      maxCompletionTokens: MAX_COMPLETION_TOKENS,
      timeoutMs: OPENAI_TIMEOUT_MS,
    });
    if (!out.ok) return fail(502, out.code);
    const result = parseAnalyzeResult(out.value);
    if (!result) return fail(502, "llm_bad_format");
    // LLM이 개인정보처럼 보이는 값을 지어내 돌려주면 쓰지 않는다
    if (resultTexts(result).some(hasUnmaskedPii)) return fail(502, "llm_pii_output");
    return Response.json(result);
  } catch {
    // 예상하지 못한 오류. 내용은 남기지 않는다.
    return fail(502, "llm_failed");
  }
}
