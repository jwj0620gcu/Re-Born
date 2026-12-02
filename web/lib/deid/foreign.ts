/**
 * 한국어·영어 밖 서식의 개인정보 — 페르시아어·아랍어(아랍 문자)와 러시아어·우크라이나어(키릴 문자).
 * 스캔본 글자 인식이 이 문자들을 읽게 됐지만, index.ts의 규칙은 한글·라틴 글자와 한국어·영어 라벨만 안다.
 * - 라벨("الاسم:", "نام خانوادگی:", "Фамилия:") 뒤 값: 이름·생년월일·출생지·주소·번호
 * - 라벨 없는 이름: 키릴 부칭("Иван Иванович")·이니셜("Иванов И.И."), 호칭("السيد", "آقای", "господин") 뒤, 아랍 "… بن …"
 * 날짜·번호는 detectMasks가 아랍·페르시아 숫자를 0-9로 바꾼 글(toAsciiDigits)에서 찾는다.
 * shortcut: 라벨 없이 본문에만 나오는 아랍 문자 이름은 대소문자 구분이 없어 호칭·"بن" 꼴만 잡는다.
 */
import type { MaskType } from "./index";

const AR_LETTER = "\\u0621-\\u063A\\u0641-\\u064A\\u066E-\\u06D3\\u06D5\\u06FA-\\u06FF\\u0750-\\u077F\\uFB50-\\uFDFB\\uFE70-\\uFEFC";
// 모음 부호·위첨자 알리프·늘임 획·ZWNJ(페르시아어 낱말 안 끊김)
const AR_MARK = "\\u064B-\\u065F\\u0670\\u0640\\u200C";
const CY_UP = "А-ЯЁЇІЄҐЎ";
const CY_LOW = "а-яёїієґў";
/** 낱말 경계 판정용 — 이 글자들 사이에서는 이름을 자르지 않는다 */
export const FOREIGN_LETTERS = `${AR_LETTER}${AR_MARK}${CY_UP}${CY_LOW}`;
const LETTER = `A-Za-z${FOREIGN_LETTERS}`;
const AR_WORD = `[${AR_LETTER}][${AR_LETTER}${AR_MARK}]*`;
const CY_CAP = `[${CY_UP}][${CY_UP}${CY_LOW}'ʼ’-]+`;
/** 이름 값 낱말: 아랍·키릴·라틴 글자만(숫자·기호 없음) */
const NAME_WORD_RE = new RegExp(`^[${LETTER}][${LETTER}'ʼ’-]*$`);

