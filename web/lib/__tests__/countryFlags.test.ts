import { describe, expect, it } from "vitest";
import { countryFlagCode } from "../countryFlags";

describe("countryFlagCode", () => {
  it.each([
    ["에리트레아", "er"], ["Eritrea", "er"], ["ER", "er"], ["대한민국", "kr"],
    ["한국", "kr"], ["버마", "mm"], ["콩고민주공화국", "cd"], ["Republic of the Congo", "cg"],
  ])("maps %s to %s", (name, code) => {
    expect(countryFlagCode(name)).toBe(code);
  });

  it.each(["콩고", "Korea", "미상", "[국가1]", "티베트"])("leaves %s without a flag", (name) => {
    expect(countryFlagCode(name)).toBeUndefined();
  });
});
