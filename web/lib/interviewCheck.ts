/**
 * 인터뷰 답변 확인 (브라우저 안에서만, 규칙 기반).
 * 질문 종류마다 "이 질문에 대한 답처럼 보이는지"만 본다. 내용이 사실인지는 판단하지 않는다.
 * 모르면 "모름/미상"으로 답할 수 있다(추정해서 채우지 않는다는 원칙).
 */

/** 질문 종류 — 서버(api/interview)·클라이언트·LLM 응답 스키마가 함께 쓰는 단일 출처 */
export const QUESTION_KINDS = [
  "country", // 출신 국가
  "countryRegion", // 출신 국가 + 지역
  "region", // 출신 지역(도·주 단위)
  "time", // 사건 시기
  "persecution", // 박해·위험과 행위자
  "profile", // 신청인 특성(박해 사유와 관련된 범주)
  "issue", // 조사하고 싶은 쟁점
  "confirm", // "~를 우선 확인하면 될까요?"
  "open", // 마지막 자유 보완
] as const;

export type QuestionKind = (typeof QUESTION_KINDS)[number];

export function isQuestionKind(v: unknown): v is QuestionKind {
  return typeof v === "string" && (QUESTION_KINDS as readonly string[]).includes(v);
}

/** 국가 질문 추천 칩 — 출처: 법무부 통계월보 인용 보도, 2025년 1~8월 난민 신청 상위 국적 */
export const QUICK_COUNTRIES = ["러시아", "인도", "카자흐스탄", "말레이시아", "파키스탄"];
/** 쟁점 질문 예시이자 추천 칩 (ISSUE_Q 문장도 이 목록으로 만든다) */
export const ISSUE_EXAMPLES = ["국가 보호의 실효성", "내부 이주 가능성", "귀국 시 재박해 위험"];

/** 질문 종류별 추천 답변 칩. 없으면 빈 배열("모르겠습니다"만 보인다) */
export function quickReplies(kind: QuestionKind | undefined): string[] {
  if (kind === "country" || kind === "countryRegion") return QUICK_COUNTRIES;
  if (kind === "issue") return ISSUE_EXAMPLES;
  return [];
}

export interface CheckResult {
  ok: boolean;
  /** ok=false일 때 어시스턴트가 다시 물으며 덧붙일 안내 */
  hint?: string;
}

const UNKNOWN = /(모름|모르(겠|겟)|몰라|미상|확인\s*(불가|안\s*됨|어려)|알\s*수\s*없|불명|unknown)/i;

/** 국가 이름(한국어·영어 일부). 포함 여부만 본다. */
const COUNTRIES_KO = [
  "남아프리카공화국", "콩고민주공화국", "중앙아프리카공화국", "도미니카공화국",
  "가나", "가봉", "가이아나", "감비아", "과테말라", "그리스", "기니", "기니비사우", "나미비아", "나이지리아", "남수단", "남아공", "남아프리카",
  "네팔", "네덜란드", "노르웨이", "뉴질랜드", "니제르", "니카라과", "대만", "덴마크", "도미니카", "독일", "동티모르", "라오스", "라이베리아",
  "러시아", "레바논", "레소토", "루마니아", "르완다", "리비아", "마다가스카르", "말라위", "말레이시아", "말리", "멕시코", "모로코", "모리타니",
  "모잠비크", "몰도바", "몽골", "미국", "미얀마", "버마", "방글라데시", "베네수엘라", "베냉", "베트남", "벨라루스", "볼리비아", "부룬디",
  "부르키나파소", "부탄", "북한", "브라질", "사우디", "세네갈", "소말리아", "수단", "스리랑카", "시리아", "시에라리온", "아르메니아",
  "아르헨티나", "아이티", "아제르바이잔", "아프가니스탄", "알바니아", "알제리", "앙골라", "에리트레아", "에스와티니", "에콰도르", "에티오피아",
  "엘살바도르", "영국", "예멘", "오만", "온두라스", "요르단", "우간다", "우즈베키스탄", "우크라이나", "이라크", "이란", "이스라엘", "이집트",
  "인도", "인도네시아", "일본", "자메이카", "잠비아", "적도기니", "조지아", "중국", "중앙아프리카", "지부티", "짐바브웨", "차드", "체첸",
  "칠레", "카메룬", "카자흐스탄", "카타르", "캄보디아", "케냐", "코모로", "코트디부아르", "콜롬비아", "콩고", "쿠바", "쿠웨이트", "키르기스",
  "타지키스탄", "탄자니아", "태국", "터키", "튀르키예", "토고", "투르크메니스탄", "튀니지", "파키스탄", "팔레스타인", "페루", "프랑스",
  "필리핀", "한국", "헝가리", "홍콩", "티베트", "쿠르디스탄",
];
const COUNTRIES_EN =
  /\b(afghanistan|algeria|angola|bangladesh|burma|myanmar|burundi|cameroon|chad|china|colombia|congo|drc|cuba|egypt|eritrea|ethiopia|ghana|guinea|haiti|india|indonesia|iran|iraq|kenya|lebanon|liberia|libya|mali|mexico|morocco|nepal|nicaragua|niger|nigeria|pakistan|palestine|philippines|russia|rwanda|senegal|sierra leone|somalia|sri lanka|sudan|syria|tajikistan|tanzania|togo|turkey|t[uü]rkiye|uganda|ukraine|uzbekistan|venezuela|vietnam|yemen|zimbabwe|kazakhstan|kyrgyzstan|mongolia|cambodia|laos|thailand|malaysia|korea|japan)\b/i;

