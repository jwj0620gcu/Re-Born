import { describe, expect, it } from "vitest";
import { applyMasks, detectMasks } from "@/lib/deid";
import { toAsciiDigits } from "@/lib/deid/foreign";

// 모두 지어낸 값이다
const found = (text: string) => detectMasks(text).map((m) => [m.type, m.original]);
const masked = (text: string) => applyMasks(text, detectMasks(text));

describe("페르시아어 서식", () => {
  it("이름·성·아버지 이름 라벨 뒤 값", () => {
    const text = "نام: علی\nنام خانوادگی: رضایی\nنام پدر: حسن\nملیت: افغانستان";
    expect(found(text)).toEqual(expect.arrayContaining([["이름", "علی"], ["이름", "رضایی"], ["이름", "حسن"]]));
    expect(masked(text)).not.toMatch(/رضایی|علی|حسن/);
    expect(masked(text)).toContain("افغانستان");
  });
  it("페르시아 숫자·이란력 생년월일, 주민 코드", () => {
    const text = "تاریخ تولد: ۱۳۶۹/۰۵/۱۲\nکد ملی: ۰۰۱۲۳۴۵۶۷۸";
    expect(found(text)).toEqual(expect.arrayContaining([["생년월일", "۱۳۶۹/۰۵/۱۲"], ["주민번호", "۰۰۱۲۳۴۵۶۷۸"]]));
  });
  it("이란력 달 이름 날짜", () => {
    expect(found("متولد ۱۲ مرداد ۱۳۶۹ در کابل")).toContainEqual(["생년월일", "۱۲ مرداد ۱۳۶۹"]);
  });
  it("호칭 뒤 이름은 동사 앞에서 끊는다", () => {
    expect(found("آقای کریم نوری گفت که تهدید شده است")).toContainEqual(["이름", "کریم نوری"]);
  });
});

describe("아랍어 서식", () => {
  it("한 줄에 이어진 칸: 이름은 다음 라벨 앞에서 끝난다", () => {
    const text = "الاسم: محمد علي حسن  تاريخ الميلاد: ١٥ مارس ١٩٩٠";
    const got = found(text);
    expect(got).toContainEqual(["이름", "محمد علي حسن"]);
    expect(got).toContainEqual(["생년월일", "١٥ مارس ١٩٩٠"]);
    expect(masked(text)).toContain("تاريخ الميلاد");
  });
  it("레반트 달 이름·출생지·전화", () => {
    const text = "تاريخ الولادة: 3 تشرين الأول 1988\nمكان الميلاد: حلب\nرقم الهاتف: +963 944 123 456";
    expect(found(text)).toEqual(
      expect.arrayContaining([["생년월일", "3 تشرين الأول 1988"], ["주소", "حلب"], ["연락처", "+963 944 123 456"]]),
    );
  });
  it("계보 이름(… بن …)과 호칭 뒤 이름", () => {
    expect(found("وقد اعتقل خالد بن وليد في المطار")).toContainEqual(["이름", "خالد بن وليد"]);
    expect(found("قال السيد يوسف قال إنه هرب")).toContainEqual(["이름", "يوسف"]);
  });
  it("찾은 이름의 다른 등장도 가리되 낱말 안은 두지 않는다", () => {
    const out = masked("الاسم: كريم\nثم هرب كريم مع عائلته. كريمة ليست قريبة.");
    expect(out).not.toMatch(/كريم[ .]/);
    expect(out).toContain("كريمة");
  });
});

describe("러시아어·우크라이나어 서식", () => {
  it("성·이름·부칭 라벨, 대문자 라벨", () => {
    const text = "Фамилия: Иванов\nИмя: Пётр\nОТЧЕСТВО: Сергеевич\nГражданство: Россия";
    expect(found(text)).toEqual(expect.arrayContaining([["이름", "Иванов"], ["이름", "Пётр"], ["이름", "Сергеевич"]]));
    expect(masked(text)).toContain("Россия");
  });
  it("한 줄 ФИО는 다음 라벨에서 끝난다", () => {
    expect(found("ФИО: Петров Пётр Петрович Дата рождения: 01.02.1985")).toEqual(
      expect.arrayContaining([["이름", "Петров Пётр Петрович"], ["생년월일", "01.02.1985"]]),
    );
  });
  it("라벨 없는 부칭 이름·이니셜·달 이름 날짜", () => {
    const text = "Заявитель Сидоров Алексей Николаевич родился 15 марта 1990 г. Его брат Сидоров А.Н. остался в Москве.";
    const got = found(text);
    expect(got).toContainEqual(["이름", "Сидоров Алексей Николаевич"]);
    expect(got).toContainEqual(["생년월일", "15 марта 1990"]);
    expect(masked(text)).not.toMatch(/Сидоров|Алексей/);
    expect(masked(text)).toContain("Москве");
  });
  it("우크라이나어 라벨", () => {
    expect(found("Прізвище: Шевченко\nДата народження: 12.07.1979")).toEqual(
      expect.arrayContaining([["이름", "Шевченко"], ["생년월일", "12.07.1979"]]),
    );
  });
});

describe("다른 문자 숫자", () => {
  it("toAsciiDigits: 글자 수 그대로", () => {
    expect(toAsciiDigits("١٢٣ ۴۵۶ ７８９")).toBe("123 456 789");
  });
  it("아랍 숫자로 쓴 한국 휴대폰 번호도 찾는다", () => {
    expect(found("연락처 ٠١٠-١٢٣٤-٥٦٧٨")).toContainEqual(["연락처", "٠١٠-١٢٣٤-٥٦٧٨"]);
  });
});

describe("오탐 없음", () => {
  it("라벨·호칭 없는 아랍어·러시아어 본문은 그대로", () => {
    const ar = "تعرض المتظاهرون للاعتقال في دمشق عام 2012 على يد قوات الأمن.";
    const ru = "В Российской Федерации проходят выборы. Москва и Санкт-Петербург.";
    expect(detectMasks(ar)).toEqual([]);
    expect(detectMasks(ru)).toEqual([]);
  });
});
