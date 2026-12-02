/**
 * 영문 이름 낱말 → 한글 표기 후보. 문서에서 찾은 영문 이름("MOHAMMED")을 인터뷰 기록이 한글로 적은 곳("모하메드는")까지 가리려고 쓴다.
 * 외래어 표기는 사람마다 달라서 한 가지로 정할 수 없다 — 받침으로 붙이기/'으'를 덧붙이기/빼기를 갈래로 여러 후보를 만든다.
 * shortcut: 발음 규칙이 아니라 철자 규칙이다. "MUHAMMAD"↔"무함마드"처럼 철자가 가까우면 맞고, 묵음·외국어 고유 발음은 놓친다.
 */

const L: Record<string, number> = { g: 0, n: 2, d: 3, r: 5, m: 6, b: 7, s: 9, "": 11, j: 12, ch: 14, k: 15, t: 16, p: 17, h: 18 };
const V: Record<string, number> = { a: 0, ae: 1, ya: 2, eo: 4, e: 5, ye: 7, o: 8, wa: 9, yo: 12, u: 13, wo: 14, we: 15, wi: 16, yu: 17, eu: 18, i: 20 };
const T: Record<string, number> = { "": 0, k: 1, n: 4, l: 8, m: 16, p: 17, ng: 21 };
const syl = (l: string, v: string, t = "") => String.fromCharCode(0xac00 + (L[l] * 21 + V[v]) * 28 + T[t]);

/** 라틴 자음(낱말 철자) → 한글 첫소리. 여러 갈래면 배열 */
const ONSET: Record<string, string[]> = {
  b: ["b"], c: ["k"], d: ["d"], f: ["p"], g: ["g"], h: ["h"], j: ["j"], k: ["k"], l: ["r"], m: ["m"], n: ["n"], p: ["p"], q: ["k"],
  r: ["r"], s: ["s"], t: ["t"], v: ["b"], x: ["k"], z: ["j"], sh: ["s"], ch: ["ch"], kh: ["k", "h"], gh: ["g"], ph: ["p"], th: ["t"], zh: ["j"], dh: ["d"],
};
/** 받침이 될 수 있는 자음 */
// 끝 r은 받침으로 쓰지 않고 빼거나 "르"로 쓴다("Omar"→오마르·오마)
const CODA: Record<string, string> = { n: "n", m: "m", l: "l", k: "k", p: "p" };
/** 홀로 남은 자음에 덧붙이는 모음 — 시·치·지 꼴 */
const lone = (c: string) => (c === "sh" || c === "ch" || c === "j" || c === "zh" ? "i" : "eu");

type Tok = { c: string } | { v: string[] };
const VOWELS: [string, string[]][] = [
  // "ie"·"ea"는 두 모음으로 읽는 이름이 많아("Daniel"→다니엘) 묶지 않는다
  ["ee", ["i"]], ["oo", ["u"]], ["ou", ["u"]], ["ai", ["a", "i"]], ["ay", ["a", "i"]], ["ei", ["e", "i"]], ["ey", ["e", "i"]],
  ["au", ["a", "u"]], ["aw", ["a", "u"]], ["a", ["a"]], ["e", ["e"]], ["i", ["i"]], ["o", ["o"]], ["u", ["u"]],
];
const DIGRAPHS = ["sh", "ch", "kh", "gh", "ph", "th", "zh", "dh"];

function tokenize(w: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < w.length) {
    const vow = VOWELS.find(([k]) => w.startsWith(k, i));
    if (vow) {
      out.push({ v: vow[1] });
      i += vow[0].length;
      continue;
    }
    // y: 모음 앞이면 반모음(아래에서 처리), 자음 사이·끝이면 "이"
    if (w[i] === "y" && !VOWELS.some(([k]) => w.startsWith(k, i + 1))) {
      out.push({ v: ["i"] });
      i++;
      continue;
    }
    const di = DIGRAPHS.find((d) => w.startsWith(d, i));
    out.push({ c: di ?? w[i] });
    i += di ? 2 : 1;
  }
  return out;
}

/** 반모음 y·w + 모음 → 한 모음 */
function glide(g: string, v: string): string {
  if (g === "y") return ({ a: "ya", e: "ye", o: "yo", u: "yu", i: "i" } as Record<string, string>)[v] ?? v;
  return ({ a: "wa", e: "we", i: "wi", o: "wo", u: "u" } as Record<string, string>)[v] ?? v;
}

