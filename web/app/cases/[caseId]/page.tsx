import type { Metadata } from "next";
import AccessGate from "@/components/access/AccessGate";
import IntakeFlow from "@/components/intake/IntakeFlow";

/** 사건 주소는 기관 안에서 돌려 보는 링크다 — 검색 엔진에는 올리지 않는다 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** 저장된 조사 결과를 주소로 연다 (`/cases/<사건ID>?issue=<쟁점 번호>`). 받은 사람도 접근 코드로 들어온 뒤 같은 화면을 본다 */
export default async function CasePage({ params }: { params: Promise<{ caseId: string }> }) {
  const { caseId } = await params;
  return (
    <AccessGate>
      <IntakeFlow initialCaseId={caseId} />
    </AccessGate>
  );
}
