/** 브라우저용 Supabase 클라이언트와, 서버 함수 호출에 로그인 토큰을 붙이는 fetch. */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ACCESS_ENABLED, SUPABASE_ANON_KEY, SUPABASE_URL } from "./config";
import { parseAccess, type Access } from "./codes";

let client: SupabaseClient | null = null;

/** 접근 제어가 켜져 있을 때만 부른다 */
export function getSupabase(): SupabaseClient {
  client ??= createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
  return client;
}

/** 지금 로그인한 사람의 접근 상태. 로그인 전이면 권한 없음 */
export async function fetchAccess(): Promise<Access> {
  const supabase = getSupabase();
  const { data: session } = await supabase.auth.getSession();
  if (!session.session) return { isOperator: false, org: null };
  const { data, error } = await supabase.rpc("current_access");
  if (error) throw new Error(error.message);
  return parseAccess(data);
}

/** 서버 함수(/api/*) 호출용 fetch: 접근 제어가 켜져 있으면 로그인 토큰을 붙인다 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  if (!ACCESS_ENABLED) return fetch(input, init);
  const { data } = await getSupabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) return fetch(input, init);
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}
