/**
 * 브라우저 내 비식별화 + 로컬 추출.
 *
 * 원칙:
 * - 여기서 하는 일은 모두 브라우저에서 실행된다. 원본은 서버로 보내지 않는다.
 * - 완벽한 개인정보 제거를 보장하지 않는다. 자동 탐지 + 사용자 확인/추가 마스킹의 조합이다.
 * - 추출은 LLM이 아니라 키워드/패턴 휴리스틱이다(조사 에이전트 백엔드 연결 전 임시).
 *   찾지 못한 값은 추측하지 않고 비운다 → 호출부에서 '확인 필요'로 표시.
 */

import { docxText, HwpLockedError, hwpText, hwpxText } from "@/lib/docText";
import { imageCanvas, type FileOcr, type Ocr, type OcrPage } from "@/lib/ocr";
import { findCountries, findCountry } from "@/lib/interview/questionCheck";
import { transliteratedNames } from "./translit";
import { FOREIGN_LETTERS, foreignValues, isForeignNamePart, toAsciiDigits } from "./foreign";

export const MASK_TYPES = ["이름", "연락처", "이메일", "주민번호", "생년월일", "여권번호", "사업자번호", "사건번호", "주소", "기타", "직접"] as const;

export type MaskType = (typeof MASK_TYPES)[number];

/** 자리표시자: 자동 탐지 "[이름1]"·"[연락처2]"… 와 수동 "[가림12]" */
const PLACEHOLDER_RE = new RegExp(`\\[(?:${MASK_TYPES.join("|")}|가림)\\d+\\]`, "g");

export interface Mask {
  id: string;
  type: MaskType;
  original: string;
  placeholder: string;
  enabled: boolean;
  source: "auto" | "manual";
  count: number;
  /** 미리보기에서 그 자리를 골라 가린 것: 문서 전체에서 이 글자의 nth(0부터) 등장 한 곳만 가린다. 없으면 모든 등장 */
  nth?: number;
}

/**
 * 법원 사건부호 닫힌 목록. 한글 아무거나 받으면 "2020 도 300명" 같은 글을 잡으므로 흔한 부호만 둔다.
 * 긴 부호가 먼저 오도록 정렬해 "재누"가 "누"보다 먼저 맞게 한다.
 */
const CASE_CODES = [
  "가합", "가단", "가소", "구합", "구단", "구", "누", "두", "나", "다", "라", "마",
  "카합", "카단", "카기", "노", "도", "고합", "고단", "고정", "고약", "초", "재누", "재두", "재나", "재다",
  "형제", "드합", "드단", "느합", "느단", "하단", "하면", "회합", "회단",
].sort((a, b) => b.length - a.length);
const CASE_CODE = `(?:${CASE_CODES.join("|")})`;
/**
 * 사건번호: 연도 4자리 + 부호 + 일련번호. 붙여 쓰면 번호 1~6자리, 공백이 끼면 번호 3~6자리 + 뒤에 단위 글자 금지
 * ("2020 도 30명" 오탐 방지). 공백은 [ \t]만 — 줄바꿈을 넘으면 applyMasks가 원문을 못 찾는다.
 * "2020년 3월"은 "년"이 부호 목록에 없어 잡히지 않는다.
 */
const CASE_NO_RE = new RegExp(
  `(?<!\\d)(?:(?:19|20)\\d{2}${CASE_CODE}\\d{1,6}|(?:19|20)\\d{2}[ \\t]*${CASE_CODE}[ \\t]*\\d{3,6}(?![ \\t]*[명건원개회차번%]))(?!\\d)`,
  "g",
);

/** 호칭 뒤 라벨 없는 이름("신청인 김가상은")용 흔한 성씨. 두 글자 성은 앞에 둔다. */
const SURNAMES_2 = ["남궁", "제갈", "선우", "황보", "독고", "사공", "서문"];
const SURNAMES_1 =
  "김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진나지엄채원천방공현함변염여추소석선설마길연위표명반왕금옥육맹탁국";
const HONORIFICS = ["피신청인", "신청인", "피청구인", "청구인", "원고", "피고인", "피고", "대리인", "변호사", "증인", "참고인"];
/**
 * 호칭 다음 낱말이 성씨로 시작해도 이름이 아닌 일반어. "신청인 가족과", "원고 측은" 같은 글을 거른다.
 * shortcut: 목록 기반이라 빠진 일반어(성씨 글자로 시작하는 2~3글자 명사)는 이름으로 잡힌다 — 오탐이 보고되면 여기에 더한다.
 * 목록의 한계: 낱말과 같은 두 글자 실명(예: 성 '신' + '앙')은 놓친다. 목록 낱말 + 된/될/한/할/적("구속된")도
 * 거르므로(isNameStopword) 그런 세 글자 실명도 놓친다. 4글자 이상 활용형("위협적인")은 원래 안 잡힌다.
 * 목록을 계속 늘리기보다 형태소 분석으로 바꿀 시점은 오탐 보고가 목록 추가로 감당 안 될 때.
 */
const NAME_STOPWORDS = new Set([
  "가족", "본인", "측", "대리인", "변호사", "이름", "성명", "주소", "연락처", "정보", "진술", "주장", "조사", "신청", "청구",
  "이후", "이전", "이외", "이상", "이하", "이유", "이미", "이번", "이사", "이송", "정도", "정부", "정치", "정당", "한국",
  "한편", "전부", "전원", "전에", "전체", "모두", "본국", "신분", "신원", "신고", "신변", "안전", "강제", "구금", "고문", "문제",
  "사건", "소송", "소속", "주거", "주민", "유일", "유족", "우려", "진행", "진실", "차량", "남편", "남성", "여성",
  "부모", "자녀", "배우자", "형제", "자매", "자신", "모친", "부친", "명의", "석방", "성별", "심문", "심사", "출석", "출신",
  "연락", "방문", "공무원", "등은", "등이", "등의", "등",
  // 난민·행정 서류에 흔한 일반어 (성씨 글자로 시작)
  "국적", "국가", "국민", "국내", "국외", "고향", "고국", "고통", "고용", "구속", "구타", "위협", "위험", "위해",
  "박해", "박탈", "나이", "노동", "한국인", "정치적", "정권", "정신", "전쟁", "조직", "조직원", "마을", "마약",
  "신체", "신앙", "신념", "장애", "주변", "사실", "차별", "성적", "소수", "민족", "반정부", "이민", "이혼",
  "공포", "공격", "현지", "최근", "송환", "강요", "양심", "명예",
  // 띄어쓰기 없이 읽힌 글에서 호칭 뒤에 붙는 일반어("신청인신문결과", "신청인진정성이")
  "신문", "진정", "진정성", "전남편", "전처", "면담", "서면", "소명",
  // 이름 칸에 이름 대신 적는 말("성명 불상", "이름 기재 생략")
  "불상", "미상", "기재", "생략", "없음", "해당", "비공개",
  // 법조문 인용("공포로 인하여 국적국의 보호를")·"(신청인)처럼"
  "국적국", "처럼",
]);
const isNameStopword = (w: string) =>
  NAME_STOPWORDS.has(w) || (w.length === 3 && NAME_STOPWORDS.has(w.slice(0, 2)) && "된될한할적".includes(w[2]));
/** 한글 이름 값: 복성 + 1~2자, 또는 단성 + 1~2자(최소 일치 — 뒤에 씨·조사가 붙어도 이름만 잡는다) */
const NAME_BODY = `(?:${SURNAMES_2.join("|")})[가-힣]{1,2}?|[${SURNAMES_1}][가-힣]{1,2}?`;
const NAME_END = `(?=씨?(?:님|은|는|이|가|을|를|의|에게|과|와|도|로|에|이다|입니다)?(?:[\\s,.)）·:;\\]]|$))`;
const NAME_VALUE = `(${NAME_BODY})${NAME_END}`;
// 호칭 뒤는 띄어쓰기 또는 괄호("원고(김철수)")
const NAME_RE = new RegExp(`(?:${HONORIFICS.join("|")})(?:[ \\t]+|[ \\t]*[(（][ \\t]*)${NAME_VALUE}`, "g");


/** 값 자체를 찾는 패턴 (라벨 없이도 매칭) */
const VALUE_PATTERNS: { type: MaskType; re: RegExp }[] = [
  { type: "이메일", re: /[\w.+-]+@[\w-]+\.[\w.-]{2,}/g },
  // 주민번호(뒷자리 1~4) + 외국인등록번호(5~8) — 같은 종류로 가린다
  { type: "주민번호", re: /\b\d{6}[-–\s]?[1-8]\d{6}\b/g },
  { type: "사건번호", re: CASE_NO_RE },
  { type: "연락처", re: /(?:\+?\d{1,3}[-\s]?)?01[016789][-\s]?\d{3,4}[-\s]?\d{4}\b/g },
  // 유선(02-123-4567)·국제(+82-10-0000-0000)·괄호 국번((010) 0000-0000)·점 구분(010.0000.0000). 구분자가 있어야 잡는다.
  {
    type: "연락처",
    re: /(?<![\d.])(?:\+\d{1,3}[-.\s]?\(?0?\d{1,2}\)?[-.\s]?\d{3,4}[-.\s]?\d{4}|\(0\d{1,2}\)[ \t]?\d{3,4}[-.]\d{4}|0(?:2|[3-6]\d|1[016789]|70)[-.]\d{3,4}[-.]\d{4})(?!\d)/g,
  },
  // 팩스 머리줄 "… From: To:0312345678 Page:1/6": 라벨 바로 뒤 0으로 시작하는 9~11자리만 (날짜·Page는 두기). OCR은 0을 "@"로도 읽는다
  { type: "연락처", re: /(?<=\b(?:To|From|Fax|FAX|TEL|Tel)[ \t]*[:.]?[ \t]*)[0@]\d{8,10}(?!\d)/g },
  { type: "여권번호", re: /\b[A-Z]{1,2}\d{7,8}\b/g },
  // 사업자등록번호 (000-00-00000)
  { type: "사업자번호", re: /\b\d{3}-\d{2}-\d{5}\b/g },
];

/**
 * 라벨 글자 사이 띄어쓰기를 허용한다: "성명" → 성[ \t]*명.
 * 증명서·등록증은 칸을 맞추려고 "성      명 :", "생 년 월 일 :"처럼 글자를 띄워 쓴다. 줄바꿈은 넘지 않는다.
 */
function spaced(word: string): string {
  return [...word].map(escapeRe).join("[ \\t]*");
}
const labels = (...words: string[]) => words.map(spaced).join("|");

/** 생년월일 값: 2004년 5월 18일 · 2004 년 05 월 18 일 · 2004.05.18 · 2004-05-18 · 18/05/2004 */
const BIRTH_MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?";
const BIRTH_DATE =
  "(?:19|20)\\d{2}[ \\t]*(?:년|[.\\-/])[ \\t]*\\d{1,2}[ \\t]*(?:월|[.\\-/])[ \\t]*\\d{1,2}(?:[ \\t]*일)?" +
  "|\\d{1,2}[ \\t]*[.\\-/][ \\t]*\\d{1,2}[ \\t]*[.\\-/][ \\t]*(?:19|20)\\d{2}" +
  // 영문 날짜 "15 March 1990"·"March 15, 1990"·"15-Mar-1990"
  `|\\d{1,2}(?:st|nd|rd|th)?[ \\t.\\-/]+${BIRTH_MONTH}[ \\t.,\\-/]+(?:19|20)\\d{2}` +
  `|${BIRTH_MONTH}[ \\t.]+\\d{1,2}(?:st|nd|rd|th)?,?[ \\t]+(?:19|20)\\d{2}`;

/** 콜론 없는 이름 라벨("성 명 홍길동"): 값이 한글 이름 꼴일 때만 — "성명 불상의" 같은 글은 거른다 */
const BARE_NAME_LABEL_RE = new RegExp(`(?:${labels("이름", "성명")})[ \\t]+${NAME_VALUE}`, "g");

/**
 * 띄어쓰기 없이 읽힌 글용 — OCR은 "신청인홍길동은2019년입국…"처럼 낱말을 붙여 읽는다.
 * 붙은 글에서는 띄어쓰기로 이름 끝을 못 정하므로 이름 뒤에 조사가 와야 한다(라벨 뒤는 다음 칸 라벨·숫자·줄 끝도).
 * - 호칭·라벨 바로 뒤 "이"는 조사로 본다("신청인이본국에서…", "이름이다") — 이 경로에서는 이씨 성을 놓친다.
 * - 앞 두 글자가 일반어면 거른다("신청인진술서는", "원고정부는") — isGluedNameStopword.
 */
