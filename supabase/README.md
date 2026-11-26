# Supabase — 접근 제어와 사건 저장

운영자가 기관과 접근 코드를 만들고, 코드를 받은 사람이 그 기관 구성원으로 들어온다.
표·함수·접근 규칙은 `migrations/`에, 인증 설정은 `config.toml`에 있다.

## 처음 연결할 때

```bash
supabase link --project-ref <프로젝트 ref>   # 저장소 루트에서
supabase db push                              # migrations 적용
supabase config push                          # 인증 설정 적용(익명 로그인 켬). 확인 없이 바로 적용되니 먼저 config.toml을 본다
```

`config.toml`에서 바꿔 둔 것:

- `enable_anonymous_sign_ins = true` — 접근 코드는 익명 로그인에 붙는다. 꺼져 있으면 아무도 못 들어온다.
- `[auth.email] enable_signup = true` — 끄면 이메일 로그인 자체가 막혀 운영자도 못 들어온다. 그래서 켜 둔다.
  누가 이메일로 가입해도 권한은 없다: 운영자 표시는 SQL로만 바꿀 수 있고, 접근 코드는 익명 로그인에만 붙는다.
- 그 밖의 값은 프로젝트 기본값과 같게 맞춰 둔 것이다. `config push`는 파일 전체를 적용하므로 함부로 바꾸지 않는다.

웹앱(`web/`) 환경변수 두 개를 넣는다. 둘 다 공개 키다.

```
NEXT_PUBLIC_SUPABASE_URL=https://<프로젝트 ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon 또는 publishable 키>
```

`service_role` 키는 이 앱에서 쓰지 않는다. 어디에도 넣지 않는다.

## 운영자 계정 만들기

운영자 지정은 화면이 없다. 일부러 SQL로만 한다.

1. 대시보드 → Authentication → Users → **Add user**로 이메일·비밀번호 계정을 만든다.
2. SQL Editor에서 그 계정을 운영자로 지정한다.

```sql
insert into public.profiles (id, name, is_operator)
select id, '운영자', true from auth.users where email = '<운영자 이메일>'
on conflict (id) do update set is_operator = true;
```

이후 `/admin`에 그 계정으로 로그인한다.

## 동작

| 누가 | 어떻게 들어오나 | 할 수 있는 것 |
| --- | --- | --- |
| 운영자 | `/admin`에서 이메일·비밀번호 | 기관 만들기, 접근 코드 발급·차단, 서비스 사용 |
| 구성원 | 받은 링크(`/?org=…&code=…`)의 접근 코드 | 서비스 사용 |

- 접근 코드는 `COI` + 무작위 9자(12자리). 만료일까지 여러 기기에서 쓸 수 있다.
- 구성원 자격은 **들어올 때 쓴 코드가 유효한 동안만** 인정한다. 코드를 차단하거나 기간이 지나면
  이미 들어온 사람도 막힌다(서버 함수는 통과 기록을 1분 동안 기억하므로 길어도 1분 뒤).
- 코드를 15분 안에 5번 틀리면 그 브라우저는 15분 동안 막힌다. 익명 로그인 자체는 Supabase가 IP당 횟수를 제한한다.
- 서버 함수(`/api/analyze`·`interview`·`research`·`research/pdf`)는 구성원이나 운영자의 요청만 받는다.

## 표

- `organizations` — 기관
- `profiles` — 로그인한 사람(익명 포함). `is_operator`는 SQL로만 바꿀 수 있다(`protect_is_operator` 트리거)
- `access_codes` — 접근 코드. 운영자만 읽고 쓴다
- `memberships` — 누가 어느 기관에 어떤 코드로 들어왔는지
- `access_code_failures` — 코드 대입 방지용 실패 기록

## 사건과 조사 결과 저장

기관 구성원으로 들어온 사람이 조사를 마치면 결과가 그 기관에 저장되고, 첫 화면의 "이어서 검토하기"에서 다시 연다.

| 저장한다 | 저장하지 않는다 |
| --- | --- |
| 확정 쟁점(브라우저에서 비식별을 거쳐 조사에 보낸 값) | 올린 사건 자료 |
| 조사 조건(국가·지역·시기) | 가리기 전 텍스트 |
| 찾은 문서 목록, 근거 카드, 채택 여부 | 가림 설정(원문이 들어 있다) |
| 제출 정보 보완값, 호증 번호 | 인터뷰 대화 |
| 채택한 근거의 원문 파일(공개 COI 문서) | |

- 표: `cases` → `research_runs` → `evidence_cards`. 새로 조사하면 같은 사건에 실행이 하나 더 쌓이고, 다시 열 때는 가장 최근 실행을 보여 준다.
- 원문 보관소: Storage 버킷 `case-originals`, 경로 `<기관 id>/<sha256>`. 다시 받을 때 해시를 확인한다.
- 접근 규칙: 같은 기관의 유효한 구성원만 읽고 쓴다. **운영자 정책은 두지 않았다** — 운영자도 사건 내용은 볼 수 없다.
  운영자 계정으로만 들어온 브라우저에서는 저장하지 않는다(기관이 없으므로).
- 구성원은 기기마다 다른 익명 계정이지만 같은 기관이면 같은 사건을 본다. 사건은 기관 안에서 공유된다.
- 보관 기간·자동 삭제는 아직 없다. 사건은 목록에서 직접 지운다(원문 파일은 다른 사건이 같이 쓸 수 있어 남는다).

## 문서 창고 (지속형 RAG)

조사에서 **근거 카드가 나온** 공개 COI 문서를 쌓아 두고, 다음 조사에서 창고를 먼저 검색해 후보로 올린다.

