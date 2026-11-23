import { describe, expect, it } from "vitest";
import { extract, pickOriginCountry } from "@/lib/deid";

// 가짜 데이터만 쓴다
describe("자료에서 출신국 고르기 (pickOriginCountry)", () => {
  it("목록 순서가 아니라 자료 내용으로 고른다 — 출신 문장의 나라가 우선", () => {
    const text = "신청인은 미얀마에서 태어났다. 2017년 군의 탄압을 피해 방글라데시 난민캠프로 갔다. 방글라데시 경찰에 구금되었다.";
    // 방글라데시가 더 많이 나와도, 출신을 밝힌 문장의 미얀마
    expect(pickOriginCountry(text)).toBe("미얀마");
  });

  it("국적·출신국 라벨이 있으면 그 나라", () => {
    expect(pickOriginCountry("국적: 에리트레아\n에티오피아를 거쳐 입국")).toBe("에리트레아");
  });

  it("지금 머무는 한국은 출신국으로 보지 않는다", () => {
    expect(pickOriginCountry("가나 출신으로 2020년 한국에 입국했다. 한국에서 난민 신청.")).toBe("가나");
  });

  it("출신 문장이 없으면 가장 많은 문장에 나온 나라", () => {
    expect(pickOriginCountry("우간다 경찰에 체포. 우간다 군의 감시. 케냐로 피신.")).toBe("우간다");
  });

  it("같은 수로 겹치면 미상(null) — 인터뷰에서 확인한다", () => {
    expect(pickOriginCountry("미얀마 군의 탄압. 방글라데시로 피신.")).toBeNull();
    expect(extract("미얀마 군의 탄압. 방글라데시로 피신.").needsConfirm).toContain("출신 국가");
  });

  it("나라가 없으면 미상", () => {
    expect(pickOriginCountry("집회에 참가한 뒤 구금되었다.")).toBeNull();
  });
});