/** 도·주 단위 지역 표현 */
const REGION =
  /([가-힣A-Za-z]+(도|주|성|지역|지방|州|省|province|state|region)\b|[가-힣]+\s?(도|주|성|지역|지방)(\s|$|[,.·은는이가에서의]|입니|예요)|북부|남부|동부|서부|중부|수도권|수도|북쪽|남쪽|동쪽|서쪽|province|state|region)/i;

/** 연 단위로 짚을 수 있는 시기: 연도, N년 전·쯤·경, 작년·재작년·올해 ("최근"·"입국 전"·월·계절만은 안 됨) */
const TIME = /((?<!\d)(19|20)\d{2}(?!\d)|\d+\s*년\s*(전|쯤|경)|작년|재작년|올해)/;

/** 박해·위험 관련 어휘 */
const PERSECUTION =
  /(박해|위협|협박|폭력|폭행|구타|구금|체포|감금|수감|투옥|고문|살해|살인|죽이|납치|실종|차별|강제|추방|처벌|사형|태형|징집|징병|성폭력|강간|학대|가정폭력|할례|조혼|강제\s*결혼|명예\s*살인|괴롭|공격|습격|테러|박탈|탄압|감시|추적|보복|경찰|군인|군대|정부|당국|정권|무장|반군|민병대|갱|조직|마피아|가족|친척|남편|부족|민족|종교|이슬람|기독교|정치|야당|시위|성소수자|동성애|LGBT|여성|젠더|두려|무서|위험|피해)/i;

/** 신청인 특성: 박해 사유와 관련될 수 있는 범주 어휘 (나이·생년월일만 있는 답은 여기에 안 걸린다) */
const PROFILE =
  /(종교|신자|신앙|교인|기독교|개신교|가톨릭|천주교|이슬람|무슬림|수니|시아|아마디|불교|힌두|시크|유대|무신론|개종|배교|민족|부족|종족|인종|소수|성별|여성|남성|젠더|트랜스|성적\s*지향|성소수자|동성애|게이|레즈비언|양성애|LGBT|정치|정당|야당|당원|활동|운동가|시위|반정부|언론|기자|인권|직업|공무원|군인|경찰|교사|학생|의사|소속|단체|조직|노조|가족|부모|남편|아내|자녀|과부|씨족)/i;

/** 조사 쟁점 관련 어휘 */
const ISSUE =
  /(보호|실태|위험|가능성|처우|박해|국가|경찰|정부|당국|귀환|송환|돌아가|내부\s*이주|이주|대안|상황|여부|조사|확인|증거|자료|법|제도|처벌|차별|인권|치안|분쟁|내전|종교|정치|여성|성소수자|민족|소수|군|징집|고문|구금|가정폭력|할례|피해)/;

