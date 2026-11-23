import { describe, expect, it } from "vitest";
import { generalizeOutbound, maskOutbound } from "@/lib/deid";

// 가짜 데이터만 쓴다
describe("밖으로 나가기 전 일반화", () => {
  it("정확한 날짜는 연도만 남긴다", () => {
    expect(generalizeOutbound("2019년 3월 14일에 구금됐어요")).toBe("2019년에 구금됐어요");
    expect(generalizeOutbound("2019년 3월 초순 집회")).toBe("2019년 집회");
    expect(generalizeOutbound("2019.3.14 체포")).toBe("2019년 체포");
    expect(generalizeOutbound("2019-03-14")).toBe("2019년");
    expect(generalizeOutbound("detained on 14 March 2019")).toBe("detained on 2019");
    expect(generalizeOutbound("on March 14, 2019 he fled")).toBe("on 2019 he fled");
  });

  it("연도 없는 날짜는 [날짜]로 가린다", () => {
    expect(generalizeOutbound("3월 14일 밤에 잡혀갔어요")).toBe("[날짜] 밤에 잡혀갔어요");
  });

  it("마을·읍 단위 지명은 [장소]로 가린다", () => {
    expect(generalizeOutbound("아무개마을에서 살았어요")).toBe("[장소]에서 살았어요");
    expect(generalizeOutbound("가나다읍에서 체포")).toBe("[장소]에서 체포");
  });

  it("연도·도(주) 단위·일반 문장은 그대로 둔다", () => {
    const keep = ["2019년 오로미아주에서 야당 지지자 구금", "귀국 시 재박해 위험", "2018~2020년", "당시 경찰이 동시에 왔다"];
    for (const t of keep) expect(generalizeOutbound(t)).toBe(t);
  });

  it("외부 전송(maskOutbound)에 적용된다", () => {
    expect(maskOutbound(["2019년 3월 14일 아무개마을에서 구금"], [])).toEqual(["2019년 [장소]에서 구금"]);
  });
});
