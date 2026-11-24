-- 사건과 조사 결과 저장 (기관 단위).
--
-- 저장하는 것: 확정 쟁점(가려진 것) · 조사 조건 · 찾은 문서 목록 · 근거 카드 · 채택 여부 · 제출 정보 보완값 ·
--              채택한 근거의 원문 파일(공개 COI 문서).
-- 저장하지 않는 것: 올린 사건 자료 · 가리기 전 텍스트 · 가림 설정(원문 포함) · 인터뷰 대화.
-- 같은 기관의 유효한 구성원만 읽고 쓴다. 운영자 정책은 일부러 두지 않는다 — 운영자도 사건 내용은 못 본다.

create table public.cases (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  title text not null check (length(title) between 1 and 120),
  -- 조사에 보낸 그대로의 쟁점 문장들(브라우저에서 비식별을 거친 값)
  issues jsonb not null check (jsonb_typeof(issues) = 'array'),
  -- { country, region, period }
  conditions jsonb not null check (jsonb_typeof(conditions) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index cases_org_idx on public.cases (org_id, updated_at desc);

create table public.research_runs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  status text not null check (status in ('done', 'stopped', 'error')),
  docs jsonb not null default '[]'::jsonb check (jsonb_typeof(docs) = 'array'),
  error jsonb,
  elapsed_ms integer,
  -- 변호사가 채운 제출 정보 보완값과 호증 번호: { corrections, numbering }
  review jsonb not null default '{}'::jsonb check (jsonb_typeof(review) = 'object'),
  created_at timestamptz not null default now()
);
create index research_runs_case_idx on public.research_runs (case_id, created_at desc);

create table public.evidence_cards (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.research_runs (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  card_id text not null,
  issue_id text not null,
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  position integer not null,
  card jsonb not null check (jsonb_typeof(card) = 'object'),
  adopted boolean not null default false,
  created_at timestamptz not null default now(),
  unique (run_id, card_id)
);
create index evidence_cards_run_idx on public.evidence_cards (run_id, position);

-- 하위 행의 기관은 사건의 기관과 같아야 한다 (다른 기관 사건에 끼워 넣지 못하게)
create function public.case_in_org(target_case uuid, target_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.cases c where c.id = target_case and c.org_id = target_org);
$$;
revoke all on function public.case_in_org(uuid, uuid) from public, anon;
grant execute on function public.case_in_org(uuid, uuid) to authenticated;

create function public.touch_case() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.cases set updated_at = now() where id = new.case_id;
  return new;
end;
$$;
revoke all on function public.touch_case() from public, anon, authenticated;
create trigger research_runs_touch_case after insert or update on public.research_runs
  for each row execute function public.touch_case();
create trigger evidence_cards_touch_case after update of adopted on public.evidence_cards
  for each row execute function public.touch_case();

alter table public.cases enable row level security;
alter table public.research_runs enable row level security;
alter table public.evidence_cards enable row level security;

create policy cases_member_all on public.cases
  for all to authenticated using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));
create policy research_runs_member_all on public.research_runs
  for all to authenticated using (public.is_org_member(org_id))
  with check (public.is_org_member(org_id) and public.case_in_org(case_id, org_id));
create policy evidence_cards_member_all on public.evidence_cards
  for all to authenticated using (public.is_org_member(org_id))
  with check (public.is_org_member(org_id) and public.case_in_org(case_id, org_id));

-- ── 채택 근거 원문 보관소 ─────────────────────────────────────────────
-- 경로: <기관 id>/<sha256>. 공개 COI 문서의 수집 원본만 넣는다(사건 자료는 넣지 않는다).
insert into storage.buckets (id, name, public, file_size_limit)
values ('case-originals', 'case-originals', false, 31457280)
on conflict (id) do nothing;

create function public.original_path_org(object_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case
    when object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-f0-9]{64}$'
    then split_part(object_name, '/', 1)::uuid
  end;
$$;
grant execute on function public.original_path_org(text) to authenticated;

create policy case_originals_member_select on storage.objects
  for select to authenticated
  using (bucket_id = 'case-originals' and public.is_org_member(public.original_path_org(name)));
create policy case_originals_member_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'case-originals' and public.is_org_member(public.original_path_org(name)));
create policy case_originals_member_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'case-originals' and public.is_org_member(public.original_path_org(name)));
