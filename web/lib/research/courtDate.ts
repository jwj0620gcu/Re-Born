/** 달 이름 → 숫자. 영어와, 수집 대상 COI 기관이 쓰는 노르웨이어·덴마크어·스웨덴어·독일어·프랑스어 */
const MONTHS: Record<string, number> = {};
[
  ["january", "jan", "januar", "januari", "janvier"],
  ["february", "feb", "februar", "februari", "février", "fevrier"],
  ["march", "mar", "mars", "marts", "märz", "marz"],
  ["april", "apr", "avril"],
  ["may", "mai", "maj"],
  ["june", "jun", "juni", "juin"],
  ["july", "jul", "juli", "juillet"],
  ["august", "aug", "augusti", "août", "aout"],
  ["september", "sep", "sept", "septembre"],
  ["october", "oct", "oktober", "okt", "octobre"],
  ["november", "nov", "novembre"],
  ["december", "dec", "desember", "dezember", "des", "dez", "décembre", "decembre"],
].forEach((names, i) => names.forEach(name => (MONTHS[name] = i + 1)));

const MONTH_NAME = `(?:${Object.keys(MONTHS).join("|")})\\.?`;
const CALENDAR_DAY = "\\d{1,2}(?:st|nd|rd|th|\\.)?";
export const NAMED_CALENDAR_DATE = `(?:(?:${CALENDAR_DAY}\\s+(?:of\\s+)?)?${MONTH_NAME}\\s+\\d{4}|${MONTH_NAME}\\s+${CALENDAR_DAY},?\\s+\\d{4})`;

const WEEKDAY = /^(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?),?\s+/i;
const CLOCK = "(?:[01]?[0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?";
const TIME_PREFIX = new RegExp(`^${CLOCK}\\s*[-–]\\s*`);
const TIME_SUFFIX = new RegExp(`(?:,?\\s+|\\s*[-–]\\s*)(?:at\\s+)?${CLOCK}(?:\\s*[ap]m)?(?:\\s+(?:UTC|GMT|[ECMP][DS]T)(?:[+-]\\d{1,2}(?::[0-5][0-9])?)?)?$`, "i");
const REPEATED_DATE = new RegExp(`^(${NAMED_CALENDAR_DATE})\\s*\\1$`, "i");

const WORD = "([A-Za-zÀ-ÿ]+)\\.?";
const validDay = (y: number, m: number, d: number) => d >= 1 && d <= new Date(y, m, 0).getDate();
const format = (y: number, m?: number, d?: number) => `${y}.${m ? ` ${m}.` : ""}${m && d ? ` ${d}.` : ""}`;

/**
 * 문서에 적힌 발행일을 법원 서면 표기("2022. 6. 20.")로 바꾼다.
 * 적힌 만큼만 옮긴다(연·월만 있으면 "2022. 9."). 읽을 수 없거나 일·월 순서가 모호하면 원문 그대로 둔다.
 */
export function courtDate(value: string): string {
  const text = value.trim();
  let m: RegExpMatchArray | null;
  // 2023-05-12, 2023.05.12, 2023/5/12 (뒤에 시각이 붙어도 됨)
  if ((m = text.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:\.|[T\s].*)?$/))) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return mo >= 1 && mo <= 12 && validDay(y, mo, d) ? format(y, mo, d) : text;
  }
  if ((m = text.match(/^(\d{4})[-./](\d{1,2})\.?$/))) {
    const mo = Number(m[2]);
    return mo >= 1 && mo <= 12 ? format(Number(m[1]), mo) : text;
  }
  if ((m = text.match(/^(\d{4})\s*년(?:\s*(\d{1,2})\s*월(?:\s*(\d{1,2})\s*일)?)?$/))) {
    return format(Number(m[1]), m[2] ? Number(m[2]) : undefined, m[3] ? Number(m[3]) : undefined);
  }
  // 08/28/2023 (뒤에 시각이 붙어도 됨) — 일·월 중 한쪽만 말이 될 때만 옮긴다
  if ((m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/))) {
    const [a, b, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const monthFirst = a <= 12 && validDay(y, a, b);
    const dayFirst = b <= 12 && validDay(y, b, a);
    if (monthFirst !== dayFirst) return monthFirst ? format(y, a, b) : format(y, b, a);
    return a === b && monthFirst ? format(y, a, b) : text;
  }
  // 날짜 뒤의 판 표시 등은 버린다: "24 JULY 2023 (Version 2)*"
  const statedDate = text.replace(/\s*[(*[].*$/, "").replace(WEEKDAY, "")
    .replace(TIME_PREFIX, "").replace(TIME_SUFFIX, "").trim();
  const head = (statedDate.match(REPEATED_DATE)?.[1] ?? statedDate).replace(/,/g, " ").replace(/\s+/g, " ").trim();
  if (/^\d{4}$/.test(head)) return format(Number(head));
  // 9 August 2024 · 20. juni 2022 · 1st March 2021
  if ((m = head.match(new RegExp(`^(\\d{1,2})(?:st|nd|rd|th|\\.)? (?:of )?${WORD} (\\d{4})$`, "i")))) {
    const [d, mo, y] = [Number(m[1]), MONTHS[m[2].toLowerCase()], Number(m[3])];
    return mo && validDay(y, mo, d) ? format(y, mo, d) : text;
  }
  // August 9 2024
  if ((m = head.match(new RegExp(`^${WORD} (\\d{1,2})(?:st|nd|rd|th)? (\\d{4})$`, "i")))) {
    const [mo, d, y] = [MONTHS[m[1].toLowerCase()], Number(m[2]), Number(m[3])];
    return mo && validDay(y, mo, d) ? format(y, mo, d) : text;
  }
  // September 2022
  if ((m = head.match(new RegExp(`^${WORD} (\\d{4})$`, "i")))) {
    const mo = MONTHS[m[1].toLowerCase()];
    return mo ? format(Number(m[2]), mo) : text;
  }
  return text;
}
