/**
 * UI 미리보기용 예시 근거 문단. 실제 COI 문서·기관의 문장이 아니다.
 * 조사 에이전트 백엔드가 연결되면 doc_id + para_ids로 원문에서 잘라낸 문단으로 대체한다.
 */
export interface Evidence {
  id: string;
  /** 문서 이름 (예시) */
  doc: string;
  page: number;
  /** 에이전트가 판단한 쟁점과의 일치도 0~100 */
  match: number;
  en: string;
  ko: string;
}

export const MOCK_EVIDENCE: Evidence[] = [
  {
    id: "ev1",
    doc: "예시 국가 정황 보고서 A",
    page: 12,
    match: 94,
    en: "Sample paragraph: Reports describe that individuals perceived as opponents of the authorities were detained without charge and that families were rarely informed of their whereabouts.",
    ko: "예시 문단: 당국의 반대자로 여겨진 사람들이 기소 없이 구금되었고, 가족에게 그 행방이 거의 알려지지 않았다는 보고가 있다.",
  },
  {
    id: "ev2",
    doc: "예시 인권 상황 보고서 B",
    page: 5,
    match: 82,
    en: "Sample paragraph: Local sources indicated that police protection for victims in rural areas was limited and that complaints were often not registered.",
    ko: "예시 문단: 현지 소식통에 따르면 농촌 지역 피해자에 대한 경찰 보호는 제한적이었고, 신고가 접수되지 않는 경우가 많았다.",
  },
  {
    id: "ev3",
    doc: "예시 정부 기관 보고서 C",
    page: 31,
    match: 67,
    en: "Sample paragraph: Freedom of movement between regions was generally permitted, although checkpoints were reported in some areas during periods of unrest.",
    ko: "예시 문단: 지역 간 이동의 자유는 대체로 허용되었으나, 소요 기간에는 일부 지역에서 검문소가 운영된 것으로 보고되었다.",
  },
  {
    id: "ev4",
    doc: "예시 NGO 조사 자료 D",
    page: 8,
    match: 45,
    en: "Sample paragraph: Interviewees described social stigma faced by returnees, but the extent of official involvement remained unclear.",
    ko: "예시 문단: 면담 대상자들은 귀환자가 겪는 사회적 낙인을 설명했지만, 당국이 어느 정도 관여했는지는 분명하지 않았다.",
  },
  {
    id: "ev5",
    doc: "예시 국가 정황 보고서 A",
    page: 18,
    match: 73,
    en: "Sample paragraph: Members of the minority group reported restrictions on access to identity documents, which affected their access to employment and services.",
    ko: "예시 문단: 소수 집단 구성원들은 신분증 발급에 제한을 받았다고 보고했으며, 이는 취업과 공공서비스 이용에 영향을 주었다.",
  },
  {
    id: "ev6",
    doc: "예시 언론 보도 모음 E",
    page: 2,
    match: 24,
    en: "Sample paragraph: The article discusses economic conditions in the capital and does not address the treatment of specific groups.",
    ko: "예시 문단: 해당 기사는 수도의 경제 상황을 다루며, 특정 집단에 대한 처우는 다루지 않는다.",
  },
  {
    id: "ev7",
    doc: "예시 인권 상황 보고서 B",
    page: 14,
    match: 91,
    en: "Sample paragraph: Human rights monitors documented cases in which individuals were threatened after returning from abroad, particularly where they had previously been involved in political activity.",
    ko: "예시 문단: 인권 감시단은 해외에서 돌아온 뒤 위협을 받은 사례를 기록했으며, 특히 과거 정치 활동에 관여했던 경우가 많았다.",
  },
  {
    id: "ev8",
    doc: "예시 정부 기관 보고서 C",
    page: 44,
    match: 56,
    en: "Sample paragraph: Courts were described as formally independent, but observers noted delays and reports of external pressure in sensitive cases.",
    ko: "예시 문단: 법원은 형식상 독립적인 것으로 설명되지만, 관찰자들은 민감한 사건에서 재판 지연과 외부 압력에 관한 보고를 지적했다.",
  },
];

/** 일치도 구간별 색: 0~30 빨강 · 31~50 주황 · 51~70 노랑 · 71~89 연두 · 90~100 초록 */
export function matchTone(pct: number) {
  if (pct <= 30) return { label: "낮음", badge: "bg-red-50 text-red-700 ring-red-200", bar: "bg-red-500" };
  if (pct <= 50) return { label: "부분", badge: "bg-orange-50 text-orange-700 ring-orange-200", bar: "bg-orange-500" };
  if (pct <= 70) return { label: "보통", badge: "bg-yellow-50 text-yellow-800 ring-yellow-300", bar: "bg-yellow-400" };
  if (pct <= 89) return { label: "높음", badge: "bg-lime-50 text-lime-800 ring-lime-300", bar: "bg-lime-500" };
  return { label: "매우 높음", badge: "bg-green-50 text-green-800 ring-green-300", bar: "bg-green-600" };
}
