import { describe, expect, it } from "vitest";
import { caseIdFromPath, casePath, issueFromSearch } from "@/lib/caseUrl";

const ID = "3f2b8c1e-9a4d-4e7f-b1c2-0d5e6f7a8b9c";

describe("사건 주소", () => {
  it("사건 ID와 쟁점 번호로 주소를 만든다", () => {
    expect(casePath(ID)).toBe(`/cases/${ID}`);
    expect(casePath(ID, "2")).toBe(`/cases/${ID}?issue=2`);
    expect(casePath(ID, null)).toBe(`/cases/${ID}`);
  });

  it("쟁점 번호가 숫자가 아니면 붙이지 않는다", () => {
    expect(casePath(ID, "all")).toBe(`/cases/${ID}`);
    expect(casePath(ID, "0")).toBe(`/cases/${ID}`);
  });

  it("주소에서 사건 ID를 읽고, UUID 모양이 아니면 null", () => {
    expect(caseIdFromPath(`/cases/${ID}`)).toBe(ID);
    expect(caseIdFromPath(`/cases/${ID}/`)).toBe(ID);
    expect(caseIdFromPath(`/cases/${ID.toUpperCase()}`)).toBe(ID);
    expect(caseIdFromPath("/")).toBeNull();
    expect(caseIdFromPath("/cases/2025구단12345")).toBeNull();
    expect(caseIdFromPath(`/cases/${ID}/extra`)).toBeNull();
  });

  it("쿼리에서 쟁점 번호를 읽는다", () => {
    expect(issueFromSearch("?issue=3")).toBe("3");
    expect(issueFromSearch("?issue=x")).toBeNull();
    expect(issueFromSearch("")).toBeNull();
  });
});
