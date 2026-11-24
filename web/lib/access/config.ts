/**
 * Supabase 연결 설정. 두 값 모두 브라우저에 공개되는 값이다(공개 키 — 데이터 보호는 DB의 행 단위 규칙이 한다).
 * 둘 중 하나라도 비어 있으면 접근 제어를 끈다: 설정 전의 로컬 개발·배포는 지금까지처럼 누구나 쓸 수 있다.
 */
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
export const ACCESS_ENABLED = SUPABASE_URL !== "" && SUPABASE_ANON_KEY !== "";