/** 예/아니오·수정 의사 */
const CONFIRM =
  /^(네|넵|예|응|어|ㅇㅇ|좋아|좋습니다|좋아요|맞아|맞습니다|맞아요|그래|그래요|그렇게|오케이|ok|okay|yes|확인|진행|아니|아뇨|아니요|아니오|아닙니다|no|괜찮|필요\s*없|빼|제외|다른|대신|말고|추가)/i;

const ONLY_JAMO_OR_SYMBOL = /^[\sㄱ-ㅎㅏ-ㅣ!?.,~^;:'"()\-_=+*/\\0-9]*$/;
const LAUGH_OR_FILLER = /^(ㅋ|ㅎ|ㅠ|ㅜ|하하|헤헤|음+|어+|아+|에+|ㅇ+)+[\s!?.~]*$/;
const KEYBOARD_MASH = /^[a-z]{3,}$/i;

function hangulSyllables(s: string) {
  return (s.match(/[가-힣]/g) ?? []).length;
}

/** 의미 없는 입력(자모만·기호만·웃음·자판 두드림) */
function isGibberish(a: string) {
  const t = a.trim();
  if (ONLY_JAMO_OR_SYMBOL.test(t)) return true;
  if (LAUGH_OR_FILLER.test(t)) return true;
  if (KEYBOARD_MASH.test(t) && !COUNTRIES_EN.test(t) && !/^(yes|no|ok|okay|none|unknown)$/i.test(t)) return true;
  return false;
}

/** 짧은 국가명(가나·말리·오만 등)은 다른 낱말 속에 묻힌 경우("가나다", "오만원")를 빼고 센다 */
// 긴 이름부터 — 같은 자리에서 "남아프리카공화국"이 "남아프리카"로 잘리지 않게
const COUNTRY_KO_RE = new RegExp(
  [...COUNTRIES_KO].sort((x, y) => y.length - x.length).map((c) =>
    // 뒤에 따옴표·괄호가 와도 국가명으로 본다 ('가나', "가나", 「가나」)
    c.length <= 2 ? `${c}(?=$|[\\s,.·/)'"‘’“”」』\\]]|이|가|은|는|의|에|으로|로|과|와|을|를|요|입니|이에|예요|출신|국적|사람|인|쪽)` : c,
  ).join("|"),
);
const COUNTRY_KO_G = new RegExp(COUNTRY_KO_RE.source, "g");
const COUNTRIES_EN_G = new RegExp(COUNTRIES_EN.source, "gi");
function mentionsCountry(a: string) {
  return COUNTRY_KO_RE.test(a) || COUNTRIES_EN.test(a);
}

/** 답변 속 국가명 중 가장 긴 것. 없으면 null */
export function findCountry(a: string): string | null {
  const hits = [...a.matchAll(COUNTRY_KO_G), ...a.matchAll(COUNTRIES_EN_G)].map((m) => m[0]);
  return hits.reduce<string | null>((best, h) => (best !== null && best.length >= h.length ? best : h), null);
}

/** 답변 속 국가명 전부 (중복 없이, 나온 순서대로) */
export function findCountries(a: string): string[] {
  return [...new Set([...a.matchAll(COUNTRY_KO_G), ...a.matchAll(COUNTRIES_EN_G)].map((m) => m[0]))];
}

/** 국가명을 뺀 나머지 ("인도"의 "도"가 지역 표현으로 잡히지 않게) */
export function withoutCountry(a: string) {
  return a.replace(COUNTRY_KO_G, " ").replace(COUNTRIES_EN_G, " ");
}

/** 도·주 단위 지역 표현이 들어 있는지 (국가명은 빼고 본다) */
export function mentionsRegion(a: string) {
  return REGION.test(withoutCountry(a));
}

const LEAD_FILLER = /^((저는|제가|아마도|아마|대략|제\s*출신은|출신은|고향은)\s+)+/;
const TAIL_PREDICATE = /(\s*(입니다만|입니다|이에요|예요|이다|습니다|출신|이요|요|[.!?,~…]))+$/;

/** 답변 앞의 "저는/아마"와 끝의 서술어·문장부호만 뗀다. 다른 글자는 바꾸지 않는다 */
export function trimAnswer(a: string) {
  return a.trim().replace(LEAD_FILLER, "").replace(TAIL_PREDICATE, "").replace(/^[\s,·]+/, "").trim();
}

/** "모름/미상" 류 답변 */
export function isUnknownAnswer(a: string) {
  return UNKNOWN.test(a.trim());
}

/** 직전 답변 n개가 모두 "모름"인지 (연속 모름이면 인터뷰를 마무리한다) */
export function endsWithUnknowns(history: readonly { a: string }[], n = 2): boolean {
  return history.length >= n && history.slice(-n).every((p) => isUnknownAnswer(p.a));
}

/** 확인 화면 표시용: 끝의 "입니다/이에요/예요"와 마침표만 뗀다 ("아이다"처럼 낱말 끝 "이다"는 둔다). 비면 원문 그대로 */
export function displayAnswer(a: string): string {
  return a.trim().replace(/(\s*(입니다|이에요|예요|\.))+$/, "") || a;
}

/** "~를 우선 확인하면 될까요?"에 대한 거절 */
export function isNoAnswer(a: string) {
  return /^(아니|아뇨|no\b|필요\s*없|빼|제외|안\s*해)/i.test(a.trim());
}

/** "없음/없어요" 류 (마지막 보완 질문에 더 할 말이 없을 때) */
export function isNothingAnswer(a: string) {
  return /^(없|없음|없어|없습니다|딱히|특별히\s*없|no\b|none|nothing)/i.test(a.trim());
}

export function checkAnswer(kind: QuestionKind, answer: string): CheckResult {
  const a = answer.trim();
  if (!a) return { ok: false };
  if (isGibberish(a)) return { ok: false, hint: "답변을 이해하지 못했어요. 문장으로 다시 적어 주세요." };
  if (UNKNOWN.test(a)) return { ok: true }; // 모르면 모른다고 답할 수 있다

  switch (kind) {
    case "country":
    case "countryRegion":
      // 국가+지역 질문에 국가만 답해도 받는다 — 지역은 다음 질문에서 따로 묻는다(InterviewStep이 country로 기록)
      return mentionsCountry(a)
        ? { ok: true }
        : { ok: false, hint: "출신 국가 이름을 알려 주세요. (예: 가나, 에티오피아) 모르면 ‘모르겠습니다’라고 적어 주세요." };
    case "region":
      return mentionsRegion(a)
        ? { ok: true }
        : { ok: false, hint: "도·주 단위 지역을 알려 주세요. 모르면 ‘모르겠습니다’라고 적어 주세요." };
    case "time":
      return TIME.test(a)
        ? { ok: true }
        : { ok: false, hint: "대략적인 연도로 알려 주세요(예: 2020년). 모르면 ‘모르겠습니다’라고 적어 주세요." };
    case "persecution":
      return PERSECUTION.test(a) && a.length >= 4
        ? { ok: true }
        : { ok: false, hint: "어떤 피해나 위험이 있었는지, 누구에 의한 것인지 알려 주세요. (예: 경찰의 구금, 가족의 강제 결혼 위협)" };
    case "profile":
      return PROFILE.test(a)
        ? { ok: true }
        : { ok: false, hint: "박해와 관련될 수 있는 특성을 범주로 알려 주세요. (예: 기독교 신자, 야당 활동가, 소수 민족) 모르면 ‘모르겠습니다’라고 적어 주세요." };
    case "issue":
      return ISSUE.test(a)
        ? { ok: true }
        : { ok: false, hint: "확인하고 싶은 쟁점을 알려 주세요. (예: 귀국 시 박해 가능성, 경찰의 피해자 보호 실태)" };
    case "confirm":
      return CONFIRM.test(a) || ISSUE.test(a) || PERSECUTION.test(a)
        ? { ok: true }
        : { ok: false, hint: "이 내용을 우선 확인할지 ‘네’ 또는 ‘아니요’로 답해 주세요. 바꾸고 싶으면 원하는 쟁점을 적어 주세요." };
    case "open":
      return hangulSyllables(a) >= 1 || /^(no|none|nothing)$/i.test(a)
        ? { ok: true }
        : { ok: false, hint: "더 확인할 점이 있으면 적어 주세요. 없으면 ‘없음’이라고 적어 주세요." };
  }
}

/** 한 번 답하면 다시 묻지 않는 질문 종류 → 묶음. country·countryRegion은 같은 묶음 */
const ONCE_GROUP: Partial<Record<QuestionKind, string>> = {
  country: "country",
  countryRegion: "country",
  region: "region",
  time: "time",
  persecution: "persecution",
  profile: "profile",
  issue: "issue", // 쟁점 질문은 한 번만 (모름이어도 다시 묻지 않는다)
};

/** 이미 history에 같은 묶음의 답변이 있는 종류인지 (LLM이 되묻는 질문을 버릴 때 쓴다) */
export function isAnsweredKind(kind: QuestionKind, history: readonly { kind: QuestionKind }[]): boolean {
  const g = ONCE_GROUP[kind];
  return g !== undefined && history.some((h) => ONCE_GROUP[h.kind] === g);
}

/** pos부터 아직 답하지 않은 종류의 첫 규칙 질문 위치. 없으면 -1 */
export function nextRuleIndex(rules: readonly { kind: QuestionKind }[], pos: number, history: readonly { kind: QuestionKind }[]): number {
  for (let i = pos; i < rules.length; i++) if (!isAnsweredKind(rules[i].kind, history)) return i;
  return -1;
}

/**
 * 선택지를 나열해 고르게 하는 질문 ("A, B, 또는 C 중 선택", "A 또는 B 중 어느 것").
 * shortcut: 표현 목록 기반이라 다른 말투의 선택지형은 놓친다. 새 표현이 보이면 여기에만 더한다.
 */
const CHOICE_QUESTION = /중(에서)?\s*(하나|선택|골라|고르)|(,|또는|혹은)[^?]*\s중(에서)?\s*(어느|무엇|뭐|택)|또는[^?]*\s중(에서)?\s*[?.]?\s*$/;

export function isChoiceQuestion(q: string): boolean {
  return CHOICE_QUESTION.test(q);
}

function bigrams(s: string): string[] {
  const t = s.toLowerCase().replace(/[^가-힣a-z0-9]/g, "");
  return Array.from({ length: Math.max(t.length - 1, 0) }, (_, i) => t.slice(i, i + 2));
}

/** 두 질문 문장이 거의 같은지 (글자 두 개씩 묶어 겹치는 비율 0.8 이상) */
export function isNearlySame(a: string, b: string): boolean {
  const x = bigrams(a);
  const y = bigrams(b);
  if (!x.length || !y.length) return a.trim() === b.trim();
  const rest = [...y];
  let common = 0;
  for (const g of x) {
    const j = rest.indexOf(g);
    if (j >= 0) {
      common++;
      rest.splice(j, 1);
    }
  }
  return (2 * common) / (x.length + y.length) >= 0.8;
}

/**
 * LLM이 만든 다음 질문을 그대로 쓸지 정한다.
 * - "use": 그대로 쓴다
 * - "issue": 규칙 쟁점 질문(ISSUE_Q)으로 바꾼다 — 쟁점이 비어 있을 때 쟁점·자유 보완 질문은 LLM 문장 대신 규칙 쟁점 문장으로
 * - "rule": 버리고 다음 규칙 질문으로 넘어간다 — 이미 물은 종류, 선택지형, 직전 질문 반복
 * needIssue: missing에 issues가 남아 있는지 (issue·confirm 답변이 생기면 false)
 */
export function screenLlmQuestion(
  next: { question: string; kind: QuestionKind },
  history: readonly { q: string; kind: QuestionKind }[],
  needIssue: boolean,
): "use" | "issue" | "rule" {
  if (isAnsweredKind(next.kind, history)) return "rule";
  // 쟁점이 비어 있으면 쟁점을 자유 보완(open)보다 먼저 묻는다
  if ((next.kind === "issue" || next.kind === "open") && needIssue) return "issue";
  if (isChoiceQuestion(next.question)) return "rule";
  const last = history[history.length - 1];
  if (last && (last.kind === next.kind || isNearlySame(last.q, next.question))) return "rule";
  return "use";
}
