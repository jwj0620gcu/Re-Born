/**
 * COI 조사(2단계)·근거 카드(3단계) 공용 타입.
 * 서버(파이프라인)와 브라우저(카드 화면)가 같은 모양을 쓴다.
 */

/** 조사 입력: 브라우저에서 비식별(maskOutbound)을 거친 값만 담긴다 */
export interface ResearchInput {
  issues: { id: string; text: string }[];
  country: string | null;
  region: string | null;
  /** "2015" 또는 "2015~2017" (연 단위) */
  period: string | null;
}

/** ⑦ 추출된 문단. text는 원본에서 결정적으로 잘라낸 값이며 모델이 만들지 않는다. */
export interface Paragraph {
  paraId: number;
  /** PDF 쪽 번호(1부터). 여러 쪽에 걸치면 시작 쪽. HTML은 null */
  page: number | null;
  /** 쪽을 넘어 이어진 문단이면 끝 쪽 */
  pageEnd: number | null;
  text: string;
  /** 문장부호로 끝나지 않는 40자 이상 문단 — 잘렸을 수 있음 */
  fragment: boolean;
  /** 제목·소제목으로 보이는 짧은 블록 */
  heading: boolean;
  /** PDF 각주로 보이는 블록(본문보다 작은 글자) */
  footnote: boolean;
}

export type DocKind = "pdf" | "html";
export type CollectionMethod = "scrapling_http" | "public_http";

export interface DocMeta {
  publisher: string | null;
  title: string | null;
  /** 발행일 — 문서에서 확인한 값만. 모르면 null(미상) */
  published: string | null;
  /** 다루는 시기 — 문서에서 확인한 값만. 모르면 null(미상) */
  coverage: string | null;
}

/** ⑥ 수집된 문서 */
export interface CollectedDoc {
  docId: string;
  url: string;
  finalUrl: string;
  kind: DocKind;
  sha256: string;
  bytes: number;
  accessedAt: string;
  collectionMethod?: CollectionMethod;
  publicCopy?: boolean;
  pages: number | null;
  paragraphs: Paragraph[];
  meta: DocMeta;
  /** 발견 시 붙은 소스 시리즈(있으면) */
  seriesId: string | null;
}

/** 범주 판정. AI는 범주만 고르고 숫자는 프로그램이 계산한다 (coi.py ASSESS와 동일). */
export interface Assessment {
  issue_fit: "direct" | "partial" | "background" | "none";
  time: "match" | "adjacent" | "mismatch" | "unknown";
  region: "match" | "national" | "other" | "unknown";
  group: "match" | "broader" | "other";
  activity_level: "match" | "broader" | "higher_only" | "unknown";
  risk_type: "match" | "related" | "other";
  source_tier: "gov_io" | "tribunal_coi" | "ngo_major" | "research" | "news_international" | "news_local" | "other";
  specificity: "concrete" | "general";
  stance: "supports" | "limits";
}

export interface ScorePart {
  key: keyof Omit<Assessment, "stance"> | "reading";
  label: string;
  value: string;
  points: number;
  max: number;
}

export type TextRange = { start: number; end: number };

/** ⑪ 근거 카드 — 게이트를 통과한 것만 만든다 */
export interface EvidenceCard {
  id: string;
  issueId: string;
  docId: string;
  url: string;
  finalUrl: string;
  kind: DocKind;
  sha256: string;
  accessedAt: string;
  collectionMethod?: CollectionMethod;
  meta: DocMeta;
  paraIds: number[];
  /** 원문 문단 — 수집본에서 잘라낸 텍스트 */
  original: { paraId: number; page: number | null; pageEnd: number | null; text: string; fragment: boolean }[];
  /** 문단별 국문 번역(기계 초벌). 검증 전에는 빈 배열이다. */
  translation: string[];
  annotationReview?: { translation: boolean; notes: boolean };
  /** 표시 전용. 원문과 번역을 바꾸지 않고 문장 범위만 지정한다. */
  highlight?: { paraId: number; original: TextRange; translation: TextRange };
  relevance: string;
  /** 증거설명서용 입증취지(서면 문체, "~한 사실"). 없으면 relevance를 쓴다 */
  purpose?: string;
  limits: string;
  assessment: Assessment;
  /** 쟁점-문단 타당성 % (0~100, 고정 가중치 합) */
  pct: number;
  parts: ScorePart[];
  /** 열람 범위: 이 문서에서 모델이 실제로 본 문단 비율 */
  readLevel: string;
  /** 바로가기 링크 */
  links: { source: string; pdfPage: string | null };
}

export interface IssueSupport {
  issueId: string;
  supportPct: number;
  publishers: number;
  counterCards: number;
  cards: number;
}

export type Stage = "plan" | "discover" | "access" | "collect" | "extract" | "rank" | "select";

/** 문서 단위 확인 수준 (PRD §4.1: 도구 기록으로 산출) */
export type DocLevel =
  | { kind: "found" }
  | { kind: "failed"; stage: Stage; reason: string }
  | { kind: "collected" }
  | { kind: "read"; pct: number };

export interface DocRow {
  /** 동일 문서 주소 별칭에 공통인 표시 키 */
  key?: string;
  url: string;
  title: string;
  publisher?: string | null;
  published?: string | null;
  coverage?: string | null;
  issueIds: string[];
  seriesId: string | null;
  docId: string | null;
  level: DocLevel;
}

/** NDJSON 스트림 이벤트 (2.I5 진행 상태) */
export type OriginalChunk = {
  type: "original";
  sha256: string;
  offset: number;
  total: number;
  base64: string;
};

export type ResearchEvent =
  | OriginalChunk
  | { type: "stage"; stage: Stage; issueId: string | null; status: "start" | "done"; detail?: string }
  | { type: "plan"; issueId: string; caseTypes: string[]; queries: string[]; editions: string[] }
  | { type: "doc"; row: DocRow }
  | { type: "card"; card: EvidenceCard }
  | { type: "doc_meta"; docId: string; sha256: string; meta: DocMeta }
  | { type: "card_annotations"; id: string; sha256: string; annotations: Pick<EvidenceCard, "translation" | "relevance" | "limits" | "purpose" | "annotationReview" | "highlight"> }
  | { type: "support"; support: IssueSupport[] }
  | { type: "log"; message: string }
  | { type: "error"; code: string; message: string }
  /** keptIds: 게재본 중복 제거 후 남은 카드 id — 화면은 이 목록으로 최종 정리한다 */
  | { type: "done"; cards: number; docs: number; elapsedMs: number; keptIds: string[] };
