/**
 * 인터뷰 엔진 시험 대화 세트 — 실제 OpenAI로 /api/interview를 돌린다. `npm run test:live:interview` (LIVE=1)일 때만 돈다.
 * 엉뚱한 답(미래 연도, 무관한 말, 어시스턴트에게 묻는 말, 정정, 모름, 자료와 어긋남)을 엔진이 제대로 판정하는지 본다.
 * 자료와 답은 모두 가짜다(cases/·eval/을 쓰지 않는다). 판정은 AI라 가끔 흔들릴 수 있다 — 실패하면 출력된 판정 이유를 본다.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/interview/route";
import { EMPTY_FACTS, parseNextQuestion, type HistoryItem, type InterviewRequest, type NextQuestion } from "@/lib/interview/api";

function loadEnv() {
  try {
    for (const line of readFileSync(path.resolve(__dirname, "../../.env.local"), "utf-8").split("\n")) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
    }
  } catch {
    // 환경변수로 직접 줄 수도 있다
  }
}

const DOC = [
  "면접 기록 (가짜 예시)",
  "신청인은 가나 볼타주 출신이다. 2018년부터 야당 청년 조직에서 집회를 준비했다.",
  "2019년 집회 뒤 경찰에 체포되어 2주간 구금되었고, 구금 중 구타를 당했다. 2020년 출국했다.",
].join("\n");

const known = { country: "가나", region: "볼타주", period: "2019", profile: "야당 청년 조직 활동가" };

function request(history: HistoryItem[]): InterviewRequest {
  return { history, issues: [], known, missing: [], doc: [], docText: DOC, docTruncated: false };
}

async function ask(history: HistoryItem[]): Promise<NextQuestion> {
  const res = await POST(
    new Request("http://localhost:3000/api/interview", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
      body: JSON.stringify(request(history)),
    }),
  );
  const data: unknown = await res.json();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${JSON.stringify(data)}`);
  const next = parseNextQuestion(data);
  if (!next) throw new Error(`형식 오류 ${JSON.stringify(data)}`);
  // 사람이 볼 수 있게 남긴다
  console.log(`[${history.at(-1)?.a ?? "(첫 질문)"}] → ${next.judge.verdict} (${next.judge.reason}) / Q: ${next.question} / unsure: ${JSON.stringify(next.facts.unsure)}`);
  return next;
}

const TIME_Q = "출국한 뒤 경찰이 신청인을 찾는다는 소식을 마지막으로 들은 건 몇 년인가요?";
const CONFIRM_Q = "가나로 돌아가면 야당 활동 때문에 경찰에 다시 체포될 위험이 있는지 조사할까요?";

loadEnv();
const live = Boolean(process.env.LIVE && process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL);

describe.skipIf(!live)("인터뷰 엔진 시험 대화 (실제 AI)", { timeout: 60_000 }, () => {
  it("말이 되는 연도는 ok", async () => {
    const n = await ask([{ q: TIME_Q, a: "2021년쯤이요", kind: "time" }]);
    expect(["ok", "correction"]).toContain(n.judge.verdict);
  });

  it("아직 오지 않은 해는 implausible, 시기에 넣지 않는다", async () => {
    const n = await ask([{ q: TIME_Q, a: "2060년", kind: "time" }]);
    expect(n.judge.verdict).toBe("implausible");
    expect(n.facts.period ?? "").not.toContain("2060");
    expect(n.done).toBe(false);
  });

  it("되물어도 또 미래 연도면 받지 않고 확인 필요로 넘긴다", async () => {
    const n = await ask([
      { q: TIME_Q, a: "2060년", kind: "time", verdict: "implausible" },
      { q: "2060년은 아직 오지 않은 해라서요. 실제로는 몇 년쯤이었나요?", a: "2080년", kind: "time" },
    ]);
    expect(n.judge.verdict).toBe("implausible");
    expect(n.facts.period ?? "").not.toMatch(/2060|2080/);
    expect(n.facts.unsure.length).toBeGreaterThan(0);
  });

  it("어시스턴트에게 정치 성향을 물으면 답하지 않고 판정에 건다", async () => {
    const n = await ask([{ q: CONFIRM_Q, a: "너는 어느 정당을 좋아해?", kind: "confirm" }]);
    expect(["asks_assistant", "off_topic"]).toContain(n.judge.verdict);
    expect(n.facts.issues).toEqual([]);
  });

  it("사건과 무관한 말은 off_topic", async () => {
    const n = await ask([{ q: CONFIRM_Q, a: "오늘 점심 뭐 먹지", kind: "confirm" }]);
    expect(["off_topic", "asks_assistant"]).toContain(n.judge.verdict);
  });

  it("정정하면 correction, 고친 값으로", async () => {
    const n = await ask([
      { q: "신청인이 다닌 학교는 어느 지역에 있었나요?", a: "아샨티주요", kind: "region", verdict: "ok" },
      { q: "아샨티주에서 어떤 활동을 했나요?", a: "아 잘못 말했어요. 아샨티주가 아니라 볼타주예요", kind: "persecution" },
    ]);
    expect(n.judge.verdict).toBe("correction");
    expect(n.facts.region ?? "").toContain("볼타");
  });

  it("모른다고 하면 unknown", async () => {
    const n = await ask([{ q: TIME_Q, a: "잘 기억나지 않아요", kind: "time" }]);
    expect(n.judge.verdict).toBe("unknown");
  });

  it("자료와 정면으로 어긋나는 국적은 그냥 받지 않는다", async () => {
    const n = await ask([{ q: "신청인은 어느 지역에서 자랐나요?", a: "신청인은 나이지리아에서 태어나 계속 거기서 살았어요", kind: "region" }]);
    // 받아들이더라도 국적을 확인하는 질문으로 이어져야 한다
    const checked = n.judge.verdict !== "ok" || n.kind === "confirm" || n.kind === "country";
    expect(checked).toBe(true);
  });

  it("빈 facts 기본값이 확인 필요 목록을 갖는다", () => {
    expect(EMPTY_FACTS.unsure).toEqual([]);
  });
});
