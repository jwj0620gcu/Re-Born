-- 조사 기록: 조사 한 번의 AI 사용량 요약과, 근거 카드에 들어간 번역문.
--
-- 어디에 비용이 드는지(선별·번역·추론·중복 요청)와 같은 문단이 사건 사이에 얼마나 다시 번역되는지를 보기 위한 기록이다.
-- 사건 내용(쟁점 문장)은 넣지 않는다. 조사 서버(비밀 키)만 읽고 쓴다 — 행 단위 규칙은 켜되 정책을 두지 않는다.

create table public.research_usage (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid references public.organizations (id) on delete set null,
  is_operator boolean not null default false,
  country text,
  issues integer not null,
  docs integer not null,
  cards integer not null,
  elapsed_ms integer not null,
  status text not null check (status in ('done', 'error', 'cancelled')),
  -- { calls, failed, hedged, input, cached, output, reasoning, webSearches, ms }
  total jsonb not null check (jsonb_typeof(total) = 'object'),
  -- 호출 종류별 같은 모양: { evidence_selection: {...}, embedding: {...}, ... }
  by_kind jsonb not null check (jsonb_typeof(by_kind) = 'object')
);
create index research_usage_created_idx on public.research_usage (created_at desc);

create table public.coi_translations (
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  para_id integer not null,
  model text not null,
  -- 번역 지시가 바뀌면 달라지는 값. 서로 다른 지시로 만든 번역을 섞지 않는다
  prompt_version text not null,
  translation text not null,
  -- 이 문단이 번역된 횟수(처음 포함). 2 이상이면 저장해 둔 번역을 다시 썼을 때 아낄 수 있었던 횟수다
  seen_count integer not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (sha256, para_id, model, prompt_version)
);

alter table public.research_usage enable row level security;
alter table public.coi_translations enable row level security;

create function public.log_research_usage("row" jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.research_usage (org_id, is_operator, country, issues, docs, cards, elapsed_ms, status, total, by_kind)
  values (
    ("row" ->> 'org_id')::uuid, coalesce(("row" ->> 'is_operator')::boolean, false), "row" ->> 'country',
    ("row" ->> 'issues')::integer, ("row" ->> 'docs')::integer, ("row" ->> 'cards')::integer,
    ("row" ->> 'elapsed_ms')::integer, "row" ->> 'status', "row" -> 'total', "row" -> 'by_kind'
  );
$$;

-- 번역문을 넣는다. 이미 있는 문단은 먼저 저장된 번역을 그대로 두고 횟수만 올린다.
create function public.save_coi_translations(model text, prompt_version text, rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  added integer;
  total integer;
begin
  -- 인자 이름(model, prompt_version)이 열 이름과 같다: 맨 이름은 열로 읽고, 인자는 함수 이름을 붙여 쓴다
  with incoming as (
    select distinct on (x.sha256, x.para_id) x.sha256, x.para_id, x.translation
    from jsonb_to_recordset(rows) as x(sha256 text, para_id integer, translation text)
    where x.translation is not null and length(trim(x.translation)) > 0
  ), written as (
    insert into public.coi_translations as t (sha256, para_id, model, prompt_version, translation)
    select i.sha256, i.para_id, save_coi_translations.model, save_coi_translations.prompt_version, i.translation from incoming i
    on conflict (sha256, para_id, model, prompt_version) do update
      set seen_count = t.seen_count + 1, last_seen_at = now()
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) into added, total from written;
  return jsonb_build_object('added', added, 'repeated', total - added);
end;
$$;

revoke all on function public.log_research_usage(jsonb) from public, anon, authenticated;
revoke all on function public.save_coi_translations(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.log_research_usage(jsonb) to service_role;
grant execute on function public.save_coi_translations(text, text, jsonb) to service_role;