const NEXT_FIELD = labels(
  "국적", "성별", "생년월일", "주소", "연락처", "전화", "직업", "나이", "여권번호", "외국인등록번호", "주민등록번호", "입국일", "종교", "민족", "출생지",
);
const PARTICLE = "씨?(?:님|은|는|이|가|을|를|의|에게|과|와|도|로|에)";
const GLUED_NAME_RE = new RegExp(`(?:${HONORIFICS.join("|")})(?!이)(${NAME_BODY})(?=${PARTICLE})`, "g");
const GLUED_LABEL_NAME_RE = new RegExp(
  `(?:${labels("이름", "성명")})(?!이)(${NAME_BODY})(?=${PARTICLE}|${NEXT_FIELD}|[ \\t]*(?:\\d|\\r?\\n|$))`,
  "g",
);
/** 호칭에 붙은 대문자 영문 이름("신청인KIMGAJJA는") — 대문자 3자 이상 한 낱말도 받는다 */
const GLUED_EN_NAME_RE = new RegExp(
  `(?:${HONORIFICS.join("|")})(?:[ \\t]*[:：])?[ \\t]*([A-Z][A-Z'-]{2,}(?:[ \\t]+[A-Z][A-Za-z'-]*){0,3})(?=[ \\t]*(?:${PARTICLE}|귀하))`,
  "g",
);
const isGluedNameStopword = (w: string) => isNameStopword(w) || isNameStopword(w.slice(0, 2));

/** 영문 이름: 대문자로 시작하는 낱말 2~4개("JOHN DOE", "Hong Gil-dong"). 한 낱말 약어("UNHCR")는 받지 않는다. */
// 성 뒤 쉼표("HASSAN, Mohammed Ali")도 받는다 — 영문 서식은 성을 먼저 쓰고 쉼표로 나눈다
const EN_NAME = `[A-Z][A-Za-z'-]*,?(?:[ \\t]+[A-Z][A-Za-z'-]*){1,3}`;
/** 이미 잡힌 이름 바로 뒤 괄호 속 다른 표기: 영문("김가짜 (KIM GAJJA)") 또는 한글 음역("(무함마드 알리 하산)"). "(이하 …)"·일반어는 거른다 */
const PAREN_EN_NAME_RE = new RegExp(`^[ \\t]*[(（][ \\t]*(${EN_NAME}|[가-힣]{2,}(?:[ \\t]+[가-힣]{2,}){0,4})[ \\t]*[)）]`);

/**
 * 한·영 병기 서식("1. 성명(Name in Full) 홍길동", "4. 대한민국 내 주소(Address in Korea)" 다음 줄 "인천…").
 * 라벨 뒤 영어 괄호를 건너뛰고, 콜론은 없어도 되며, 값은 같은 줄 또는 바로 다음 줄. 다음 줄이 서식 항목("5. 국적…")이면 값이 아니다.
 * 스캔 OCR은 한글 라벨을 자주 망가뜨리고("성명"→"M9") 영어 괄호는 남기므로 영어 괄호만으로도 라벨로 본다.
 */
// 대괄호 꼴은 안에 형식 괄호가 든다: "생년월일[Date of Birth(YY-MM-DD)]"
const EN_PAREN = `[ \\t]*(?:[(（][ \\t]*[A-Za-z][A-Za-z .,'/-]*[)）]|\\[[ \\t]*[A-Za-z][^\\]\\n]{0,40}\\])`;
/** 영어 괄호 라벨 "(Name in Full)"·"(Address in Korea)" */
const enLabel = (word: string) => `[(（][ \\t]*${word}\\b[^)）\\n]{0,60}[)）]`;
/** "(Date of Birth)"·"(Date of Application for …)" — OCR이 "Date"를 망가뜨려도 "of …"로 찾는다 */
const enLabelOf = (word: string) => `[(（][^)）\\n]{0,12}\\bof[ \\t]+${word}\\b[^)）\\n]{0,60}[)）]`;
const FORM_EN = "(?:Name|Date|Nationality|Address|Sex|Gender|Passport|Phone|Tel|Occupation|Religion)\\b";
/** 줄 첫머리가 서식 항목(번호 "5."·OCR "5," 또는 "국적(Nationality)" 꼴 라벨) — 값·주소 둘째 줄로 받지 않는다 */
const FORM_ITEM = `(?:\\d{1,2}[.,)][ \\t]|[가-힣][가-힣 \\t]{0,14}[(（][ \\t]*${FORM_EN}|[(（][ \\t]*${FORM_EN})`;
const FORM_ITEM_RE = new RegExp(`^${FORM_ITEM}`);
const FORM_SEP = `[ \\t]*[:：]?[ \\t]*(?:\\r?\\n[ \\t]*)?(?!${FORM_ITEM})`;
/**
 * 한·영 병기 날짜 "2099 년(Year) 12 월(Month) 30 일(Day)". (Year)·(Month)가 있어야 하고,
 * OCR이 년·월·일을 다른 글자로 읽거나("12 B (Month)") (Year)·(Day)를 숫자로 읽어도("(2099)") 받는다.
 */
const KO_UNIT = (u: string) => `[ \\t]*(?:${u}|[^\\d\\s(（,.;]{1,2})?[ \\t]*`;
const DATE_KO_EN =
  `(?:19|20)\\d{2}${KO_UNIT("년")}[(（][ \\t]*(?:Year|\\d{4})[ \\t]*[)）][ \\t]*\\d{1,2}${KO_UNIT("월")}[(（][ \\t]*Month[ \\t]*[)）][ \\t]*\\d{1,2}` +
  `(?:${KO_UNIT("일")}(?:[(（][ \\t]*[A-Za-z0-9]{1,4}[ \\t]*[)）])?)?`;
/** 서식 라벨 뒤 이름 — 영문 이름 또는 한글 낱말(외국인 이름 음역은 성씨 목록에 없다. OCR이 음절을 띄우거나 쉼표를 끼워도) */
const FORM_NAME_RE = new RegExp(
  // 괄호 바로 뒤 조사+띄어쓰기("(Name of the organization)는 …")는 문장이지 값이 아니다
  `(?:(?:${labels("이름", "성명")})${EN_PAREN}|${enLabel("Name")})${FORM_SEP}(?![은는이가을를의도와과로][ \\t])(${EN_NAME}|[가-힣]+(?:[ ,.·]{1,2}[가-힣]+){0,5})`,
  "g",
);

/**
 * 이름 라벨 뒤 대문자 영문 이름 — 콜론 없이 띄우거나 낱말을 붙여 읽어도("신청인성명 KIMGAJJA", "성명 KIM GAJJA").
 * 머리글 "성명 NAME"처럼 서식 영어 낱말은 이름이 아니다.
 */
const LABEL_CAPS_NAME_RE = new RegExp(
  `(?:${labels("이름", "성명")})[ \\t]*[:：]?[ \\t]*(?!(?:NAME|FULL|DATE|SEX|GENDER|NATIONALITY|ADDRESS)\\b)([A-Z][A-Z'-]{2,}(?:[ \\t]+[A-Z][A-Z'-]*){0,4})(?![A-Za-z])`,
  "g",
);

/**
 * 난민 불인정 결정통지서: 제목 "NOTICE ON …" 바로 다음 줄의 대문자 2~5낱말이 받는 사람 영문 이름이다("… 귀하").
 * OCR은 "귀하"를 "aaa"·"| aa"로 읽거나 낱말 사이에 "|"·"!"를 끼운다 — 그래서 귀하 대신
 * 다음 줄이 "(Name in Full)" 라벨(OCR이 여는 괄호를 놓친 "1. Name in Full)"도)이거나 같은 줄에 귀하가 있을 때만 가린다.
 * 줄 끝 꼬리는 남긴다: 귀하를 숫자·소문자로 읽은 "73"·"71t"·"2l" 낱말 하나 + 대문자·숫자 없는 6자 이내.
 * 첫 낱말은 OCR이 숫자·소문자·"@"로 읽기도 한다("99999 HONG GILDONG 귀하") — 첫 낱말만 영숫자 아무거나 받는다.
 */
const NOTICE_NAME_RE = new RegExp(
  `(?:^|\\n)[^\\n]*NOTICE[ \\t]+ON\\b[^\\n]*\\n[ \\t]*([A-Za-z0-9@][A-Za-z0-9@'-]*(?:[ \\t|!\\[\\].,:;]+[A-Z][A-Z'-]*){1,4})` +
    `(?=(?:[ \\t]+[\\da-z][\\da-z.,'|]{0,3})?[^A-Z\\d\\n]{0,6}\\n[^\\n]*(?:[(（][ \\t]*|\\d[.,][ \\t]*)Name\\b|[ \\t]*귀하)`,
  "g",
);
/** "원고 아무개 가나다(이하 '원고'라 합니다)": 정의 괄호 앞 1~2낱말은 이름 — 외국인 이름 음역은 성씨 목록·3글자 제한에 안 맞는다 */
const ALIAS_NAME_RE = new RegExp(
  `(?:원고|신청인|청구인)[ \\t]+(${EN_NAME}|[가-힣]{2,10}(?:[ \\t]+[가-힣]{2,10})?)(?=[ \\t]*[(（][ \\t]*이하[ \\t]*['‘"“][ \\t]*(?:원고|신청인|청구인))`,
  "g",
);

/**
 * 라벨 뒤 띄어 쓴 한글 이름("성명: 아무개 가나다", OCR "성명: 홍 길 동") — 2~4낱말이 그 줄 값 전체일 때만.
 * 뒤에 줄 끝·구분 기호·다음 라벨(한 낱말 "국적:" 또는 글자를 띄운 "생 년 월 일 :")이 와야 하고, 다음 라벨 글자는 값에 넣지 않는다.
 * 문장이 이어지면("이름: 홍길동 씨는 …") 한 낱말 패턴으로 넘긴다. 값 모양은 koNameValue가 한 번 더 본다.
 */
const KO_NEXT_LABEL = `(?:[가-힣A-Za-z]{2,10}|[가-힣](?:[ \\t]+[가-힣])+)[ \\t]*[:：]`;
const KO_LABEL_NAME =
  `[가-힣]+(?:[ \\t]+(?!${KO_NEXT_LABEL})[가-힣]+){1,3}` +
  `(?=[ \\t]*(?:$|\\r?\\n|[,;/(（])|[ \\t]+${KO_NEXT_LABEL})`;

/**
 * KO_LABEL_NAME 값이 이름 꼴인지: 모두 한 글자(OCR이 띄운 "홍 길 동")이거나, 첫 낱말만 한 글자 성("김 철수")이고 나머지는 두 글자 이상.
 * "알 수 없음"·"는 주장한다" 같은 글은 거른다. 아니면 첫 낱말만 쓴다(예전과 같다).
 */
function koNameValue(v: string): string {
  const t = v.split(/[ \t]+/);
  const single = (w: string) => w.length === 1;
  const ok =
    !t.some(isNameStopword) &&
    !/^[은는이가을를의도와과로]$/.test(t[0]) &&
    (t.every(single) || (t.slice(1).every((w) => !single(w)) && (!single(t[0]) || SURNAMES_1.includes(t[0]))));
  return ok ? v : t[0];
}

/**
 * 붙여 읽힌 라벨 값에서 다음 칸을 잘라낸다: "홍길동국적:이집트" → "홍길동", "홍길동생년월일1990…" → "홍길동".
 * 아는 칸 이름이 없으면 콜론 앞까지만 둔다(칸 이름 글자가 함께 가려지는 쪽이 이름이 새는 쪽보다 낫다).
 */
function cutAtNextField(v: string): string {
  const field = v.search(new RegExp(`(?:${NEXT_FIELD})[ \\t]*(?:[:：]|\\d)`));
  if (field > 0) return v.slice(0, field);
  const colon = v.search(/[:：]/);
  return colon > 0 ? v.slice(0, colon) : v;
}

/**
 * 콜론 없는 이름 라벨 뒤 줄 전체가 한글 낱말 1~4개("성 명 아무개 가나다") — 외국인 이름 음역은 성씨 목록에 없어 NAME_VALUE가 못 잡는다.
 * 줄 끝까지가 값이어야 하고, 낱말이 일반어·다른 칸 이름이면 거른다(표 머리글 "성명 국적 생년월일") — isLineName.
 */
const LINE_NAME_RE = new RegExp(`(?:^|\\n)[ \\t]*(?:${labels("이름", "성명")})[ \\t]+([가-힣]{2,}(?:[ \\t]+[가-힣]{2,}){0,3})[ \\t]*(?=\\r?\\n|$)`, "g");
const FIELD_WORDS = new Set(["국적", "성별", "생년월일", "주소", "연락처", "전화", "직업", "나이", "여권번호", "등록번호", "입국일", "종교", "민족", "출생지", "소속", "직위", "비고", "서명", "날짜", "번호"]);
// 문장("성명 불상의 남성이 찾아왔다")도 거른다: 일반어로 시작하는 낱말("불상의"), 네 글자 넘는 서술어("찾아왔다")
const isLineName = (v: string) =>
  !v.split(/[ \t]+/).some((w) => isGluedNameStopword(w) || FIELD_WORDS.has(w) || (w.length >= 4 && /[다요음함됨]$/.test(w)));