- 쌓기: 문서 정보와, 쟁점 검색에서 상위 60위 안에 든 문단·벡터. 벡터는 앞 512차원만 다시 정규화해 반정밀도로 저장한다(무료 한도 때문).
- 찾기: 조사 시작 때 쟁점 벡터로 같은 국가의 문서를 찾아 최대 10건을 수집 후보로 올린다(쟁점마다 돌아가며 뽑는다).
  창고 후보는 수집 상한 안에서 자리를 먼저 받으므로 읽는 문서 수는 늘지 않는다.
  후보는 평소처럼 **원 주소에서 다시 받아** 확인한다 — 창고의 문단을 근거로 바로 쓰지 않는다.
- 미리 채우기: 조사를 돌리지 않고 핵심 기관 문서를 로컬에서 넣는다(아래).
- 넣지 않는 것: 사건 텍스트·쟁점 문장(쟁점은 벡터로만 보낸다), 창고 저장 제외 출처(`policy.json`의 `corpusStorageExclusions`)의 문서, 원문 파일.
- 표 `coi_documents`·`coi_paragraphs`는 행 단위 규칙만 켜고 정책을 두지 않았다. 조사 서버(비밀 키)만 읽고 쓴다.

웹앱 서버 환경변수:

```
SUPABASE_SECRET_KEY=<secret 키>   # 서버 전용. 넣으면 쌓기 시작
COI_CORPUS_SEARCH=1               # 창고 검색 켜기. 조사 결과가 달라지므로 평가 후 켠다
```

### 미리 채우기 (로컬)

웹 검색이 한 번도 찾지 못한 문서는 조사로는 쌓이지 않는다. 영국 내무부 CPIN은 gov.uk 공개 목록에서 국가별 현행 PDF를,
미 국무부는 연도별 인권·종교자유보고서(2016년 판부터)를, 캐나다 IRB는 공개 RIR 폼에서 국가별 영문 문서를 가져온다.
문서의 검색 대상 문단 전부를 넣고, AI 호출은 문단 임베딩뿐이다(선별·번역 없음).

```
cd web
npm run seed:corpus -- --list                    # CPIN이 있는 국가 이름
npm run seed:corpus -- --country Iran --dry-run  # 받아서 문단 수만 확인
npm run seed:corpus -- --country Iran            # 넣기 (이미 다 들어 있는 문서는 건너뛴다)
npm run seed:corpus -- --source usdos --country Iran --years 2016-2024  # 미 국무부 보고서
npm run seed:corpus -- --source irb --country Iran --dry-run           # IRB 목록·원문·문단 확인
npm run seed:corpus -- --source irb --country Iran                     # 캐나다 IRB RIR 적재
```

- `web/.env.local`에 `OPENAI_API_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY`가 있어야 한다.
- `--country`는 조사가 쓰는 영문 국가명과 같아야 검색에 걸린다(창고는 국가 이름이 정확히 같은 문서만 찾는다).
- gov.uk 목록에는 현행 판만 있다. CPIN 과거 판은 이 방법으로 들어오지 않는다.
- 미 국무부 주소는 규칙으로 만든다. 받은 쪽에 그 연도의 보고서 이름이 없으면 넣지 않고, state.gov의 수집 간격(5초)을 지킨다.
- IRB는 목록 폼이 제공하는 연도 범위에서 검색한다. 목록과 원문은 robots.txt 규칙에 따라 순차 요청하며, 파일이 404/410이면 2초 간격을 적용한다.
- 발행일은 원문이나 발행기관의 판본 정보에서 확인되는 값만 저장한다. 다루는 시기는 조사에서 확인되면 채운다.
- 한 문서를 여러 번에 나눠 보내 `seen_count`가 보낸 횟수만큼 늘어난다.

창고 검색은 발견 단계의 결과를 바꾼다. 켜기 전후를 `tools/retrieval_eval.py`·`tools/collection_gap.py`로 비교한다.

## 조사 기록 (사용량·번역문)

조사 동작은 바꾸지 않고 숫자만 남긴다. 비밀 키(`SUPABASE_SECRET_KEY`)가 있을 때만 저장한다.

- `research_usage` — 조사 한 번의 AI 사용량. `total`은 전체, `by_kind`는 호출 종류별(`evidence_selection` 선별·번역, `embedding` 등)로
  `{ calls, failed, hedged, input, cached, output, reasoning, webSearches, ms }`를 담는다.
  `hedged`는 느려서 같은 요청을 한 번 더 보낸 횟수다(취소된 쪽의 토큰은 응답이 없어 포함되지 않는다).
  기관·국가·쟁점 수·문서 수·카드 수는 남기고, **쟁점 문장은 남기지 않는다.**
- `coi_translations` — 근거 카드에 들어간 문단 번역. 열쇠는 문서 해시·문단 번호·모델·번역 지시 버전.
  같은 문단이 다시 번역되면 먼저 저장된 번역을 그대로 두고 `seen_count`만 올린다.
  **아직 조사에서 다시 쓰지는 않는다** — 문단이 사건 사이에 얼마나 겹치는지(`seen_count >= 2`) 먼저 본다.
  발견 전용 출처의 번역은 넣지 않는다.

조사당 비용을 볼 때:

```sql
select created_at, country, docs, cards, elapsed_ms,
       total->>'input' as input, total->>'cached' as cached, total->>'output' as output,
       total->>'reasoning' as reasoning, total->>'hedged' as hedged, total->>'webSearches' as web_searches
from research_usage order by created_at desc limit 20;
```
