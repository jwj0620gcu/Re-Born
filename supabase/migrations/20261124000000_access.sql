-- 접근 제어 1단계: 기관 · 구성원 · 접근 코드.
--
-- 운영자(우리 팀)가 기관과 접근 코드를 만든다. 코드를 받은 사람은 브라우저에서 익명 로그인한 뒤
-- redeem_access_code()로 그 기관의 구성원이 된다. 계정·비밀번호는 만들지 않는다.
-- 구성원 자격은 들어올 때 쓴 코드가 유효한 동안만 인정한다(차단·만료 즉시 끊김).

create extension if not exists pgcrypto;

-- ── 표 ────────────────────────────────────────────────────────────────
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text,
  -- 운영자는 SQL로만 지정한다 (supabase/README.md). 아래 protect_is_operator 트리거가 스스로 바꾸는 것을 막는다
  is_operator boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.access_codes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  -- "COI" + 무작위 9자 (헷갈리는 0/O/1/I 제외한 32자 → 45비트). 운영자 화면에서 링크로 복사해 전달한다
  code text not null unique check (code = upper(code) and code ~ '^[A-Z0-9]{12}$'),
  holder_name text check (holder_name is null or length(holder_name) <= 60),
  holder_email text check (holder_email is null or (holder_email = lower(trim(holder_email)) and holder_email like '%_@_%.__%')),
  expires_at timestamptz, -- null = 만료 없음
  revoked_at timestamptz,
  use_count integer not null default 0,
  last_used_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index access_codes_org_idx on public.access_codes (org_id);

create table public.memberships (
  user_id uuid not null references public.profiles (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  -- 들어올 때 쓴 코드. 코드를 지우면 구성원 자격도 지운다
  access_code_id uuid not null references public.access_codes (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, org_id)
);

-- 코드 대입 방지: 익명 사용자별 실패 기록 (성공하면 지운다)
create table public.access_code_failures (
  user_id uuid not null references auth.users (id) on delete cascade,
  failed_at timestamptz not null default now()
);
create index access_code_failures_user_idx on public.access_code_failures (user_id, failed_at);

-- ── 권한 확인 함수 ────────────────────────────────────────────────────
create function public.is_operator() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_operator from public.profiles p where p.id = (select auth.uid())), false);
$$;

-- 그 기관의 유효한 구성원인가: 들어올 때 쓴 코드가 차단되지 않았고 기간이 남아 있어야 한다
create function public.is_org_member(target_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.access_codes c on c.id = m.access_code_id
    where m.user_id = (select auth.uid())
      and m.org_id = target_org
      and c.revoked_at is null
      and (c.expires_at is null or c.expires_at > now())
  );
$$;

-- 지금 로그인한 사람의 접근 상태 — 브라우저(입장 화면)와 서버 함수(API 보호)가 함께 쓴다
create function public.current_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'isOperator', public.is_operator(),
    'org', (
      select jsonb_build_object('id', o.id, 'slug', o.slug, 'name', o.name)
      from public.memberships m
      join public.access_codes c on c.id = m.access_code_id
      join public.organizations o on o.id = m.org_id
      where m.user_id = (select auth.uid())
        and c.revoked_at is null
        and (c.expires_at is null or c.expires_at > now())
      order by m.created_at desc
      limit 1
    )
  );
$$;

-- ── 운영자 표시 보호 ──────────────────────────────────────────────────
-- 브라우저에서 온 요청(anon/authenticated)은 운영자가 아니면 is_operator를 바꿀 수 없다.
-- SQL 편집기·service_role은 그대로 통과한다(운영자 지정은 거기서 한다).
create function public.protect_is_operator() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') and not public.is_operator() then
    if tg_op = 'INSERT' then
      new.is_operator := false;
    else
      new.is_operator := old.is_operator;
    end if;
  end if;
  return new;
end;
$$;

create trigger profiles_protect_is_operator
  before insert or update on public.profiles
  for each row execute function public.protect_is_operator();

-- ── 코드 확인 ─────────────────────────────────────────────────────────
-- 익명 로그인한 브라우저가 부른다. 맞으면 그 사람을 기관 구성원으로 만들고 기관 정보를 돌려준다.
-- 틀리면 null. 15분 안에 5번 틀리면 'too_many_attempts' 예외.
create function public.redeem_access_code(input_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  normalized text := upper(regexp_replace(coalesce(input_code, ''), '[\s-]', '', 'g'));
  hit record;
begin
  if uid is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is not true then
    -- 이메일 계정(운영자)에는 코드를 붙이지 않는다
    raise exception 'anonymous_session_required' using errcode = '42501';
  end if;

  if (select count(*) from public.access_code_failures f
      where f.user_id = uid and f.failed_at > now() - interval '15 minutes') >= 5 then
    raise exception 'too_many_attempts' using errcode = 'P0001';
  end if;

  -- 유효한 코드 하나를 찾으면서 사용 횟수를 올린다 (차단과 동시에 일어나도 조건을 다시 확인)
  update public.access_codes c
     set use_count = c.use_count + 1, last_used_at = now()
   where c.code = normalized
     and c.revoked_at is null
     and (c.expires_at is null or c.expires_at > now())
  returning c.id, c.org_id, c.holder_name into hit;

  if not found then
    insert into public.access_code_failures (user_id) values (uid);
    return null;
  end if;

  delete from public.access_code_failures f where f.user_id = uid;

  insert into public.profiles (id, name) values (uid, hit.holder_name)
    on conflict (id) do update set name = excluded.name;

  insert into public.memberships (user_id, org_id, access_code_id) values (uid, hit.org_id, hit.id)
    on conflict (user_id, org_id) do update set access_code_id = excluded.access_code_id, created_at = now();

  return (select jsonb_build_object('id', o.id, 'slug', o.slug, 'name', o.name)
          from public.organizations o where o.id = hit.org_id);
end;
$$;

-- ── 행 단위 접근 규칙 ─────────────────────────────────────────────────
alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.access_codes enable row level security;
alter table public.memberships enable row level security;
alter table public.access_code_failures enable row level security; -- 정책 없음: 함수만 쓴다

create policy organizations_operator_all on public.organizations
  for all to authenticated using (public.is_operator()) with check (public.is_operator());
create policy organizations_member_select on public.organizations
  for select to authenticated using (public.is_org_member(id));

create policy profiles_operator_all on public.profiles
  for all to authenticated using (public.is_operator()) with check (public.is_operator());
create policy profiles_self_select on public.profiles
  for select to authenticated using (id = (select auth.uid()));

create policy access_codes_operator_all on public.access_codes
  for all to authenticated using (public.is_operator()) with check (public.is_operator());

create policy memberships_operator_all on public.memberships
  for all to authenticated using (public.is_operator()) with check (public.is_operator());
create policy memberships_self_select on public.memberships
  for select to authenticated using (user_id = (select auth.uid()));

-- ── 실행 권한 ─────────────────────────────────────────────────────────
revoke all on function public.is_operator() from public, anon;
revoke all on function public.is_org_member(uuid) from public, anon;
revoke all on function public.current_access() from public, anon;
revoke all on function public.redeem_access_code(text) from public, anon;
revoke all on function public.protect_is_operator() from public, anon, authenticated;
grant execute on function public.is_operator() to authenticated;
grant execute on function public.is_org_member(uuid) to authenticated;
grant execute on function public.current_access() to authenticated;
grant execute on function public.redeem_access_code(text) to authenticated;
