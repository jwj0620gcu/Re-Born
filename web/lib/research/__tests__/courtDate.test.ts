import { describe, expect, it } from "vitest";
import { courtDate } from "../courtDate";

describe("서면용 작성일자", () => {
  it.each([
    ["2023-05-12", "2023. 5. 12."],
    ["2023-05-12T08:00:00Z", "2023. 5. 12."],
    ["9 August 2024", "2024. 8. 9."],
    ["20. juni 2022", "2022. 6. 20."],
    ["28. juli 2025", "2025. 7. 28."],
    ["24 JULY 2023 (Version 2)*", "2023. 7. 24."],
    ["March 3, 2023", "2023. 3. 3."],
    ["1st March 2021", "2021. 3. 1."],
    ["September 2022", "2022. 9."],
    ["2022-09", "2022. 9."],
    ["2019", "2019."],
    ["2022년 6월 20일", "2022. 6. 20."],
    ["08/28/2023 at 10:35 am EDT", "2023. 8. 28."],
    ["28/08/2023", "2023. 8. 28."],
  ])("%s → %s", (input, expected) => expect(courtDate(input)).toBe(expected));

  it("모호하거나 읽을 수 없는 값은 그대로 둔다", () => {
    for (const value of ["03/05/2022", "31 February 2022", "Spring 2022", "미상", "2019-2021"]) expect(courtDate(value)).toBe(value);
  });
});