/** 아랍·페르시아·전각 숫자 → 0-9. 글자 수가 그대로라 바꾼 글의 위치가 원문 위치와 같다 */
const DIGIT_ZEROS = [0x0660, 0x06f0, 0xff10];
export function toAsciiDigits(s: string): string {
  return s.replace(/[٠-٩۰-۹０-９]/g, (c) => {
    const code = c.charCodeAt(0);
    const zero = DIGIT_ZEROS.find((z) => code >= z && code <= z + 9)!;
    return String(code - zero);
  });
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 라벨 낱말 묶음: 긴 것부터, 낱말 사이 띄어쓰기 여럿 허용, 키릴은 대문자로만 쓴 꼴("ФАМИЛИЯ")도 */
function labelAlt(words: string[]): string {
  const all = [...new Set(words.flatMap((w) => [w, w.toUpperCase()]))].sort((a, b) => b.length - a.length);
  return `(?<![${LETTER}])(?:${all.map((w) => escapeRe(w).replace(/ /g, "[ \\t]+")).join("|")})(?![${LETTER}])`;
}

const NAME_LABELS = [
  // 페르시아어
  "نام و نام خانوادگی", "نام خانوادگی", "نام پدر", "نام مادر", "نام",
  // 아랍어
  "الاسم الكامل", "الاسم الثلاثي", "الاسم الرباعي", "اسم العائلة", "اسم الأب", "اسم الاب", "اسم الأم", "اسم الام", "الاسم", "اسم", "اللقب", "الكنية",
  // 러시아어·우크라이나어
  "Фамилия, имя, отчество", "Фамилия имя отчество", "Фамилия", "Имя", "Отчество", "ФИО", "Ф.И.О.",
  "Прізвище, ім'я, по батькові", "Прізвище", "Ім'я", "Ім’я", "По батькові", "ПІБ", "П.І.Б.",
];
const BIRTH_LABELS = [
  "تاریخ تولد", "تاريخ تولد", "متولد",
  "تاريخ الميلاد", "تاريخ الولادة", "مواليد",
  "Дата рождения", "родился", "родилась", "Дата народження", "народився", "народилася",
];
const PLACE_LABELS = [
  "محل تولد", "محل سکونت", "محل اقامت", "آدرس", "نشانی",
  "مكان الميلاد", "محل الميلاد", "مكان الولادة", "مكان الإقامة", "محل الإقامة", "العنوان",
  "Место рождения", "Место жительства", "Адрес", "Місце народження", "Місце проживання", "Адреса",
];
const ID_LABELS = [
  "کد ملی", "شماره ملی", "شماره شناسنامه", "الرقم الوطني", "رقم الهوية", "الرقم القومي",
  "Идентификационный номер", "ИНН", "РНОКПП",
];
const PASSPORT_LABELS = ["شماره گذرنامه", "شماره پاسپورت", "رقم جواز السفر", "رقم الجواز", "Номер паспорта", "Паспорт"];
const PHONE_LABELS = ["شماره تماس", "شماره تلفن", "تلفن", "موبایل", "رقم الهاتف", "الهاتف", "الجوال", "Телефон"];
/** 다른 칸이 시작하는 낱말 — 이름 값이 여기서 끝난다("الاسم: محمد علي تاريخ الميلاد: …") */
const FIELD_WORDS = new Set(
  [
    ...[...NAME_LABELS, ...BIRTH_LABELS, ...PLACE_LABELS, ...ID_LABELS, ...PASSPORT_LABELS, ...PHONE_LABELS].map((l) => l.split(/[ ,]/)[0]),
    "تاريخ", "مكان", "محل", "رقم", "الجنسية", "الجنس", "الديانة", "المهنة", "تاریخ", "شماره", "ملیت", "تابعیت", "جنسیت", "مذهب", "دین", "شغل",
    "Дата", "Место", "Пол", "Гражданство", "Национальность", "Номер", "Стать", "Громадянство", "Місце",
  ].map((w) => w.toLowerCase()),
);

const COLON = "[ \\t]*[:：][ \\t]*";
const YEAR = "(?:13|14|19|20)\\d{2}"; // 이란력(13xx·14xx)·이슬람력(14xx)·서기
const MONTHS = [
  // 아랍어(이집트·걸프 / 레반트·이라크)
  "يناير", "فبراير", "مارس", "أبريل", "ابريل", "إبريل", "مايو", "يونيو", "يوليو", "أغسطس", "اغسطس", "سبتمبر", "أكتوبر", "اكتوبر", "نوفمبر", "ديسمبر",
  "كانون الثاني", "شباط", "آذار", "اذار", "نيسان", "أيار", "ايار", "حزيران", "تموز", "آب", "اب", "أيلول", "ايلول", "تشرين الأول", "تشرين الاول", "تشرين الثاني", "كانون الأول", "كانون الاول",
  // 페르시아어(이란력 / 서기)
  "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند",
  "ژانویه", "فوریه", "آوریل", "مه", "ژوئن", "ژوئیه", "اوت", "سپتامبر", "اکتبر", "نوامبر", "دسامبر",
].sort((a, b) => b.length - a.length);
const CY_MONTH = "(?:[Яя]нвар|[Фф]еврал|[Мм]арт|[Аа]прел|[Мм]а[йя]|[Ии]юн|[Ии]юл|[Аа]вгуст|[Сс]ентябр|[Оо]ктябр|[Нн]оябр|[Дд]екабр|[Сс]іч|[Лл]ют|[Бб]ерез|[Кк]віт|[Тт]рав|[Чч]ерв|[Лл]ип|[Сс]ерп|[Вв]ерес|[Жж]овт|[Лл]истопад|[Гг]руд)[а-яёії]*";
const MONTH = `(?:${MONTHS.map((m) => m.replace(/ /g, "[ \\t]+")).join("|")}|${CY_MONTH})`;
const DATE =
  `${YEAR}[ \\t]*[./\\-][ \\t]*\\d{1,2}[ \\t]*[./\\-][ \\t]*\\d{1,2}` +
  `|\\d{1,2}[ \\t]*[./\\-][ \\t]*\\d{1,2}[ \\t]*[./\\-][ \\t]*${YEAR}` +
  `|\\d{1,2}[ \\t]+${MONTH}[ \\t]+${YEAR}`;

type Hit = { type: MaskType; value: string; start: number };

/** 라벨 뒤 같은 줄 값 — 이름은 이름 낱말이 끝나는 곳, 주소는 다음 칸 라벨 앞에서 자른다 */
const NAME_LABEL_RE = new RegExp(`(?:${labelAlt(NAME_LABELS)})${COLON}([^\\n:：|;؛]{2,80})`, "g");
const PLACE_LABEL_RE = new RegExp(`(?:${labelAlt(PLACE_LABELS)})${COLON}([^\\n|;؛]{2,80})`, "g");
const VALUE_RES: { type: MaskType; re: RegExp }[] = [
  { type: "생년월일", re: new RegExp(`(?:${labelAlt(BIRTH_LABELS)})(?:${COLON}|[ \\t]+)(?:в[ \\t]+|في[ \\t]+)?(${DATE})(?!\\d)`, "g") },
  { type: "주민번호", re: new RegExp(`(?:${labelAlt(ID_LABELS)})${COLON}((?=[A-Z0-9 -]*\\d)[A-Z0-9][A-Z0-9 -]{4,19}[A-Z0-9])(?![A-Za-z0-9])`, "g") },
  { type: "여권번호", re: new RegExp(`(?:${labelAlt(PASSPORT_LABELS)})${COLON}((?=[A-ZА-Я0-9 -]*\\d)[A-ZА-Я0-9][A-ZА-Я0-9 -]{4,15}[A-ZА-Я0-9])(?![A-Za-zА-Яа-я0-9])`, "g") },
  { type: "연락처", re: new RegExp(`(?:${labelAlt(PHONE_LABELS)})${COLON}(\\+?\\d[\\d \\-()]{6,20}\\d)`, "g") },
];

/** 라벨 없는 이름 */
const PATRONYMIC = `[${CY_UP}][${CY_LOW}]+(?:ович|евич|ьич|ич|овна|евна|ична|инична|івна|ївна)`;
const NO_LETTER_BEFORE = `(?<![${LETTER}])`;
const NO_LETTER_AFTER = `(?![${LETTER}])`;
const BARE_NAME_RES: RegExp[] = [
  // "Иванов Иван Иванович", "Иван Иванович", "Иван Иванович Иванов"
  new RegExp(`${NO_LETTER_BEFORE}((?:${CY_CAP}[ \\t]+){1,2}${PATRONYMIC}(?:[ \\t]+${CY_CAP})?)${NO_LETTER_AFTER}`, "g"),
  // "Иванов И.И.", "И. И. Иванов"
  new RegExp(`${NO_LETTER_BEFORE}(${CY_CAP}[ \\t]+[${CY_UP}]\\.[ \\t]?[${CY_UP}]\\.|[${CY_UP}]\\.[ \\t]?[${CY_UP}]\\.[ \\t]?${CY_CAP})`, "g"),
  // 키릴 호칭 "господин Иванов", "пан Шевченко" — "гражданин"는 나라 이름("гражданин России")이 뒤따라 넣지 않았다
  new RegExp(`${NO_LETTER_BEFORE}(?:[Гг]осподин|[Гг]оспожа|[Гг]-н|[Гг]-жа|[Пп]ан|[Пп]ані)\\.?[ \\t]+(${CY_CAP}(?:[ \\t]+${CY_CAP}){0,2})${NO_LETTER_AFTER}`, "g"),
  // 아랍 계보 "محمد بن علي"
  new RegExp(`${NO_LETTER_BEFORE}(${AR_WORD}[ \\t]+(?:بن|بنت|ابن)[ \\t]+${AR_WORD})${NO_LETTER_AFTER}`, "g"),
];
/** 아랍·페르시아 호칭 뒤 1~3낱말 — 동사·조사(قال, گفت, در …)에서 끊는다 */
const AR_TITLE_RE = new RegExp(`${NO_LETTER_BEFORE}(?:السيد|السيدة|السید|آقای|جناب)[ \\t]+(${AR_WORD}(?:[ \\t]+${AR_WORD}){0,2})`, "g");
const AR_STOP = new Set([
  "قال", "قالت", "إن", "ان", "أن", "في", "من", "على", "عن", "الى", "إلى", "و", "هو", "هي", "كان", "كانت", "الذي", "التي", "مع",
  "الرئيس", "الوزير", "المدير", "القاضي", "النائب", "المحامي",
  "گفت", "که", "به", "از", "در", "را", "با", "است", "بود", "و", "این", "آن", "رئیس", "وزیر", "مدیر", "قاضی", "وکیل",
]);

/** 값 앞쪽의 이름 낱말(최대 5개)만 — 다음 칸 라벨·숫자·기호에서 끝난다. 원문 간격을 지킨 길이를 돌려준다 */
function nameRun(v: string, stop: (w: string) => boolean, max = 5): string {
  let end = 0;
  let n = 0;
  for (const w of v.matchAll(/\S+/g)) {
    if (n === max || !NAME_WORD_RE.test(w[0]) || stop(w[0])) break;
    end = w.index + w[0].length;
    n++;
  }
  return v.slice(0, end);
}
const isField = (w: string) => FIELD_WORDS.has(w.toLowerCase());

/** 주소 값을 같은 줄의 다음 칸 라벨("… تاريخ الميلاد: …") 앞에서 자른다 */
const NEXT_FOREIGN_LABEL_RE = new RegExp(`[ \\t]+(?:${labelAlt([...NAME_LABELS, ...BIRTH_LABELS, ...PLACE_LABELS, ...ID_LABELS, ...PASSPORT_LABELS, ...PHONE_LABELS])})${COLON}`);

/** text는 숫자를 바꾼 글(toAsciiDigits) — 위치는 원문과 같다 */
export function foreignValues(text: string): Hit[] {
  const out: Hit[] = [];
  const push = (type: MaskType, value: string, start: number) => {
    const v = value.trimEnd();
    if (v.trim().length >= 2) out.push({ type, value: v, start });
  };
  for (const m of text.matchAll(NAME_LABEL_RE)) {
    const v = m[1];
    push("이름", nameRun(v, isField), m.index + m[0].length - v.length);
  }
  for (const m of text.matchAll(PLACE_LABEL_RE)) {
    const v = m[1];
    const cut = v.search(NEXT_FOREIGN_LABEL_RE);
    push("주소", cut === -1 ? v : v.slice(0, cut), m.index + m[0].length - v.length);
  }
  for (const { type, re } of VALUE_RES)
    for (const m of text.matchAll(re)) push(type, m[1], m.index + m[0].length - m[1].length);
  for (const re of BARE_NAME_RES)
    for (const m of text.matchAll(re)) push("이름", m[1], m.index + m[0].indexOf(m[1]));
  for (const m of text.matchAll(AR_TITLE_RE)) {
    const run = nameRun(m[1], (w) => AR_STOP.has(w) || isField(w), 3);
    push("이름", run, m.index + m[0].length - m[1].length);
  }
  return out;
}

/** 이름 일부를 따로 가릴 낱말: 아랍 문자 4글자 이상(3글자 "علي"는 전치사 "على"의 흔한 철자와 같다)·키릴 대문자 3글자 이상 */
const AR_PART_STOP = new Set(["عبد", "ابن", "بنت", "ابو", "أبو", "الله"]);
export function isForeignNamePart(t: string): boolean {
  if (new RegExp(`^[${CY_UP}][${CY_LOW}${CY_UP}'ʼ’-]{2,}$`).test(t)) return true;
  return new RegExp(`^${AR_WORD}$`).test(t) && t.replace(/[ً-ٰٟـ‌]/g, "").length >= 4 && !AR_PART_STOP.has(t);
}
