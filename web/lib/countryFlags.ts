import countries from "flag-icons/country.json";

const regions = countries.filter(({ iso, code }) => iso || code === "xk");
const codes = new Set(regions.map(({ code }) => code));
const korean = new Intl.DisplayNames("ko", { type: "region", fallback: "none" });
const english = new Intl.DisplayNames("en", { type: "region", fallback: "none" });

function nameKey(name: string) {
  return name.normalize("NFKC").toLowerCase().replace(/[\s.'’\-]+/gu, "");
}

const codeByName = new Map<string, string>();
for (const { code, name } of regions) {
  for (const label of [name, korean.of(code.toUpperCase()), english.of(code.toUpperCase())]) {
    if (label) codeByName.set(nameKey(label), code);
  }
}

// 인터뷰에서 쓰는 통칭 중 표준 국가명과 다른 값.
const aliases: Record<string, string[]> = {
  ae: ["UAE"],
  cd: ["콩고민주공화국", "DR Congo", "DRC"],
  cf: ["중앙아프리카"],
  er: ["에리트레아"],
  gb: ["UK", "Great Britain"],
  hk: ["홍콩"],
  kg: ["키르기스"],
  kp: ["조선민주주의인민공화국", "DPRK"],
  kr: ["한국", "남한"],
  mm: ["버마", "Burma"],
  ps: ["팔레스타인", "Palestine"],
  sa: ["사우디"],
  tr: ["터키", "Turkey"],
  us: ["USA", "United States of America"],
  za: ["남아프리카공화국", "남아공"],
};
for (const [code, names] of Object.entries(aliases)) {
  for (const name of names) codeByName.set(nameKey(name), code);
}

export function countryFlagCode(name: string): string | undefined {
  const trimmed = name.trim();
  if (/^[A-Z]{2}$/.test(trimmed) && codes.has(trimmed.toLowerCase())) return trimmed.toLowerCase();
  return codeByName.get(nameKey(trimmed));
}
