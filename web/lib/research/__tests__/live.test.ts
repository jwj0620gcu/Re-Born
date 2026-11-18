/**
 * 실제 OpenAI·웹으로 파이프라인을 돌리는 수동 테스트. `npm run test:live` (LIVE=1)일 때만 돈다.
 * 시나리오는 사건 자료와 무관한 공개적·일반적 상황이다(cases/·eval/을 쓰지 않는다).
 * 결과(JSON)는 LIVE_OUT 경로에 저장해 사람이 검수한다.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractParagraphs } from "../extract";
import { fetchDocument } from "../fetchDoc";
import { llmConfigFromEnv } from "../openai";
import { DEFAULT_OPTIONS, runResearch } from "../pipeline";
import type { ResearchEvent, ResearchInput } from "../types";

function loadEnv() {
  try {
    for (const line of readFileSync(path.resolve(__dirname, "../../../.env.local"), "utf-8").split("\n")) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  } catch {
    // 환경변수로 직접 줄 수도 있다
  }
}

const SCENARIOS: Record<string, ResearchInput> = {
  iran_convert: {
    issues: [
      { id: "1", text: "이슬람에서 기독교로 개종해 가정교회에 다닌 사람이 당국에 체포·구금될 위험이 당시 실제로 보고되었는가" },
      { id: "2", text: "해외에서 개종하고 난민 신청을 한 사람이 귀국할 때 공항 심문·처벌을 받을 위험" },
    ],
    country: "이란",
    region: null,
    period: "2018~2019",
  },
  bangladesh_opposition: {
    issues: [
      { id: "1", text: "야당(BNP) 일반 지지자가 허위 고소(false case)와 경찰 구금을 당한 사례가 보고되었는가" },
      { id: "2", text: "경찰·사법기관이 야당 지지자를 보호할 의사와 능력이 있는가 (국가 보호)" },
    ],
    country: "방글라데시",
    region: null,
    period: "2013~2015",
  },
};

describe.skipIf(!process.env.LIVE)("실제 조사 (LIVE)", () => {
  it("시나리오 실행", async () => {
    loadEnv();
    const cfg = llmConfigFromEnv();
    expect(cfg).not.toBeNull();
    const name = process.env.LIVE_SCENARIO ?? "iran_convert";
    const input = SCENARIOS[name];
    const events: ResearchEvent[] = [];
    const t0 = Date.now();
    const cards = await runResearch(cfg!, input, (e) => {
      events.push(e);
      if (e.type === "stage" || e.type === "log" || e.type === "error") console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, JSON.stringify(e));
      if (e.type === "card") console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] card ${e.card.pct}% ${e.card.meta.publisher} ${e.card.finalUrl}`);
      if (e.type === "doc" && e.row.level.kind !== "found") console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] doc ${JSON.stringify(e.row.level)} ${e.row.url}`);
    }, { ...DEFAULT_OPTIONS, deadline: Date.now() + 270_000 });
    const out = process.env.LIVE_OUT ?? `/tmp/live_${name}.json`;
    writeFileSync(out, JSON.stringify({ input, cards, events }, null, 2));
    console.log(`카드 ${cards.length}개, ${(Date.now() - t0) / 1000}s → ${out}`);

    // 무결성 재검증: 카드 원문을 원본 URL에서 다시 받아 재추출한 문단과 대조 (해시·문단 일치)
    const byDoc = new Map<string, typeof cards>();
    for (const c of cards) byDoc.set(c.finalUrl, [...(byDoc.get(c.finalUrl) ?? []), c]);
    let verified = 0;
    let changed = 0;
    for (const [url, cs] of byDoc) {
      const got = await fetchDocument(url);
      if (!got.ok) continue;
      if (got.sha256 !== cs[0].sha256) {
        changed += 1; // 동적 페이지는 다시 받으면 바이트가 바뀔 수 있다
        continue;
      }
      const { paragraphs } = await extractParagraphs(got.bytes, got.kind);
      for (const c of cs) for (const o of c.original) expect(paragraphs.find((p) => p.paraId === o.paraId)?.text).toBe(o.text);
      verified += 1;
    }
    console.log(`재수집 대조: 일치 문서 ${verified}, 바이트 변경(동적 페이지) ${changed}`);
    expect(cards.length).toBeGreaterThan(0);
  }, 600_000);
});
