-- 문서 창고 (지속형 RAG).
--
-- 조사에서 근거 카드가 나온 공개 COI 문서의 정보와, 쟁점 검색에서 상위에 든 문단·벡터를 쌓는다.
-- 다음 조사는 쟁점 벡터로 창고를 검색해 같은 국가의 관련 문서를 수집 후보에 더한다.
-- 사건 텍스트·쟁점 문장은 넣지 않는다. 조사 서버(비밀 키)만 읽고 쓴다 — 행 단위 규칙은 켜되 정책을 두지 않는다.

create extension if not exists vector with schema extensions;

create table public.coi_documents (
  sha256 text primary key check (sha256 ~ '^[a-f0-9]{64}$'),
  url text not null,
  final_url text not null,
  kind text not null check (kind in ('pdf', 'html')),
  bytes integer not null,
  pages integer,
  publisher text,
  title text,
  published text,
  coverage text,
  series_id text,
  collection_method text,
  -- 이 문서에서 근거가 나온 조사들의 대상 국가(영문)
  countries text[] not null default '{}',
  -- 문서 전체 문단 수(창고에는 그중 일부만 들어 있다)
  paragraph_count integer not null,
  embedding_model text not null,
  seen_count integer not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index coi_documents_countries_idx on public.coi_documents using gin (countries);

create table public.coi_paragraphs (
  sha256 text not null references public.coi_documents (sha256) on delete cascade,
  para_id integer not null,
  page integer,
  page_end integer,
  text text not null,
  -- text-embedding-3 계열 벡터의 앞 512차원을 다시 정규화한 값(반정밀도). 원래 크기 그대로는 무료 한도에 담을 수 없다
  embedding extensions.halfvec(512) not null,
  primary key (sha256, para_id)
);

alter table public.coi_documents enable row level security;
alter table public.coi_paragraphs enable row level security;

-- 문서 하나를 창고에 넣는다. 같은 문서가 다시 오면 본 횟수·국가만 더하고, 새 문단만 추가한다.
create function public.archive_coi_document(doc jsonb, paragraphs jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  added integer;
begin
  insert into public.coi_documents (
    sha256, url, final_url, kind, bytes, pages, publisher, title, published, coverage,
    series_id, collection_method, countries, paragraph_count, embedding_model
  ) values (
    doc ->> 'sha256', doc ->> 'url', doc ->> 'final_url', doc ->> 'kind', (doc ->> 'bytes')::integer,
    (doc ->> 'pages')::integer, doc ->> 'publisher', doc ->> 'title', doc ->> 'published', doc ->> 'coverage',
    doc ->> 'series_id', doc ->> 'collection_method',
    array(select jsonb_array_elements_text(coalesce(doc -> 'countries', '[]'::jsonb))),
    (doc ->> 'paragraph_count')::integer, doc ->> 'embedding_model'
  )
  on conflict (sha256) do update set
    last_seen_at = now(),
    seen_count = public.coi_documents.seen_count + 1,
    countries = array(select distinct unnest(public.coi_documents.countries || excluded.countries) order by 1),
    -- 발행 정보는 비어 있던 것만 채운다
    publisher = coalesce(public.coi_documents.publisher, excluded.publisher),
    title = coalesce(public.coi_documents.title, excluded.title),
    published = coalesce(public.coi_documents.published, excluded.published);

  with inserted as (
    insert into public.coi_paragraphs (sha256, para_id, page, page_end, text, embedding)
    select doc ->> 'sha256', x.para_id, x.page, x.page_end, x.text, x.embedding::extensions.halfvec(512)
    from jsonb_to_recordset(paragraphs) as x(para_id integer, page integer, page_end integer, text text, embedding text)
    on conflict (sha256, para_id) do nothing
    returning 1
  )
  select count(*) into added from inserted;
  return added;
end;
$$;

-- 쟁점 벡터와 가장 가까운 문단을 가진 문서를 고른다(그 국가의 문서만). 문서마다 가장 가까운 문단 하나로 점수를 매긴다.
create function public.match_coi_documents(query text, country text, match_count integer, min_score double precision)
returns table (sha256 text, final_url text, title text, publisher text, published text, series_id text, score double precision)
language sql stable security definer set search_path = '' as $$
  select d.sha256, d.final_url, d.title, d.publisher, d.published, d.series_id, best.score
  from public.coi_documents d
  join lateral (
    select 1 - (p.embedding operator(extensions.<=>) query::extensions.halfvec(512)) as score
    from public.coi_paragraphs p
    where p.sha256 = d.sha256
    order by p.embedding operator(extensions.<=>) query::extensions.halfvec(512)
    limit 1
  ) best on true
  where country = any(d.countries) and best.score >= min_score
  order by best.score desc
  limit greatest(0, least(match_count, 20));
$$;

revoke all on function public.archive_coi_document(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.match_coi_documents(text, text, integer, double precision) from public, anon, authenticated;
grant execute on function public.archive_coi_document(jsonb, jsonb) to service_role;
grant execute on function public.match_coi_documents(text, text, integer, double precision) to service_role;