/** 영문 호칭 뒤 이름 "Mr. GAJJA KIM", "Dr. Hassan" — 한 낱말도 받는다 */
const EN_ONE_OR_MORE = `[A-Z][A-Za-z'-]{1,}(?:,?[ \\t]+[A-Z][A-Za-z'-]*){0,3}`;
const EN_TITLE_NAME_RE = new RegExp(`(?<![A-Za-z])(?:Mr|Mrs|Ms|Miss|Dr)\\.?[ \\t]+(${EN_ONE_OR_MORE})`, "g");
/**
 * 영어 본문의 가족·관계 낱말 뒤 이름 "My brother Omar Hassan was …". 라벨이 없어 다른 규칙이 못 잡는다.
 * 대소문자 무시(i)를 쓰면 [A-Z]가 소문자까지 받아 "fled to Turkey"를 잡으므로 관계 낱말 첫 글자만 둘 다 받는다.
 * "named·called"는 단체 이름("a group called …")까지 가려 조사 질문을 망가뜨려서 넣지 않았다.
 * 뒤 낱말이 대명사·관사 등이면("brother He …") 이름이 아니다.
 */
const EN_KIN_NAME_RE = new RegExp(
  `(?<![A-Za-z])(?:[Bb]rother|[Ss]ister|[Ff]ather|[Mm]other|[Ss]on|[Dd]aughter|[Ww]ife|[Hh]usband|[Uu]ncle|[Aa]unt|[Cc]ousin|[Nn]ephew|[Nn]iece|[Ff]riend)[ \\t]+` +
    `(?!(?:The|He|She|His|Her|They|Their|It|I|We|And|But|Was|Is|Who|In|On|At|To|Of)\\b)(${EN_ONE_OR_MORE})`,
  "g",
);

const KO_KIN_EN_NAME_RE = new RegExp(
  `(?:동생|남동생|여동생|형|오빠|누나|언니|아버지|어머니|부친|모친|아들|딸|남편|아내|배우자|삼촌|사촌|조카|친구)[ \\t]*(${EN_ONE_OR_MORE})(?![A-Za-z])`,
  "g",
);

/** 라벨 낱말 — 라벨 패턴과 표 머리글(tableHeaderValues)이 같이 쓴다 */
const NAME_LABELS = ["이름", "성명", "의뢰인", "대표자", "대표", "Name", "NAME"];
const ADDRESS_LABELS = ["주소", "거주지", "현주소", "본적", "사업장주소", "소재지"];
const PHONE_LABELS = ["연락처", "전화", "휴대폰", "핸드폰", "tel"];
const ID_LABELS = ["주민등록번호", "주민번호", "외국인등록번호"];
const BIRTH_LABELS = ["생년월일", "출생일", "생일", "출생"];