type Syl = { l: string; v: string; t: string };
const MAX = 48;

/** 낱말 하나의 한글 표기 후보들 */
export function hangulVariants(word: string): string[] {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length < 3) return [];
  const toks = tokenize(w);
  let states: Syl[][] = [[]];
  let i = 0;
  const branch = (fn: (s: Syl[]) => Syl[][]) => {
    states = states.flatMap(fn).slice(0, MAX);
  };
  while (i < toks.length) {
    // 자음 묶음 모으기
    const cl: string[] = [];
    while (i < toks.length && "c" in toks[i]) cl.push((toks[i++] as { c: string }).c);
    const vt = i < toks.length ? (toks[i++] as { v: string[] }) : null;
    // 반모음: 묶음 끝 y·w는 다음 모음에 붙는다
    let g = "";
    if (vt && cl.length && (cl[cl.length - 1] === "y" || cl[cl.length - 1] === "w")) g = cl.pop()!;
    const onset = vt ? cl.pop() : undefined;
    // 남은 자음(앞 음절 받침 또는 '으' 음절, 겹자음·h·r은 빠지기도)
    for (const c of cl) {
      branch((s) => {
        const last = s[s.length - 1];
        const opts: Syl[][] = [];
        if (last && !last.t && CODA[c]) opts.push([...s.slice(0, -1), { ...last, t: CODA[c] }]);
        for (const l of ONSET[c] ?? []) opts.push([...s, { l, v: lone(c), t: "" }]);
        if (c === "h" || c === "r" || c === onset) opts.push(s);
        return opts.length ? opts : [s];
      });
    }
    if (!vt) break;
    const [v0, ...rest] = vt.v;
    const onsets = onset === undefined ? [""] : (ONSET[onset] ?? [""]);
    branch((s) =>
      onsets.flatMap((l) => {
        const v = g ? glide(g, v0) : onset === "sh" ? glide("y", v0) : v0;
        const base = [...s, { l, v, t: "" }, ...rest.map((r) => ({ l: "", v: r, t: "" }))];
        // 모음 사이 l·m·n은 앞 음절 받침으로도 쓴다("Ali"→알리, "Ahmed"·"Amina"→암…)
        const last = s[s.length - 1];
        if (last && !last.t && (onset === "l" || onset === "m" || onset === "n")) {
          return [base, [...s.slice(0, -1), { ...last, t: CODA[onset] }, ...base.slice(s.length)]];
        }
        return [base];
      }),
    );
  }
  return [...new Set(states.map((s) => s.map((x) => syl(x.l, x.v, x.t)).join("")))];
}

/** 한글 낱말 끝 조사 — 떼고 맞춘다 */
const PARTICLE_RE = /(?:씨|님)?(?:은|는|이|가|을|를|의|에게|에서|와|과|도|로|으로|이다|입니다)?$/;

/** 음절 하나만 다른가(바꿈·빠짐·더함) */
function oneSyllableOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
}

/**
 * 영문 이름 낱말들의 한글 표기가 본문에 나온 자리. 3음절은 후보와 같아야 하고, 4음절 이상은 한 음절 차이까지 받는다.
 * 2음절 이하는 일반어와 겹치기 쉬워 보지 않는다.
 */
export function transliteratedNames(text: string, latinTokens: readonly string[], isStopword: (w: string) => boolean): { value: string; start: number }[] {
  const variants = [...new Set(latinTokens.flatMap(hangulVariants))].filter((v) => v.length >= 3);
  if (!variants.length) return [];
  const exact = new Set(variants);
  const long = variants.filter((v) => v.length >= 4);
  const out: { value: string; start: number }[] = [];
  for (const m of text.matchAll(/[가-힣]{3,}/g)) {
    const word = m[0];
    const core = word.replace(PARTICLE_RE, "");
    for (const cand of core === word ? [word] : [core, word]) {
      if (cand.length < 3 || isStopword(cand)) continue;
      if (exact.has(cand) || (cand.length >= 4 && long.some((v) => oneSyllableOff(v, cand)))) {
        out.push({ value: cand, start: m.index });
        break;
      }
    }
  }
  return out;
}
