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