/** 라벨이 붙은 값을 찾는 패턴 (예: "이름: 홍길동", "성  명 : 홍길동") — 값 그룹을 캡처 */
const LABEL_NAME_RE = new RegExp(
  `(?:${labels(...NAME_LABELS)}|신청인\\s*성?명?)(?:\\s*[:：)]|[ \\t]+[-–])\\s*` +
    `(${EN_NAME}|${KO_LABEL_NAME}|[^\\s,.;()]{1,20})`,
  "g",
);
const LABEL_PATTERNS: { type: MaskType; re: RegExp }[] = [
  {
    type: "이름",
    // 구분자: 콜론·괄호 또는 띄운 대시("성명 - 김철수"). 영문은 대문자로 시작하는 낱말 2~4개("JOHN DOE")를 한 이름으로
    re: LABEL_NAME_RE,
  },
  // 호칭 + 구분자 뒤 영문 이름("원고: KIM GAJJA"). 한글 이름은 NAME_RE가 맡는다.
  { type: "이름", re: new RegExp(`(?:${HONORIFICS.join("|")})(?:[ \\t]*[:：]|[ \\t]+[-–])[ \\t]*(${EN_NAME})`, "g") },
  { type: "이름", re: BARE_NAME_LABEL_RE },
  { type: "이름", re: FORM_NAME_RE },
  // 대문자로 시작하는 영문 2~4낱말 바로 뒤 호칭("KIM GAJJA MD 귀하") — OCR은 "MD귀하"로 붙여 읽기도 한다
  { type: "이름", re: new RegExp(`(?<![A-Za-z])(${EN_NAME})(?=[ \\t]*(?:귀하|님|씨))`, "g") },
  { type: "이름", re: NOTICE_NAME_RE },
  { type: "이름", re: LABEL_CAPS_NAME_RE },
  { type: "이름", re: ALIAS_NAME_RE },
  { type: "이름", re: LINE_NAME_RE },
  { type: "이름", re: EN_TITLE_NAME_RE },
  { type: "이름", re: EN_KIN_NAME_RE },
  // 한글 가족·관계 낱말에 붙은 영문 이름 "동생Omar Hassan이", "아버지 Ahmed는"
  { type: "이름", re: KO_KIN_EN_NAME_RE },
  {
    type: "주민번호",
    // 외국 신분증 번호 "Identity Card No. AT-4471902", "National ID: 1234567" — 숫자가 하나는 있어야 한다
    re: /(?:\b(?:Identity|National[ \t]+ID|ID|Residen(?:ce|t))(?:[ \t]+Card)?[ \t]*(?:No\.?|Number|#)|신분증[ \t]*번호)[ \t]*[:：]?[ \t]*((?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{4,19})(?![A-Za-z0-9])/g,
  },
  {
    type: "주소",
    re: new RegExp(`(?:${labels(...ADDRESS_LABELS)})\\s*[:：)]\\s*([^\\n;]{2,70})`, "g"),
  },
  {
    type: "주소",
    // 같은 줄에 다음 번호 항목("… 5. 국적")이 이어지면 그 앞에서 끊는다
    re: new RegExp(
      `(?:(?:${labels(...ADDRESS_LABELS)})${EN_PAREN}|${enLabel("Address")})${FORM_SEP}((?:(?![ \\t]+\\d{1,2}\\.[ \\t]*[가-힣])[^\\n;]){2,70})`,
      "g",
    ),
  },
  {
    type: "연락처",
    re: new RegExp(`(?:${labels(...PHONE_LABELS)})\\s*[:：)]\\s*([0-9+][0-9\\-\\s]{6,20})`, "gi"),
  },
  {
    type: "주민번호",
    re: new RegExp(
      `(?:${labels(...ID_LABELS)})\\s*[:：)]\\s*(\\d{6}[ \\t]*[-–]?[ \\t]*\\d{7})(?!\\d)`,
      "g",
    ),
  },
  {
    type: "생년월일",
    // 콜론은 없어도 된다("생년월일 1990년 1월 2일") — 값이 날짜 꼴이어야 하고 라벨은 여전히 필요하다.
    // OCR이 영어 괄호를 덜 닫아도("생년월일(Date of Brt 1990.03.15") 받는다
    re: new RegExp(
      `(?:${labels(...BIRTH_LABELS)}|DOB|Date[ \\t]+of[ \\t]+Birth|\\b[Bb]orn(?:[ \\t]+on)?)(?:[ \\t]*[(（][A-Za-z .]{0,25}[)）]?)?[ \\t]*[:：)]?[ \\t]*(${BIRTH_DATE})(?!\\d)`,
      "g",
    ),
  },
  // 서식 라벨(영어 괄호·다음 줄 값) 뒤 날짜, 한·영 병기 날짜 포함. 라벨 없는 날짜는 두지 않는다
  {
    type: "생년월일",
    re: new RegExp(`(?:(?:${labels(...BIRTH_LABELS)})(?:${EN_PAREN})?|${enLabelOf("Birth")}|Date[ \\t]+of[ \\t]+[Bb]irth(?:${EN_PAREN})?)${FORM_SEP}(${DATE_KO_EN}|${BIRTH_DATE})(?!\\d)`, "g"),
  },
  {
    type: "기타",
    // OCR이 날짜 앞에 부스러기("_2099 년…")를 붙이기도 한다
    re: new RegExp(`(?:(?:${labels("신청일", "입국일")})(?:${EN_PAREN})?|${enLabelOf("(?:Application|Entry)")})${FORM_SEP}[_~'"“‘]?[ \\t]*(${DATE_KO_EN}|${BIRTH_DATE})(?!\\d)`, "g"),
  },
  // 외국 고소·접수 번호 "고소번호 1234/2099": 번호 라벨 + 숫자/숫자
  {
    type: "사건번호",
    re: new RegExp(`[가-힣]{0,6}${spaced("번호")}[ \\t]*[:：]?[ \\t]*(\\d{1,6}[ \\t]*/[ \\t]*\\d{2,4})(?![\\d/])`, "g"),
  },
  // "불인정번호 No. 2099-999"·"접수번호 No. …": 번호 라벨 + No. 값.
  // shortcut: OCR이 "No."를 두 글자("40.")로 읽어 "번호" 뒤 2글자+"."도 No.로 본다 — 오탐이 보이면 N[Oo]만 남긴다
  // OCR 꼴: 오른쪽 위 칸이 "불인정번호" / "No. …" 두 줄로 갈리거나, "No,"·"N0."·"2099 - 999"로 읽힌다 — 줄바꿈은 N[Oo0] 앞에서만 넘는다
  {
    type: "사건번호",
    re: new RegExp(
      `[가-힣]{0,6}${spaced("번호")}(?:${EN_PAREN})?[ \\t]*[:：]?[ \\t]*(?:(?:\\r?\\n[ \\t]*)?N[Oo0][ \\t]*[.:,]?|[A-Za-z0-9]{2}[ \\t]*\\.)[ \\t]*` +
        `((?=(?:[A-Za-z0-9]|[ \\t]*-[ \\t]*)*\\d)[A-Za-z0-9]+(?:[ \\t]*-[ \\t]*[A-Za-z0-9]+)*)(?![A-Za-z0-9])`,
      "g",
    ),
  },
  // 라벨이 있으면 부호 목록 밖(한글 1~3자)도 받는다
  {
    type: "사건번호",
    re: new RegExp(`${spaced("사건번호")}\\s*[:：)]\\s*((?:19|20)\\d{2}[ \\t]*[가-힣]{1,3}[ \\t]*\\d{1,6})(?!\\d)`, "g"),
  },
  { type: "이름", re: NAME_RE },
  { type: "이름", re: GLUED_NAME_RE },
  { type: "이름", re: GLUED_LABEL_NAME_RE },
  { type: "이름", re: GLUED_EN_NAME_RE },
];

/** 주소 다음 줄을 이어 붙일 최대 길이(앞뒤 trim 후). 더 긴 줄은 본문 문장으로 본다. */
const ADDRESS_CONT_MAX_LEN = 40;
/** 주소 둘째 줄로 볼 단어. "으로" 같은 조사 오탐을 줄이려 토큰 끝(뒤가 공백·숫자·구두점·줄끝)에서만 인정한다. */
const ADDRESS_CONT_WORDS = ["번지", "아파트", "빌딩", "빌라", "오피스텔", "맨션", "타워", "로", "길", "동", "호", "층", "리", "가"];
/** 둘째 줄 판정: 숫자가 있거나 주소 단어가 토큰 끝에 있다. */
const ADDRESS_CONT_RE = new RegExp(`\\d|(?:${ADDRESS_CONT_WORDS.join("|")})(?=[\\s\\d,.)\\]]|$)`);
/**
 * 줄 첫머리가 "라벨:" 형태면 다음 항목이므로 주소에 붙이지 않는다.
 * 한두 단어 라벨("전화번호:")과 글자를 띄워 쓴 라벨("등 록 번 호 :") 둘 다.
 */
const LABEL_LINE_RE = /^(?:[^\s:：]{1,12}(?:\s[^\s:：]{1,12})?|[가-힣](?:[ \t]+[가-힣]){1,11})\s*[:：]/;

/**
 * 주소 값이 줄끝에서 끝났고 다음 한 줄이 주소의 연속이면 그 줄의 끝 위치를, 아니면 null.
 * PDF 줄바꿈 보존 후 두 줄로 나뉜 주소의 둘째 줄이 마스킹에서 빠지던 회귀를 막는다. 최대 1줄만 붙인다.
 */
function addressContinuationEnd(text: string, valueEnd: number): number | null {
  const nl = text.slice(valueEnd).match(/^[ \t]*\r?\n/);
  if (!nl) return null;
  const start = valueEnd + nl[0].length;
  const lineEnd = text.indexOf("\n", start);
  const end = lineEnd === -1 ? text.length : lineEnd;
  const line = text.slice(start, end).trim();
  if (!line || line.length > ADDRESS_CONT_MAX_LEN) return null;
  if (LABEL_LINE_RE.test(line) || FORM_ITEM_RE.test(line) || !ADDRESS_CONT_RE.test(line)) return null;
  return end;
}

function clean(s: string): string {
  return s.trim().replace(/\s+/g, " ");
}

/** 표 머리글 칸 → 그 열 값의 종류. 기존 라벨 낱말 + 표에서 흔한 "…번호" 꼴 + 한·영 병기 서식의 영어 라벨 */
const HEADER_LABELS: [MaskType, string[]][] = [
  ["이름", [...NAME_LABELS, "Full name"]],
  ["주소", [...ADDRESS_LABELS, "상세주소", "Address"]],
  ["연락처", [...PHONE_LABELS, "전화번호", "휴대폰번호", "휴대전화"]],
  ["주민번호", ID_LABELS],
  ["생년월일", [...BIRTH_LABELS, "Date of birth", "DOB"]],
  ["이메일", ["이메일", "전자우편", "email", "e-mail"]],
  ["여권번호", ["여권번호"]],
  ["사건번호", ["사건번호"]],
];
/** 표 머리글 열 값으로 보는 칸의 최대 길이 (칸은 한 줄 안이라 줄바꿈은 없다) */
const TABLE_VALUE_MAX = 40;
/**
 * 띄어쓰기·끝 괄호("성명(한글)", "Address (village, …)")·대소문자를 뺀 비교용 글자.
 * 괄호는 칸 끝에 있을 때만 뗀다 — "생년월일 Date of birth (yyyy/mm/dd) 1990. 1. 1."처럼 값이 든 서식 칸을 머리글로 보지 않게
 */
const headerKey = (s: string) => s.replace(/\s+/g, "").replace(/[(（].*[)）]$/, "").toLowerCase();
/**
 * 칸 글자를 머리글 라벨과 맞춘다. 한·영 병기 칸("성 명 Full name")은 칸 전체·한글 부분·영어 부분 중 하나라도 맞으면 된다.
 * 영어 부분은 첫 라틴 글자부터 — "Name of school"처럼 뒤에 말이 붙으면 맞지 않는다.
 */
function headerType(cell: string): MaskType | undefined {
  const latin = cell.search(/[A-Za-z]/);
  const keys = [cell, latin < 0 ? "" : cell.slice(0, latin), latin < 0 ? "" : cell.slice(latin)].map(headerKey).filter(Boolean);
  return HEADER_LABELS.find(([, ws]) => ws.some((w) => keys.includes(headerKey(w))))?.[0];
}

/** 표가 쪽을 넘을 때 끼는 쪽 표시 칸("(22쪽 중 제5쪽)", "- 5 -") */
const PAGE_MARK_RE = /^[(（]?\s*\d+\s*쪽\s*중\s*제?\s*\d+\s*쪽\s*[)）]?$|^[-–]\s*\d+\s*[-–]$/;

/**
 * 표 행(docText가 칸을 " | "로 이은 줄)에서 라벨이 머리글 칸에만 있는 값을 찾는다.
 * 칸에 머리글 라벨이 하나라도 있는 줄이 머리글 행, 이어지는 줄들이 값 행이다.
 * - 값 행은 칸 수가 머리글과 같으면 자리대로 맞춘다. 합친 칸 때문에 칸 수가 다르면 빈 칸을 뺀 순서대로 맞추되,
 *   채운 칸 수가 머리글의 채운 칸 수와 같을 때만 — 아니면 어느 열인지 확신할 수 없어 가리지 않고 표를 끝낸다.
 *   한·영 병기 칸이 든 줄(둘째 머리글 줄)이 와도 열을 확신할 수 없어 표를 끝낸다.
 * - 빈 칸만 있는 줄·쪽 표시 줄(앞에 빈 줄 하나가 껴도)은 표를 끊지 않는다(쪽을 넘는 표).
 *   빈 줄·"|" 없는 문장 줄·새 머리글(라벨 있는 줄)에서 표가 끝난다. 라벨 없는 머리글은 값 줄과 구별하지 못한다.
 * 라벨 없는 열("관계"·"국적"·도시)·빈 칸·"-"·"없음"·긴 칸은 두지 않는다.
 * "|"로 나눈다 — 끝 칸이 비면 줄끝 공백이 지워져 " | "가 "|"로 남는다.
 */
function tableHeaderValues(text: string): { type: MaskType; value: string; start: number }[] {
  const out: { type: MaskType; value: string; start: number }[] = [];
  type Cols = (MaskType | undefined)[];
  let head: { all: Cols; filled: Cols } | null = null;
  let blankBefore = false; // 바로 앞 줄이 빈 줄
  let pos = 0;
  for (const line of text.split("\n")) {
    let o = pos;
    const cells = line.split("|").map((raw) => {
      const start = o + raw.length - raw.trimStart().length;
      o += raw.length + 1;
      return { value: raw.trim(), start };
    });
    pos += line.length + 1;
    const filled = cells.filter((c) => c.value);
    // 쪽을 넘는 표: 쪽 표시 앞에 빈 줄이 하나 끼기도 한다 — 빈 줄 바로 뒤가 쪽 표시면 표를 잇고, 아니면 빈 줄에서 끝낸다
    if (head && line.trim() && filled.every((c) => PAGE_MARK_RE.test(c.value))) {
      blankBefore = false;
      continue;
    }
    if (blankBefore) head = null;
    blankBefore = !line.trim();
    if (blankBefore) continue;
    if (cells.length < 2) {
      head = null;
      continue;
    }
    const types = cells.map((c) => headerType(c.value));
    if (types.some(Boolean)) {
      head = { all: types, filled: types.filter((_, i) => cells[i].value) };
      continue;
    }
    const h: { all: Cols; filled: Cols } | null = head;
    // 한·영 병기 칸("입학년월 From (yyyy/mm)")이 든 줄은 값이 아니라 둘째 머리글 줄 — 열 맞춤을 확신할 수 없어 표를 끝낸다
    const subHeader = cells.some((c) => /[가-힣]/.test(c.value) && /[A-Za-z]{2,}/.test(c.value));
    const pairs = !h || subHeader
      ? null
      : cells.length === h.all.length
        ? cells.map((c, i) => ({ ...c, type: h.all[i] }))
        : filled.length === h.filled.length
          ? filled.map((c, i) => ({ ...c, type: h.filled[i] }))
          : null;
    if (!pairs) {
      head = null;
      continue;
    }
    for (const { type, value, start } of pairs)
      // 글자·숫자가 없는 칸("", "-", 자리표시자를 ";"로 바꾼 칸)은 값이 아니다.
      // 긴 칸은 값이 아니라 안내 문단이다(서식 hwp에서 문단 칸을 통째로 "이름"으로 잡던 것)
      if (type && value !== "없음" && value.length <= TABLE_VALUE_MAX && /[\p{L}\p{N}]/u.test(value)) out.push({ type, value, start });
  }
  return out;
}

/**
 * 텍스트에서 개인식별정보 후보를 탐지한다.
 * 같은 원문은 한 번만, 유형별로 [이름1], [이름2]… 식의 자리표시자를 붙인다.
 */
export function detectMasks(text: string): Mask[] {
  const seen = new Map<string, Mask>();
  const counters: Partial<Record<MaskType, number>> = {};
  // 라벨 패턴과 값 패턴이 같은 자리를 둘 다 잡으면 한 곳으로 센다
  const hits = new Set<string>();

  // exact: 줄바꿈 포함 원문을 그대로 둔다 — applyMasks가 원문 문자열 그대로 찾아 바꾸므로 공백을 정규화하면 못 찾는다
  function add(type: MaskType, raw: string, start: number, source: "auto", exact = false) {
    const original = exact ? raw.trim() : clean(raw);
    if (original.length < 2) return;
    // 이름은 띄어쓰기·대소문자·하이픈만 다른 표기를 한 항목으로 ("홍 길 동"·"홍길동", "KIM GAJJA"·"Kim Gajja") — maskPattern이 서로를 덮는다
    const key = type === "이름" ? `이름::${nameTokens(original).join("").toLowerCase()}` : `${type}::${original}`;
    const hit = `${key}@${start}`;
    if (hits.has(hit)) return;
    hits.add(hit);
    const existing = seen.get(key);
    if (existing) {
      existing.count += 1;
      return;
    }
    counters[type] = (counters[type] ?? 0) + 1;
    seen.set(key, {
      id: `${type}::${original}`,
      type,
      original,
      placeholder: `[${type}${counters[type]}]`,
      enabled: true,
      source,
      count: 1,
    });
  }

  // 아랍·페르시아·전각 숫자를 0-9로 바꾼 글에서 찾는다(글자 수가 같아 위치가 원문과 같다). 가릴 값은 원문에서 잘라 온다
  const norm = toAsciiDigits(text);
  const at = (start: number, value: string) => text.slice(start, start + value.length);
  for (const { type, re } of LABEL_PATTERNS) {
    for (const m of norm.matchAll(re)) {
      if (!m[1]) continue;
      if ((re === NAME_RE || re === BARE_NAME_LABEL_RE || re === FORM_NAME_RE || re === ALIAS_NAME_RE) && isNameStopword(m[1])) continue;
      if ((re === GLUED_NAME_RE || re === GLUED_LABEL_NAME_RE) && isGluedNameStopword(m[1])) continue;
      if (re === LINE_NAME_RE && !isLineName(m[1])) continue;
      // OCR이 영어 라벨 "Date of Birth"를 "Dato of …"로 읽어 이름 칸 값처럼 보인다
      if (re === LABEL_NAME_RE && /^[A-Za-z]+$/.test(m[1]) && /^[ \t]+of\b/.test(norm.slice(m.index + m[0].length))) continue;
      const valueEnd = m.index + m[0].length;
      const valueStart = valueEnd - m[1].length;
      const contEnd = type === "주소" ? addressContinuationEnd(text, valueEnd) : null;
      if (re === LABEL_NAME_RE) {
        // 라벨 값이 일반어면 이름이 아니다("(신청인)처럼 …", "성명: 불상")
        const v = /^[가-힣]+[ \t]/.test(m[1]) ? koNameValue(m[1]) : cutAtNextField(m[1]);
        if (!isNameStopword(v)) add(type, at(valueStart, v), valueStart, "auto");
      }
      else if (contEnd === null) add(type, at(valueStart, m[1]), valueStart, "auto");
      else add(type, text.slice(valueStart, contEnd), valueStart, "auto", true);
      if (type === "이름") {
        const en = text.slice(valueEnd).match(PAREN_EN_NAME_RE);
        if (en && !en[1].split(/[ \t]+/).some(isNameStopword)) add("이름", en[1], valueEnd + en[0].indexOf(en[1]), "auto");
      }
    }
  }
  for (const { type, value, start } of tableHeaderValues(text)) add(type, value, start, "auto");
  for (const { type, value, start } of foreignValues(norm)) add(type, at(start, value), start, "auto");
  for (const { type, re } of VALUE_PATTERNS) {
    for (const m of norm.matchAll(re)) add(type, at(m.index, m[0]), m.index, "auto");
  }

  // 여러 낱말 이름의 일부만 따로 쓴 곳("GAJJA 씨", 순서를 바꾼 "Gajja Kim", "아무개는")도 가린다.
  // 온 이름과 겹치지 않는 등장이 있을 때만 항목을 더한다 — 목록에 따로 보여 변호사가 풀 수 있다
  const names = [...seen.values()].filter((m) => m.type === "이름");
  const whole = names.flatMap((m) => maskSpans(text, m));
  for (const m of names) {
    for (const t of nameTokens(m.original)) {
      if (!isNamePart(t)) continue;
      const part: Mask = { ...m, original: t };
      const alone = maskSpans(text, part).filter(([s, e]) => !whole.some(([a, b]) => a < e && b > s));
      for (const [s] of alone) add("이름", t, s, "auto");
    }
  }

  // 찾은 영문 이름을 한글로 적은 곳("MOHAMMED" → 인터뷰 기록의 "모하메드는") — 라벨·호칭이 없어 위 규칙이 못 잡는다
  const latinNameTokens = [...new Set(names.flatMap((m) => nameTokens(m.original)).filter((t) => /^[A-Za-z]{4,}$/.test(t)))];
  for (const { value, start } of transliteratedNames(text, latinNameTokens, isNameStopword)) add("이름", value, start, "auto");

  // OCR이 영문 이름 글자 하나를 잘못 읽은 표기("GAJJA" → "Gaja"·"GAJA")도 가린다:
  // 찾은 이름의 영문 낱말과 한 글자만 다른, 대문자로 시작하는 낱말. 목록에 있는 나라 이름은 두고 간다
  const nameWords = [...new Set(names.flatMap((m) => nameTokens(m.original)).filter((t) => /^[A-Za-z]{4,}$/.test(t)).map((t) => t.toLowerCase()))];
  if (nameWords.length) {
    for (const w of text.matchAll(/(?<![A-Za-z])[A-Z][A-Za-z]{3,}(?![A-Za-z])/g)) {
      const lw = w[0].toLowerCase();
      // 4글자 낱말은 짧아서 한 글자 바꿈이 흔한 다른 낱말이 된다("Omar"↔"Oman") — 찾은 이름이 한 글자 빠진 꼴("GAJA"→"GAJJA")만 받는다
      const close = (n: string) => withinOneEdit(n, lw) && (n.length >= 5 || lw.length === n.length + 1);
      if (nameWords.includes(lw) || !nameWords.some(close) || findCountry(w[0])) continue;
      add("이름", w[0], w.index, "auto");
    }
  }

  return [...seen.values()];
}

/** 두 낱말이 글자 하나(바꿈·빠짐·더함)만 다른가 */
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
}

/** 따로 가릴 만한 이름 낱말: 영문 3글자 이상, 한글 2글자 이상이면서 일반어가 아닌 것. 성 한 글자("김")·OCR로 갈라진 음절은 뺀다 */
function isNamePart(t: string): boolean {
  if (/^[A-Za-z][A-Za-z'-]{2,}$/.test(t) || isForeignNamePart(t)) return true;
  return /^[가-힣]{2,}$/.test(t) && !isNameStopword(t);
}

/** 라벨 뒤 값이 같은 줄의 다음 "라벨:"에서 끝난다 ("성 명 : 홍길동   생 년 월 일 : …") */
const NEXT_LABEL_RE = /[ \t]+[가-힣A-Za-z](?:[ \t]*[가-힣A-Za-z]){0,9}[ \t]*[:：]/;

/**
 * 입력한 낱말이 문서에서 "라벨:" 자리에 있으면 그 뒤의 값들을 돌려준다 ("생년월일" → "2004년 5월 18일").
 * 값은 같은 줄에서 다음 라벨 앞까지만 받는다.
 */
function labelValues(word: string, text: string): string[] {
  const compact = word.replace(/\s+/g, "");
  if (compact.length < 2) return [];
  const re = new RegExp(`${spaced(compact)}[ \\t]*[:：][ \\t]*([^\\n]+)`, "g");
  const out = new Set<string>();
  for (const m of text.matchAll(re)) {
    const rest = m[1];
    const cut = rest.search(NEXT_LABEL_RE);
    const value = clean((cut === -1 ? rest : rest.slice(0, cut)).replace(/[;；]+$/, ""));
    if (value) out.add(value);
  }
  return [...out];
}

function manualMask(original: string, text: string): Mask {
  const mask: Mask = {
    id: `수동::${original}`,
    type: "기타",
    original,
    placeholder: `[가림${Math.floor(Math.random() * 90 + 10)}]`,
    enabled: true,
    source: "manual",
    count: 0,
  };
  mask.count = maskSpans(text, mask).length;
  return mask;
}

/**
 * 사용자가 직접 지정한 마스킹 항목.
 * - 라벨 이름("생년월일")을 넣으면 문서에서 그 라벨 뒤의 값을 가린다.
 * - 아니면 입력한 글자를 찾되 글자 사이 띄어쓰기는 무시한다("생년월일" ↔ "생 년 월 일").
 * 문서에서 한 곳도 못 찾으면 count가 0인 항목 하나를 돌려준다 — 호출부가 "찾지 못함"으로 알린다.
 */
export function makeManualMasks(term: string, text: string): Mask[] {
  const word = clean(term);
  if (!word) return [];
  const values = labelValues(word, text);
  if (values.length) return values.map((v) => manualMask(v, text));
  return [manualMask(word, text)];
}

/** 쪽 위 사각형 (쪽 크기 대비 %) */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 마우스로 고른 글자 → "더 가릴 항목" 입력값. 앞뒤 공백 정리·한 줄로, 2글자 미만이면 null */
export function selectionTerm(s: string): string | null {
  const t = clean(s);
  return t.length >= 2 ? t : null;
}

/** 이미 가린 조각에서 끊어 고른 글자 조각들 → 가릴 낱말들 (2글자 미만·공백만은 빼고, 겹치면 하나) */
export function selectionTerms(pieces: readonly string[]): string[] {
  return [...new Set(pieces.map(selectionTerm).filter((t): t is string => t !== null))];
}

/** 항목 폭 안에서 글자가 차지하는 폭의 대략 비율 — pdf.js는 글자별 위치를 주지 않는다. canvas가 없을 때(테스트) 쓴다 */
function charWeight(c: string): number {
  if (/\s/.test(c)) return 0.3;
  if (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(c)) return 1;
  if (/[A-Z0-9]/.test(c)) return 0.6;
  if (/[a-z]/.test(c)) return 0.5;
  return 0.4;
}

/** font = CSS 글꼴 이름(pdf.js 항목의 fontFamily, 없으면 sans-serif) */
type TextItemBox = Rect & { start: number; end: number; font?: string };

let measureCtx: CanvasRenderingContext2D | null | undefined;
/** 글자들의 상대 폭: 브라우저에서는 canvas measureText로 실제 폭을 재고, 못 재면(node) 가중치 */
function charWidths(chars: string[], font = "sans-serif"): number[] {
  if (measureCtx === undefined) measureCtx = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  const ctx = measureCtx;
  if (!ctx) return chars.map(charWeight);
  ctx.font = `100px ${font}, sans-serif`;
  return chars.map((c) => ctx.measureText(c).width / 100 || charWeight(c));
}

/** PDF 항목 안 글자마다 [쪽 텍스트 위치, x 시작, x 끝] — 항목 폭을 글자 폭 비율로 나눈 추정 */
function charXs(it: TextItemBox, text: string): [number, number, number][] {
  const chars = [...text.slice(it.start, it.end)];
  const ws = charWidths(chars, it.font);
  const total = ws.reduce((a, b) => a + b, 0) || 1;
  const out: [number, number, number][] = [];
  let cum = 0;
  let pos = it.start;
  for (const [i, c] of chars.entries()) {
    const x0 = it.x + (it.w * cum) / total;
    cum += ws[i];
    out.push([pos, x0, it.x + (it.w * cum) / total]);
    pos += c.length;
  }
  return out;
}

/**
 * 항목 안 글자 범위 [s, e)(쪽 텍스트 위치)가 쪽에서 차지하는 x 시작·폭(%). 범위가 항목과 겹치지 않으면 null.
 * 추정 오차로 덜 가리지 않게 양끝을 그 끝 글자 폭의 pad배(기본 0.3)만큼 넓힌다.
 */
export function charRangeX(it: TextItemBox, text: string, s: number, e: number, pad = 0.3): { x: number; w: number } | null {
  const hit = charXs(it, text).filter(([p]) => p >= s && p < e);
  if (!hit.length) return null;
  const [, a0, a1] = hit[0];
  const [, b0, b1] = hit[hit.length - 1];
  const x = a0 - (a1 - a0) * pad;
  return { x, w: b1 + (b1 - b0) * pad - x };
}

/**
 * 쪽 텍스트에서 마스킹마다 걸린 글자 범위를 항목별로 나눈다: 항목마다 [{ id, s, e }] (마스킹 순서대로).
 * 글자 단위로 쪼개진 PDF·두 줄 주소처럼 한 마스킹이 여러 항목에 걸치면 항목마다 그 부분만.
 */
export function itemMaskRanges(
  items: readonly { start: number; end: number }[],
  text: string,
  masks: readonly Mask[],
): { id: string; s: number; e: number }[][] {
  const out = items.map((): { id: string; s: number; e: number }[] => []);
  for (const m of masks) {
    if (!m.enabled || !m.original || m.original.trim().length < 2) continue;
    // 공백·줄바꿈 차이는 무시 (직접 추가한 항목은 글자 사이 띄어쓰기까지) — applyMasks와 같은 패턴
    for (const [s, e] of maskSpans(text, m, "gi")) {
      items.forEach((it, i) => {
        if (it.start < e && it.end > s) out[i].push({ id: m.id, s: Math.max(s, it.start), e: Math.min(e, it.end) });
      });
    }
  }
  return out;
}

/**
 * 끌어서 그린 상자와 겹치는 PDF 글자를 고른다. 항목 폭을 글자 폭 가중치로 나눠 글자마다 x 범위를 추정하고,
 * 상자와 겹치는 글자만 고른다(낱말 중간에서 잘려도 고른 그대로). 같은 줄에서 이어진 글자끼리 한 덩어리 — 줄이 바뀌면 덩어리도 나뉜다.
 * 앞뒤 공백은 정리하고, 공백만이거나 1글자인 덩어리는 뺀다.
 */
export function boxedTerms(items: readonly TextItemBox[], text: string, box: Rect): string[] {
  return selectionTerms(boxedRuns(items, text, box).map(([s, e]) => text.slice(s, e)));
}

/**
 * boxedTerms의 덩어리를 쪽 텍스트 위치 [시작, 끝)로 (앞뒤 공백 정리 전).
 * center = 글자 가운데가 상자 안에 있는 글자만 (겹치기만 한 글자는 뺀다) — OCR 상자는 여유를 둬서 겹침으로 고르면 옆 글자까지 딸려 온다
 * center = "x": 가로는 글자 가운데, 세로는 겹치기만 해도 — 글자 PDF 쪽에서 마우스로 그린 상자.
 *   가장자리가 옆 글자를 스치기만 해도 딸려 오던 것("김영희"를 그렸는데 "생 김영희와")을 막고, 줄은 얇게 그려도 잡히게 한다
 */
export function boxedRuns(items: readonly TextItemBox[], text: string, box: Rect, center: boolean | "x" = false): [number, number][] {
  const runs: [number, number][] = [];
  let last = -1; // 바로 앞에서 고른 글자의 끝 위치
  const mid = (a: number, b: number, lo: number, len: number) => lo <= (a + b) / 2 && (a + b) / 2 <= lo + len;
  const inX = (a: number, b: number) => (center ? mid(a, b, box.x, box.w) : a < box.x + box.w && b > box.x);
  const inY = (a: number, b: number) => (center === true ? mid(a, b, box.y, box.h) : a < box.y + box.h && b > box.y);
  for (const it of items) {
    if (!inY(it.y, it.y + it.h)) continue;
    for (const [pos, x0, x1] of charXs(it, text)) {
      if (!inX(x0, x1)) continue;
      const end = pos + [...text.slice(pos, pos + 2)][0].length;
      // 앞에서 고른 글자와 사이에 줄바꿈 없는 공백만 있으면 이어 붙인다
      if (last >= 0 && /^[^\S\n]*$/.test(text.slice(last, pos))) runs[runs.length - 1][1] = end;
      else runs.push([pos, end]);
      last = end;
    }
  }
  return runs;
}

/** 고른 글자 범위들을 위치 순으로, 사이에 공백·줄바꿈만 있으면 하나로 잇는다 (가린 글자를 사이에 두면 따로) */
export function joinRuns(text: string, runs: readonly [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [s, e] of [...runs].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && /^\s*$/.test(text.slice(last[1], s))) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/** 쪽 글자 범위들 → 고른 낱말과 그 시작 위치 (앞뒤 공백 정리, 2글자 미만·공백만은 뺀다) */
export function spotTerms(text: string, runs: readonly [number, number][]): { term: string; at: number }[] {
  return runs.flatMap(([s, e]) => {
    const raw = text.slice(s, e);
    const term = selectionTerm(raw);
    return term ? [{ term, at: s + raw.length - raw.trimStart().length }] : [];
  });
}

const spotPattern = (term: string) => maskPattern({ original: term, source: "manual" });

/**
 * 미리보기 쪽 위치 at에서 고른 term이 쪽들을 이은 글에서 몇 번째(0부터) 등장인지. 못 찾으면 null.
 * 미리보기 쪽 텍스트는 rawText와 공백만 달라(rawText는 쪽마다 공백을 줄이고 쪽·파일을 빈 줄로 잇는다) 위치가 직접 맞지 않으니,
 * 공백을 무시하는 직접 가리기 패턴의 등장 횟수로 맞춘다.
 * shortcut: 쪽 경계에 걸친 등장은 rawText에서만 세져 번호가 밀릴 수 있다 — 실제로 생기면 쪽별 위치 대응표로 바꾼다.
 */
export function spotNth(term: string, pageTexts: readonly string[], pageIdx: number, at: number): number | null {
  const pat = spotPattern(term);
  const before = pageTexts.slice(0, pageIdx).reduce((n, t) => n + [...t.matchAll(pat)].length, 0);
  const k = [...pageTexts[pageIdx].matchAll(pat)].findIndex((h) => h.index + h[0].length > at);
  return k < 0 ? null : before + k;
}

/** 문서 전체에서 term의 nth 등장 한 곳만 가리는 직접 가리기("직접 1"). text에 그 등장이 없으면 null */
export function makeSpotMask(term: string, nth: number, text: string): Mask | null {
  const m = manualMask(clean(term), text);
  if (m.original.length < 2 || nth >= m.count) return null;
  return { ...m, id: `직접::${m.original}::${nth}`, type: "직접", nth, count: 1 };
}

/** 쪽마다 쓸 마스킹: 위치 마스킹(nth)은 앞 쪽들에서 나온 수만큼 당기고, 그 쪽에 없으면 뺀다 */
export function pageMasks(masks: readonly Mask[], pageTexts: readonly string[]): Mask[][] {
  const seen = new Map<string, number>();
  return pageTexts.map((t) =>
    masks.flatMap((m) => {
      if (m.nth === undefined) return [m];
      const before = seen.get(m.id) ?? 0;
      const n = [...t.matchAll(maskPattern(m))].length;
      seen.set(m.id, before + n);
      const local = m.nth - before;
      return local >= 0 && local < n ? [{ ...m, nth: local }] : [];
    }),
  );
}

/** 스캔 쪽에 그린 상자. maskIds = 상자 아래 OCR 낱말로 그때 새로 넣은 마스킹 — 상자를 지우면 같이 지운다 */
export type DrawnBox = Rect & { maskIds?: string[] };

/** 상자를 보일지: 연결된 마스킹이 모두 꺼졌으면 숨긴다(다시 켜면 보인다). 마스킹 없이 그린 상자는 늘 보인다 */
export function boxShown(box: DrawnBox, masks: readonly Mask[]): boolean {
  const ids = box.maskIds ?? [];
  return !ids.length || !ids.every((id) => masks.find((m) => m.id === id)?.enabled === false);
}

/** 직접 가리기 되돌리기 기록 한 칸: 그때 새로 넣은 마스킹 id들, 또는 스캔 쪽에 그린 상자 하나 */
export type ManualEdit = { maskIds: string[] } | { file: File; pageNo: number; box: DrawnBox };

/** 기록 한 칸을 되돌린다 — 그 마스킹을 빼거나 그 상자(와 상자로 생긴 마스킹)를 지운다(이미 ×로 지웠으면 그대로). ×로 지울 때도 쓴다 */
export function undoEdit(
  edit: ManualEdit,
  masks: Mask[],
  boxes: Map<File, Record<number, DrawnBox[]>>,
): { masks: Mask[]; boxes: Map<File, Record<number, DrawnBox[]>> } {
  if ("maskIds" in edit) return { masks: masks.filter((m) => !edit.maskIds.includes(m.id)), boxes };
  const pages = boxes.get(edit.file);
  const next = new Map(boxes);
  next.set(edit.file, { ...pages, [edit.pageNo]: (pages?.[edit.pageNo] ?? []).filter((b) => b !== edit.box) });
  const ids = edit.box.maskIds ?? [];
  return { masks: ids.length ? masks.filter((m) => !ids.includes(m.id)) : masks, boxes: next };
}

/**
 * 목록의 ×: 마스킹 하나를 목록에서 지운다. 스캔 쪽 상자에 연결된 마스킹이면 상자에서도 떼고,
 * 연결된 마스킹이 하나도 안 남은 상자는 같이 지운다 — 그래야 가림 없는 빈 상자가 남지 않는다.
 */
export function removeMask(
  id: string,
  masks: Mask[],
  boxes: Map<File, Record<number, DrawnBox[]>>,
): { masks: Mask[]; boxes: Map<File, Record<number, DrawnBox[]>> } {
  let touched = false;
  const next = new Map<File, Record<number, DrawnBox[]>>();
  for (const [file, pages] of boxes) {
    const out: Record<number, DrawnBox[]> = {};
    for (const [p, list] of Object.entries(pages)) {
      out[Number(p)] = list.flatMap((b) => {
        if (!b.maskIds?.includes(id)) return [b];
        touched = true;
        const rest = b.maskIds.filter((x) => x !== id);
        return rest.length ? [{ ...b, maskIds: rest }] : [];
      });
    }
    next.set(file, out);
  }
  return { masks: masks.filter((m) => m.id !== id), boxes: touched ? next : boxes };
}

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 마스킹 원문을 문서에서 찾는 패턴. 적용·미리보기가 모두 이 패턴을 쓴다.
 * - 자동 탐지: 공백·줄바꿈 차이만 무시한다 (탐지 원문은 공백을 하나로 줄인 값일 수 있다).
 * - 직접 추가: 글자 사이 띄어쓰기까지 무시한다 — 사용자는 문서가 글자를 띄워 쓴 줄 모른다.
 */
export function maskPattern(m: Pick<Mask, "original" | "source"> & { type?: MaskType }, flags = "g"): RegExp {
  const o = m.original.trim();
  const src =
    m.source === "manual"
      ? [...o.replace(/\s+/g, "")].map(escapeRe).join("\\s*")
      : m.type === "이름"
        ? namePattern(o)
        : o.split(/\s+/).map(escapeRe).join("\\s+");
  return new RegExp(src, flags);
}

/** 이름 낱말 사이 구분: 띄어쓰기 여럿·붙여 쓰기·하이픈·가운뎃점·"KIM, GAJJA"의 쉼표 */
const NAME_GAP = "[\\s\\-‐·.,]*";
const nameTokens = (o: string) => o.split(/[\s\-‐·.,]+/).filter(Boolean);
/**
 * 자동으로 찾은 이름의 문서 속 다른 표기까지: "홍길동" ↔ "홍 길동"·"홍길 동"·"홍 길 동", "KIM GAJJA" ↔ "KIMGAJJA"·"Kim-Gajja".
 * 대소문자는 maskSpans가 "gi"로 이미 무시한다.
 * - 세 글자 이상 한글 낱말은 글자 사이 띄어쓰기 한 칸까지 받는다. 두 글자 낱말("이수")은 받지 않는다 — "이 수치" 같은 글을 덮는다.
 * - 영문 낱말 앞뒤는 다른 영문자가 아니어야 한다("Ali" ↛ "Alimony").
 */
function namePattern(o: string): string {
  const tokens = nameTokens(o).map((t) =>
    /^[가-힣]{3,}$/.test(t) ? [...t].map(escapeRe).join("[ \\t]?") : escapeRe(t),
  );
  // 아랍·키릴 이름도 낱말 안에서는 찾지 않는다("محمد" ↛ "محمدی")
  const foreign = new RegExp(`[${FOREIGN_LETTERS}]`);
  const edge = `[A-Za-z${FOREIGN_LETTERS}]`;
  const head = /^[A-Za-z]/.test(o) || foreign.test(o[0]) ? `(?<!${edge})` : "";
  const tail = /[A-Za-z]$/.test(o) || foreign.test(o[o.length - 1]) ? `(?!${edge})` : "";
  return head + tokens.join(NAME_GAP) + tail;
}

/**
 * 자료를 다시 올렸을 때(예: 빠뜨린 파일 추가) 사용자가 비식별 화면에서 정한 것을 이어받는다.
 * - 자동 탐지 항목: 같은 값을 사용자가 해제했으면 해제된 채로 둔다.
 * - 직접 추가 항목(입력 칸, 문서 전체): 새 텍스트에서 다시 세어, 여전히 있으면 남긴다.
 * - 위치 마스킹(nth — 미리보기에서 고른 자리·스캔 상자로 생긴 것)은 버린다: 파일이 바뀌면 몇 번째 등장인지가 달라진다.
 */
export function carryOverMasks(detected: readonly Mask[], prev: readonly Mask[], text: string): Mask[] {
  const off = new Set(prev.filter((m) => m.source === "auto" && !m.enabled).map((m) => m.id));
  const auto = detected.map((m) => (off.has(m.id) ? { ...m, enabled: false } : m));
  const manual = prev
    .filter((m) => m.source === "manual" && m.nth === undefined)
    .map((m) => ({ ...m, count: maskSpans(text, m).length }))
    .filter((m) => m.count > 0);
  return [...auto, ...manual];
}

/** 활성화된 마스킹을 적용한다. 긴 원문을 먼저 치환해 부분 겹침을 피한다. */
/**
 * 마스킹이 걸리는 [시작, 끝) 범위들. 패턴 마스킹은 대소문자를 무시한다(미리보기와 같게 — "kim"을 넣으면 "KIM"도 가려야 한다).
 * 위치 마스킹(nth)은 그 한 곳만 — 등장 번호는 대소문자를 가려 센다(spotNth·pageMasks와 같게).
 */
export function maskSpans(text: string, m: Pick<Mask, "original" | "source" | "nth">, flags = "gi"): [number, number][] {
  const all = [...text.matchAll(maskPattern(m, m.nth === undefined ? flags : "g"))].map((h): [number, number] => [h.index, h.index + h[0].length]);
  return m.nth === undefined ? all : all.slice(m.nth, m.nth + 1);
}

/**
 * 원문에서 가릴 범위와 자리표시자 [시작, 끝, 자리표시자] (시작 순).
 * 패턴 마스킹은 긴 것부터, 이미 가린 곳과 겹치는 등장은 건너뛴다(긴 것부터 차례로 바꾸던 것과 같은 결과).
 * 위치 마스킹은 겹치는 패턴 범위를 합쳐 덮는다 — 일부만 겹쳐 반쪽이 드러나지 않게.
 */
export function maskRanges(text: string, masks: readonly Mask[]): [number, number, string][] {
  const active = masks.filter((m) => m.enabled && m.original.trim()).sort((a, b) => b.original.length - a.original.length);
  let ranges: [number, number, string][] = [];
  const overlaps = (s: number, e: number) => ranges.filter((r) => r[0] < e && r[1] > s);
  for (const m of active.filter((x) => x.nth === undefined)) {
    for (const [s, e] of maskSpans(text, m)) if (!overlaps(s, e).length) ranges.push([s, e, m.placeholder]);
  }
  for (const m of active.filter((x) => x.nth !== undefined)) {
    for (const [s0, e0] of maskSpans(text, m)) {
      const hit = overlaps(s0, e0);
      ranges = ranges.filter((r) => !hit.includes(r));
      ranges.push([Math.min(s0, ...hit.map((r) => r[0])), Math.max(e0, ...hit.map((r) => r[1])), m.placeholder]);
    }
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

export function applyMasks(text: string, masks: Mask[]): string {
  let out = "";
  let at = 0;
  for (const [s, e, ph] of maskRanges(text, masks)) {
    out += text.slice(at, s) + ph;
    at = e;
  }
  return out + text.slice(at);
}

/**
 * 외부로 나가는 문자열의 마스킹본을 만든다. 화면에 보여 줄 원문은 건드리지 않는다.
 *
 * 외부 전송(서버·AI)·ZIP에 들어가는 문자열은 반드시 이 함수를 거친다.
 *
 * - 문서에서 만든 마스킹(docMasks)을 재사용하고, 답변에서 새로 찾은 항목도 함께 가린다.
 * - 비식별 화면에서 사용자가 해제한 항목은 해제된 그대로 둔다(해제 = 사용자 확정).
 * - 새 항목의 번호는 같은 유형의 기존 번호 다음부터 매긴다. 번호가 겹치지 않고, 같은 값은 같은 자리표시자가 된다.
 * - 정확한 날짜는 연도만, 마을·읍 단위 지명은 [장소]로 바꾼다(generalizeOutbound).
 * - 한계: 호칭 없이 쓴 이름, 목록 밖 부호의 라벨 없는 사건번호, '마을·읍' 없이 쓴 작은 지명은 찾지 못한다.
 */
export function maskOutbound(texts: readonly string[], docMasks: readonly Mask[]): string[] {
  const all: Mask[] = [...docMasks];
  for (const text of texts) {
    for (const found of detectMasks(text)) {
      if (all.some((m) => m.id === found.id)) continue;
      const next = all.filter((m) => m.type === found.type).length + 1;
      all.push({ ...found, placeholder: `[${found.type}${next}]` });
    }
  }
  return texts.map((t) => generalizeOutbound(applyMasks(t, all)));
}

/**
 * AI(분석·인터뷰)로 보내는 글의 마스킹본. maskOutbound와 같되, 비식별 화면에서 해제한 항목도 다시 가린다.
 *
 * 해제는 화면·제출 패키지용 결정이다. AI는 이름을 몰라도 사건을 읽는 데 지장이 없는데,
 * 해제한 이름이 남아 있으면 서버의 이중 방어(hasUnmaskedPii)가 요청 전체를 막아 AI가 자료를 아예 못 읽는다.
 * 한계: 자동 가리기가 지명 등을 잘못 잡아 해제한 경우에도 AI에는 자리표시자로 간다.
 */
export function maskForAi(texts: readonly string[], docMasks: readonly Mask[]): string[] {
  return maskOutbound(
    texts,
    docMasks.map((m) => (m.enabled ? m : { ...m, enabled: true })),
  );
}

// ── 밖으로 나가기 전 일반화: 정확한 날짜 → 연도, 마을·읍 단위 지명 → [장소] ──────────
// COI 조사는 연도·도(주) 단위면 충분하고, 그보다 자세하면 신청인이 특정될 수 있다 (CLAUDE.md 비식별 규칙).
// 화면의 원문은 그대로 두고 외부로 나가는 글만 바꾼다.

const EN_MONTH =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?";
const YEAR = "((?:19|20)\\d{2})";
/** [정규식, 바꿀 글] — 위에서부터 차례로. 연도가 있는 날짜는 연도만 남긴다 */
const GENERALIZE_RULES: [RegExp, string][] = [
  // 2019년 3월 14일 / 2019년 3월 / 2019년 3월 초순
  [new RegExp(`${YEAR}\\s*년\\s*\\d{1,2}\\s*월(?:\\s*\\d{1,2}\\s*일|\\s*(?:초순|중순|하순|초|중|말))?`, "g"), "$1년"],
  // 2019.3.14 / 2019-03-14 / 2019/3/14
  [new RegExp(`(?<!\\d)${YEAR}\\s*[./-]\\s*\\d{1,2}\\s*[./-]\\s*\\d{1,2}(?!\\d)\\.?`, "g"), "$1년"],
  // 14 March 2019 / March 14, 2019
  [new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${EN_MONTH},?\\s+${YEAR}\\b`, "gi"), "$1"],
  [new RegExp(`\\b${EN_MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+${YEAR}\\b`, "gi"), "$1"],
  // 연도 없는 날짜: 3월 14일 / 3.14
  [/(?<!\d)\d{1,2}\s*월\s*\d{1,2}\s*일/g, "[날짜]"],
  // 마을·읍 단위 지명: "아무개마을", "아무개 마을", "아무개읍"
  [/[가-힣A-Za-z]{1,15}\s?마을/g, "[장소]"],
  [/[가-힣]{2,10}읍(?=$|[\s,.·)]|에서|에|의|으로|로|은|는|이|가|을|를)/g, "[장소]"],
];

/** 외부로 나가는 글을 일반화한다 (maskOutbound가 부른다). 연도·도 단위 정보는 그대로 둔다 */
export function generalizeOutbound(text: string): string {
  return GENERALIZE_RULES.reduce((t, [re, to]) => t.replace(re, to), text);
}

/**
 * 자리표시자를 뺀 뒤에도 개인정보 후보가 남아 있는지 본다 — 서버 이중 방어용.
 * 자리표시자는 ";"로 바꾼다. ";"는 라벨 패턴의 값 자리에 올 수 없는 문자라
 * "이름: [이름1] 연락처" 같은 글에서 다음 낱말을 이름으로 잘못 잡지 않는다.
 */
export function hasUnmaskedPii(text: string): boolean {
  return detectMasks(text.replace(PLACEHOLDER_RE, ";")).length > 0;
}

// ── 로컬 추출 (규칙 — AI 분석(lib/analyzeApi.ts)을 못 쓸 때의 예비) ──────────────

export interface EventItem {
  when: string | null;
  what: string;
}
export interface RiskItem {
  risk: string;
  actor: string | null;
}
export interface Extracted {
  country: string | null;
  region: string | null;
  events: EventItem[];
  risks: RiskItem[];
  issues: string[]; // AI(휴리스틱)가 제안한 조사 쟁점 후보 — 추출값과 구분
  needsConfirm: string[];
}

/** 신청인이 지금 머무는 나라 — 자료에 나와도 출신국으로 보지 않는다 */
const HOST_COUNTRIES = new Set(["한국", "대한민국"]);
/** 출신을 밝히는 말 — 이런 문장에 나온 나라를 먼저 본다 */
const ORIGIN_CUE = /출신|국적|태어|고향|본국|에서\s*왔|에서\s*온/;

/**
 * 자료에서 신청인의 출신국을 고른다 (자료 내용 기준, 추정하지 않음).
 * 1) "국적:"·"출신국:" 같은 라벨에 적힌 나라
 * 2) 출신을 밝히는 문장("~에서 태어난", "~ 출신")에 나온 나라가 하나뿐이면 그 나라
 * 3) 여러 문장에 나온 나라 중 가장 많이 나온 나라 — 같은 수로 겹치면 어느 쪽인지 알 수 없어 미상(null)
 * 예전에는 정해진 목록 순서대로 처음 걸리는 나라를 골라, 미얀마 사건 자료에 방글라데시가 한 번만 나와도 방글라데시가 됐다.
 */
export function pickOriginCountry(text: string): string | null {
  const label = firstLabel(text, ["출신국", "국적", "출신 국가"]);
  if (label) {
    const c = findCountry(label);
    if (!c) return label;
    if (!HOST_COUNTRIES.has(c)) return c;
  }
  const sentences = text.split(/[\n.。!?]+/);
  const origins = (ss: string[]) => ss.map((t) => findCountries(t).filter((c) => !HOST_COUNTRIES.has(c)));
  const cued = [...new Set(origins(sentences.filter((t) => ORIGIN_CUE.test(t))).flat())];
  if (cued.length === 1) return cued[0];
  // 나라마다 나온 문장 수
  const count = new Map<string, number>();
  for (const cs of origins(sentences)) for (const c of new Set(cs)) count.set(c, (count.get(c) ?? 0) + 1);
  const ranked = [...count].sort((x, y) => y[1] - x[1]);
  if (!ranked.length) return null;
  if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) return null;
  return ranked[0][0];
}

const RISK_KEYWORDS: { risk: string; words: string[] }[] = [
  { risk: "체포·구금", words: ["체포", "구금", "연행", "구속", "수감", "억류"] },
  { risk: "고문·가혹행위", words: ["고문", "폭행", "구타", "가혹"] },
  { risk: "박해·협박", words: ["박해", "협박", "위협", "살해", "살인", "암살"] },
  { risk: "기소·처벌", words: ["기소", "수배", "처벌", "유죄", "사형"] },
  { risk: "성적 박해·젠더", words: ["성폭력", "강간", "할례", "강제결혼", "명예살인"] },
  { risk: "종교·개종", words: ["개종", "배교", "신성모독", "종교"] },
  { risk: "정치활동", words: ["야당", "시위", "정치활동", "반정부", "운동권"] },
];

const ACTOR_KEYWORDS = ["경찰", "군", "정부", "정보기관", "민병대", "무장단체", "부족", "가족", "집단"];

/** 라벨된 값 우선, 없으면 본문에서 탐지 */
function firstLabel(text: string, labels: string[]): string | null {
  for (const l of labels) {
    const m = text.match(new RegExp(`${l}\\s*[:：)]\\s*([^\\n,;]{1,30})`));
    if (m && m[1]) return clean(m[1]);
  }
  return null;
}

export function extract(text: string): Extracted {
  const country = pickOriginCountry(text);
  const region = firstLabel(text, ["출신지", "출신 지역", "거주 지역", "지역"]);

  // 사건·시기: 연도(2019년 / 2019.3 / 2019-03)가 든 문장 조각.
  // 줄바꿈·문장부호로 끊어, 라벨 헤더 줄이 본문과 뭉치지 않게 한다.
  const events: EventItem[] = [];
  const sentences = text
    .split(/[\n.。!?]+/)
    .map((s) => clean(s))
    .filter((s) => s.length > 6);
  for (const s of sentences) {
    // 라벨 줄(이름:/출신국: …)은 사건 문장이 아니므로 건너뛴다
    if (/^(?:이름|성명|출신국|국적|출신지|주소|거주지|연락처|전화|이메일|여권|본적)\s*[:：]/.test(s)) continue;
    const ym = s.match(/((?:19|20)\d{2})\s*[년.\-/]?\s*(\d{1,2})?\s*월?/);
    if (ym) {
      const when = ym[2] ? `${ym[1]}년 ${ym[2]}월` : `${ym[1]}년`;
      events.push({ when, what: s.slice(0, 90) });
      if (events.length >= 5) break;
    }
  }

  // 위험 유형 + (근처) 행위자
  const risks: RiskItem[] = [];
  for (const { risk, words } of RISK_KEYWORDS) {
    const hit = words.find((w) => text.includes(w));
    if (!hit) continue;
    const idx = text.indexOf(hit);
    const around = text.slice(Math.max(0, idx - 40), idx + 40);
    const actor = ACTOR_KEYWORDS.find((a) => around.includes(a)) ?? null;
    risks.push({ risk, actor });
  }

  // AI(휴리스틱) 제안 쟁점 — 추출값에서 파생. 명확히 '제안'으로 표시해 쓰는 곳에서 구분.
  const issues: string[] = [];
  const where = country ?? "출신국";
  for (const r of risks) {
    issues.push(`${where}의 ${r.risk} 실태${r.actor ? ` (${r.actor}에 의한)` : ""}`);
  }
  if (text.match(/보호|신고|도움/) && !issues.some((i) => i.includes("보호"))) {
    issues.push(`${where} 당국의 보호 실태 및 실효성`);
  }
  if (text.match(/귀국|송환|강제송환/)) {
    issues.push(`귀국 시 공항·당국 심문 등 재박해 위험`);
  }

  return { country, region, events, risks, issues, needsConfirm: needsConfirmOf({ country, region, events, risks }) };
}

/** 자료에서 찾지 못해 인터뷰에서 확인해야 할 항목 (규칙 추출·AI 추출 공통) */
export function needsConfirmOf(ex: Pick<Extracted, "country" | "region" | "events" | "risks">): string[] {
  const needsConfirm: string[] = [];
  if (!ex.country) needsConfirm.push("출신 국가");
  if (!ex.region) needsConfirm.push("출신 지역(도·주 단위)");
  if (ex.events.length === 0) needsConfirm.push("주요 사건과 시기");
  if (ex.risks.length === 0) needsConfirm.push("주장하는 위험과 행위자");
  return needsConfirm;
}

// ── 파일 읽기 (PDF 텍스트를 브라우저 안에서 추출) ──────────────────────────
//
// 원칙: 추출·비식별화는 모두 브라우저에서 한다. pdf.js 워커도 앱에 번들해
// 로컬에서 실행하므로, PDF 원본 바이트는 어떤 서버로도 나가지 않는다.
// 글자가 거의 없는 스캔 PDF는 오류가 아니라 scan으로 통과시킨다 — 내용은 분석하지 않고,
// 비식별 화면에서 사용자가 쪽 이미지를 직접 가린다(이미지는 브라우저 메모리에만 둔다).

/** 다음 항목의 y가 글자 높이의 이 배수보다 많이 움직이면 다른 줄로 보고 줄바꿈한다. */
const LINE_BREAK_Y_RATIO = 0.5;
/** 같은 줄에서 항목 사이 가로 간격이 글자 높이의 이 배수 이하면 한 단어(글자 쪼개짐)로 보고 붙인다. */
const JOIN_GAP_RATIO = 0.2;

/** pdf.js getTextContent()의 항목 중 필요한 필드만 (TextMarkedContent는 str이 없어 건너뛴다) */
type PdfTextItem =
  | { str: string; transform: number[]; width: number; hasEOL: boolean }
  | { type: string };

/**
 * 한 페이지의 텍스트 항목을 위치 기준으로 잇는다.
 * 글자 단위로 쪼개진 PDF("홍","길","동")도 단어로 붙이고, 줄이 바뀌면 \n을 넣는다.
 * 회전·세로쓰기 항목은 가로 간격을 잴 수 없으므로 기존처럼 공백으로 잇는다.
 */
export function joinTextItems(items: readonly PdfTextItem[]): string {
  return joinTextItemsWithSpans(items).text;
}

/** joinTextItems와 같은 텍스트 + 항목마다 그 텍스트에서 차지하는 [시작, 끝) 위치(이어 붙이지 않은 항목은 null). */
export function joinTextItemsWithSpans(items: readonly PdfTextItem[]): { text: string; spans: ([number, number] | null)[] } {
  let out = "";
  const spans: ([number, number] | null)[] = [];
  let prev: { transform: number[]; width: number } | null = null;
  let eol = false;
  for (const it of items) {
    if (!("str" in it)) {
      spans.push(null);
      continue;
    }
    // 빈 항목은 대개 줄끝 표시뿐이고 위치값이 실제 글자와 달라 간격 계산에 쓰지 않는다
    if (!it.str) {
      spans.push(null);
      eol ||= it.hasEOL;
      continue;
    }
    if (prev) {
      const [a, b, c, d, x, y] = it.transform;
      const [pa, pb, pc, pd, px, py] = prev.transform;
      // 회전·세로쓰기·뒤집힌 글자: 가로 간격이 의미 없으므로 공백
      const rotated = b !== 0 || c !== 0 || pb !== 0 || pc !== 0 || a <= 0 || pa <= 0;
      const h = Math.max(Math.abs(d), Math.abs(pd));
      if (rotated) out += " ";
      else if (eol) out += "\n";
      else if (Math.abs(y - py) > LINE_BREAK_Y_RATIO * h) out += "\n";
      else if (x - (px + prev.width) > JOIN_GAP_RATIO * h) out += " ";
    }
    const start = out.length;
    out += it.str;
    spans.push([start, out.length]);
    prev = it;
    eol = it.hasEOL;
  }
  return { text: out, spans };
}

export interface ReadResult {
  supported: boolean;
  text: string;
  /** 글자가 거의 없는 PDF(스캔본)·사진. OCR로 글자를 읽지 못했으면 text는 비어 있고 분석에서 빠진다 */
  scan?: boolean;
  /**
   * OCR로 읽은 쪽들 — 미리보기가 다시 읽지 않고 그대로 쓴다. 스캔본·사진은 모든 쪽,
   * 글자 PDF에 이미지 쪽이 섞였으면 그 쪽만(글자 쪽은 null). text는 쪽 순서대로 쪽 글자를 빈 줄로 이은 것
   */
  pages?: FileOcr;
  reason?: string;
}

/**
 * 쪽당 평균 글자 수(공백 제외)가 이보다 적으면 텍스트 없는 스캔 PDF로 본다.
 * 스캔본에서도 쪽번호·스캐너 워터마크("Scanned with CamScanner" = 20자) 정도는 잡히므로 그보다 높게,
 * 실제 글 한 쪽(대개 수백 자)보다는 훨씬 낮게 잡았다.
 */
export const MIN_CHARS_PER_PAGE = 30;

/** 비식별 완료 안내. Scan/PdfMaskPreview 공용. n에는 직접 가린 곳도 들어가므로 "자동으로"를 붙이지 않는다 */
export const maskDoneText = (n: number) =>
  n === 0 ? "자동으로 찾은 항목이 없어요. 문서를 확인해 주세요." : `${n}곳을 가렸어요. 빠진 곳이 없는지 확인해 주세요.`;

export const SCAN_REASON =
  "자동 비식별이 어려운 파일입니다. 이름·사건번호 등 개인정보를 직접 가린 뒤 다시 올려 주세요.";

export function isTextTooSparse(text: string, numPages: number): boolean {
  return text.replace(/\s/g, "").length < MIN_CHARS_PER_PAGE * Math.max(1, numPages);
}

/** 올린 파일 목록이 그대로인지(같은 File·같은 순서). 텍스트로 비교하면 스캔본끼리(둘 다 "")를 구분하지 못한다 */
export const sameFiles = (a: readonly File[], b: readonly File[]) => a.length === b.length && a.every((f, i) => f === b[i]);

function isPdf(file: File): boolean {
  return (
    file.type === "application/pdf" ||
    (file.name.split(".").pop() ?? "").toLowerCase() === "pdf"
  );
}

/** OCR한 쪽들 → 읽기 결과. 글자가 거의 없으면 지금처럼 '직접 가리는 스캔'으로 */
function ocrResult(pages: OcrPage[]): ReadResult {
  // readPdfText와 같은 모양: 글자 있는 쪽마다 뒤에 빈 줄
  const text = pages.map((p) => p.text).filter(Boolean).map((t) => t + "\n\n").join("");
  if (isTextTooSparse(text, pages.length)) return { supported: true, scan: true, text: "" };
  return { supported: true, scan: true, text, pages };
}

/** OCR용 쪽 이미지 폭(px) — A4 약 240dpi. 더 크면 느리고 메모리만 든다 */
const OCR_WIDTH = 2000;

/** 스캔 OCR 진행: ocr = 업로드 묶음이 함께 쓰는 OCR(없으면 OCR 없이 스캔으로), onPage = n/m쪽째 읽는 중 */
export interface OcrOptions {
  ocr?: Ocr;
  onPage?: (n: number, m: number) => void;
}

async function readPdfText(
  file: File,
  onProgress?: (pct: number) => void,
  { ocr, onPage }: OcrOptions = {},
): Promise<ReadResult> {
  try {
    const pdfjs = await import("pdfjs-dist");
    // 워커를 앱에 번들해 로컬 실행 (CDN·서버로 데이터가 나가지 않음)
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.min.mjs",
      import.meta.url,
    ).toString();

    const data = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data }).promise;
    // 쪽마다 글자 — 글자 층이 거의 없는 쪽(이미지 쪽)을 쪽 단위로 가려내려고 따로 둔다
    const lines: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      onProgress?.(Math.round((p / doc.numPages) * 100));
      lines.push(joinTextItems(content.items).replace(/[ \t]+/g, " ").trim());
    }
    const out = lines.filter(Boolean).map((l) => l + "\n\n").join("");
    const numPages = doc.numPages;
    const sparse = isTextTooSparse(out, numPages);
    const chars = (s: string) => s.replace(/\s/g, "").length;
    // 글자 PDF 안에 섞인 이미지 쪽 (쪽 번호)
    const scanPages = sparse ? [] : lines.flatMap((l, i) => (chars(l) < MIN_CHARS_PER_PAGE ? [i + 1] : []));
    if (!ocr || (!sparse && !scanPages.length)) {
      await doc.destroy();
      return sparse ? { supported: true, scan: true, text: "" } : { supported: true, text: out };
    }
    const read = async (p: number) => {
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: OCR_WIDTH / base.width });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas 2d 없음");
      await page.render({ canvasContext: ctx, viewport }).promise;
      const res = await ocr.read(canvas);
      canvas.width = canvas.height = 0; // 쪽 이미지 메모리를 바로 놓는다
      return res;
    };
    try {
      if (sparse) {
        const pages: OcrPage[] = [];
        for (let p = 1; p <= numPages; p++) {
          onPage?.(p, numPages);
          pages.push(await read(p));
        }
        return ocrResult(pages);
      }
      // 섞인 PDF: 이미지 쪽만 OCR. pages[i] = 그 쪽 OCR, null = pdf.js 글자 쪽. OCR이 글자 층보다 적게 읽으면 글자 층을 그대로 쓴다
      const pages: (OcrPage | null)[] = lines.map(() => null);
      for (const [k, p] of scanPages.entries()) {
        onPage?.(k + 1, scanPages.length);
        const op = await read(p);
        if (chars(op.text) > chars(lines[p - 1])) pages[p - 1] = op;
      }
      if (!pages.some(Boolean)) return { supported: true, text: out };
      const text = lines.map((l, i) => pages[i]?.text ?? l).filter(Boolean).map((t) => t + "\n\n").join("");
      return { supported: true, text, pages };
    } catch (err) {
      // OCR이 안 되면 지금처럼: 전체 스캔은 직접 가리는 스캔으로, 섞인 PDF는 글자 층만 (내용은 남기지 않음)
      console.warn("[readPdfText] OCR 실패:", err);
      return sparse ? { supported: true, scan: true, text: "" } : { supported: true, text: out };
    } finally {
      await doc.destroy();
    }
  } catch (err) {
    // 원인 파악용: 실제 오류를 브라우저 콘솔에 남긴다 (파일 이름·내용은 남기지 않음 — 개인정보가 있을 수 있음)
    console.warn("[readPdfText] PDF 읽기 실패:", err);
    // pdf.js가 알려 주는 원인(오류 이름)을 그대로 안내로 옮긴다
    const name = err instanceof Error ? err.name : "";
    const reason =
      name === "PasswordException" ? PDF_PASSWORD : name === "InvalidPDFException" ? PDF_INVALID : PDF_UNREADABLE;
    return { supported: false, text: "", reason };
  }
}

export const PDF_PASSWORD = "암호가 걸린 PDF예요. 암호를 풀고 다시 올려 주세요.";
export const PDF_INVALID = "PDF 파일이 아니거나 내용이 깨졌어요. 원본에서 PDF로 다시 저장해 올려 주세요.";
export const PDF_UNREADABLE = "PDF를 여는 중 오류가 났어요. 다른 프로그램에서 PDF로 다시 저장해 올려 주세요.";

// 문서(docx·hwpx·hwp)를 못 읽은 원인별 안내 — 원인을 모를 때만 "깨졌어요"라고 한다
export const DOC_UNREADABLE = "파일 내용이 깨졌거나 잘려서 열 수 없어요. 원본에서 다시 저장하거나 PDF로 저장해 올려 주세요.";
export const DOC_EMPTY = "문서에 글자가 없어요. 그림만 든 문서라면 PDF나 사진(JPG·PNG)으로 올려 주세요.";
export const DOC_WRONG_FORMAT = "확장자와 실제 파일 형식이 달라요. 원래 프로그램에서 열어 다시 저장하거나 PDF로 저장해 올려 주세요.";
export const DOC_PASSWORD = "암호가 걸렸거나 옛 형식(DOC)인 문서예요. 암호를 풀고 DOCX나 PDF로 다시 저장해 올려 주세요.";

const startsWith = (buf: Uint8Array, sig: readonly number[]) => sig.every((b, i) => buf[i] === b);
const ZIP_SIG = [0x50, 0x4b]; // "PK" — docx·hwpx
const OLE_SIG = [0xd0, 0xcf, 0x11, 0xe0]; // hwp, 그리고 암호 걸린 Office 문서·옛 doc

/** 문서를 못 읽은 원인: 파일 첫 바이트(실제 형식)와 읽다가 난 오류로 가린다 */
function docFailReason(buf: Uint8Array, ext: "docx" | "hwpx" | "hwp", err: unknown): string {
  const message = err instanceof Error ? err.message : "";
  if (ext === "hwp") {
    // 한글 문서의 머리표(FileHeader)가 없거나 다르면 한글 문서가 아니다
    const notHwp = !startsWith(buf, OLE_SIG) || message === "not hwp" || message === "no FileHeader";
    return notHwp ? DOC_WRONG_FORMAT : DOC_UNREADABLE;
  }
  if (startsWith(buf, OLE_SIG) || message === "encrypted") return DOC_PASSWORD;
  if (!startsWith(buf, ZIP_SIG)) return DOC_WRONG_FORMAT;
  // ZIP이긴 한데 문서 본문이 없다 — 다른 종류의 ZIP에 확장자만 붙인 파일
  if (message === "no word/document.xml" || message === "no sections") return DOC_WRONG_FORMAT;
  return DOC_UNREADABLE;
}

export const HWP_PASSWORD = "암호가 걸린 한글 문서예요. 한글에서 암호를 풀고 다시 올려 주세요.";
export const HWP_DISTRIBUTION = "배포용 한글 문서는 읽을 수 없어요. 원본 문서나 PDF로 올려 주세요.";

/** hwpx·docx(ZIP)·hwp(CFB): 브라우저 안에서 글자만 꺼낸다. 원본·푼 내용은 서버로 보내지 않는다 */
async function readDocText(file: File, ext: "docx" | "hwpx" | "hwp"): Promise<ReadResult> {
  const buf = new Uint8Array(await file.arrayBuffer());
  try {
    const text = ext === "docx" ? await docxText(buf) : ext === "hwpx" ? await hwpxText(buf) : await hwpText(buf);
    if (text.replace(/\s/g, "")) return { supported: true, text };
    return { supported: false, text: "", reason: DOC_EMPTY };
  } catch (err) {
    if (err instanceof HwpLockedError)
      return { supported: false, text: "", reason: err.kind === "password" ? HWP_PASSWORD : HWP_DISTRIBUTION };
    // 원인 파악용 (파일 이름·내용은 남기지 않음)
    console.warn("[readDocText] 문서 읽기 실패:", err);
    return { supported: false, text: "", reason: docFailReason(buf, ext, err) };
  }
}

/** jpg·png 사진 — 1쪽짜리 스캔으로 다룬다 */
export function isOcrImage(file: File): boolean {
  return /^image\/(jpeg|png)$/.test(file.type) || /\.(jpe?g|png)$/i.test(file.name);
}

async function readImageText(file: File, { ocr, onPage }: OcrOptions): Promise<ReadResult> {
  if (!ocr) return { supported: true, scan: true, text: "" };
  try {
    onPage?.(1, 1);
    const canvas = await imageCanvas(file);
    const page = await ocr.read(canvas);
    canvas.width = canvas.height = 0;
    return ocrResult([page]);
  } catch (err) {
    console.warn("[readImageText] OCR 실패:", err);
    return { supported: true, scan: true, text: "" };
  }
}

export async function readFileText(
  file: File,
  onProgress?: (pct: number) => void,
  ocrOpts: OcrOptions = {},
): Promise<ReadResult> {
  if (isPdf(file)) return readPdfText(file, onProgress, ocrOpts);
  const ext = (file.name.split(".").pop() ?? "").toLowerCase();
  if (ext === "docx" || ext === "hwpx" || ext === "hwp") return readDocText(file, ext);
  if (isOcrImage(file)) return readImageText(file, ocrOpts);
  // 그 밖의 사진(HEIC 등)은 브라우저가 열지 못한다
  if (file.type.startsWith("image/")) return { supported: false, text: "", reason: SCAN_REASON };
  return {
    supported: false,
    text: "",
    reason: "지금은 PDF·HWP·HWPX·DOCX·JPG·PNG 파일만 받아요. 이 형식 중 하나로 저장해 올려 주세요.",
  };
}
