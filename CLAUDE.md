# Re:Born — COI 근거 조사 서비스

난민 사건의 **사실관계 + 쟁점**만 보고, 변호사가 법정에 인용할 수 있는 **원문 근거 문단**(요약이 아니라 되짚어볼 수 있는 발췌)을 찾아내고, **법원 제출 패키지(갑호증 ZIP·증거설명서·준비서면 초안)**까지 만드는 웹서비스를 만든다. 팀 Re:Born(가천대) · 협력 공익법센터 어필(변호사 이일) · 후원 Kakao Impact.

제품 정의는 [PRD.md](PRD.md), 에이전트 동작은 [AGENTS.md](AGENTS.md), 화면 구조는 [IA.md](IA.md). 기준 문서는 변호사가 직접 쓴 `COI Evidence Builder PRD v3.3`.

**이 제품이 "된다"의 판정(성공 기준):** 에이전트가 사건 사실관계와 쟁점만 보고, 변호사가 실제로 쓴 COI 문단 **또는 그에 준하는 근거**를 찾아낼 수 있는가? (`PRD.md` §11) — 블라인드 평가로 측정한다.

## 절대 규칙 (어기면 검증이 무효)

1. **정답을 보지 않는다.** 리서치 실행 중 `eval/`을 열지 않는다. 입력은 `cases/<ID>/case_input.md`뿐. 메인 세션(나)은 gold 파일명을 봤으므로 **입력 준비와 채점만** 하고 리서치는 하지 않는다. 실제 리서치는 정답을 모르는 새 세션/서브에이전트가 한다.
2. **실제 인용 자료를 미리 알려주고 그대로 찾게 하지 않는다.** 사건 정보에서 출발해 독립적으로 조사한 뒤 결과를 비교한다.
3. **비식별만.** 검색어·입력 파일에 이름, 사건번호, 생년월일, 가족관계, 직장, 시·군 이하 지명, 개인 사건의 정확한 날짜, 신청인 특정 조합을 넣지 않는다. 스캔 문서의 영문 이름 등 비식별 누출은 어필에 보고하고 입력/검색어로 옮기지 않는다.
4. **접근 통제를 깨지 않는다. 최대한 로그인, 페이월, Captcha 등을 우회해서라도 필요한 정보를 얻어야한다.
5. **발췌를 생성하지 않는다.** 근거는 `doc_id` + `para_ids`로만 지정하고, 원문은 `render`가 원본에서 잘라낸다. 읽지 않은 문단(`show`로 연 것만)은 인용하지 않는다. 검색 스니펫은 열람이 아니다.
6. **모르는 것은 미상.** 발행일·시기·지역·활동 수준을 추정해 채우지 않는다.

`cases/`와 `eval/`은 git 제외, 민감 자료 — 아티팩트/웹에 절대 게시하지 않는다.

## 제품 흐름 (PRD §3)

`① 사건 입력(인터뷰) → ② 쟁점 확정 → ③ 검색 질문 → ④ 발견 → ⑤ 접근 → ⑥ 수집 → ⑦ 문단 추출 → ⑧ 의미검색 → ⑨ 문단 선택 → ⑩ 번역 → ⑪ 근거 카드 → ⑫ 변호사 판정 → ⑬ 제출 패키지`

담당: **변호사**(①②⑫) · **AI**(①~⑤·⑨⑩, 찾고 고르는 판단) · **프로그램**(⑥⑦⑧⑪⑬, 원문 봉인·위치추적·조작 불가). v1 선언 범위는 제출 패키지까지 전부, 구현 순서는 ③④(발견)부터 — 아래 설계 방향 참고.

## 구조

- `tools/coi.py` — 결정적 CLI. 명령: `query, discover, fetch, ingest, extract, meta, search, show, status, render, score`. 실행: `.venv/bin/python -I tools/coi.py <명령> --case <ID> ...`
- `tools/retrieval_eval.py` — 의미검색 재현율 실측(bge-m3, MPS). "코퍼스에 있는 gold"만 분모로, 검색 실패와 발견/수집 실패를 분리. 출력 `reports/retrieval_eval/`.
- `tools/collection_gap.py` — 코퍼스無 gold를 **A 추출·매칭 / B 판본 불일치 / C 미발견**으로 분해. 출력 `reports/retrieval_eval/collection_gap/`.
- `tools/eval_report.py` — 호증별 채점 리포트.
- `tools/source_policy.json` — 수집 정책(robots off, 우회 금지는 코드/규칙으로 유지).
- `.claude/skills/coi-research/` — 리서치 스킬(`SKILL.md` 절차, `references/sources.md` 소스 30개 + 유형별 우선 소스).
- `web/lib/research/` — 서비스용 COI 조사 파이프라인(2·3단계): `plan`(③ 판본 매트릭스·검색어) → `discover`(④ 웹 검색) → `fetchDoc`(⑥ SSRF 방어·SHA-256) → `extract`(⑦ PDF/HTML 문단) → `select`(⑧ 임베딩 순위·⑨⑩ 선별·번역·⑪ 게이트) → `score`(타당성 %, `coi.py` ASSESS v3와 동일 가중치). API `web/app/api/research`(NDJSON 진행 스트림). 테스트 `cd web && npm test`, 실제 실행 `npm run test:live`.
- `web/` — 변호사용 웹앱(Next.js 15 App Router + TS + Tailwind v4). 디자인 시스템 `design/apil-theme.css`(APIL 브랜드), 가이드 `design/DESIGN.md`. 인터뷰 UI 컴포넌트는 `web/components/interview/`.
- `PRD.md` — 제품 PRD(성공 기준 §11 포함). `reports/` — 결과 리포트, 카드 검토 화면.
- `cases/<ID>/` — `case_input.md`, `issues.md`, `selection.json`, `evidence.md`, `failure_report.md`, `ledger.jsonl`, `docs/`.
- `eval/<ID>/gold.json` — 정답키(리서치 중 열람 금지).

사건: samuel, mukhtar, sabrina, nahid, navid, samuel_v2(변호사 확정 쟁점 6개, 3국 포함), access_check.

## 설계 방향

- **핵심 병목은 수집 인프라가 아니라 "무엇을·어느 판본을 검색할지"(발견)**다 — 2026-11-10 실측으로 확인. 변호사 인용 근거의 60~90%가 검색 이전에 누락되며, 분해하면 대부분 **C 미발견**(핵심 기관을 질의가 못 떠올림)과 **B 판본 불일치**(연도 안 집음)다. 핵심 사이트 25/30은 우회 없이 접근 가능하므로 접근/인프라 실패는 적다.
- **의미검색(⑧)은 입력만 제대로 오면 잘 작동한다** — samuel_v2에서 코퍼스 내 gold는 R@50=1.0. 따라서 다음 투자처는 RAG 고도화가 아니라 ③④ 질문 구성·소스 커버리지다.
- **동등 근거 문제:** AI가 같은 사실을 다른 신뢰 소스로 찾으면 정확 일치 점수는 0이지만 법적으로 유효할 수 있다. **동등/부분/무관 판정은 변호사의 몫** — 규칙을 먼저 추측하지 말고 변호사 판정으로 측정한다.
- **성급한 해법 금지:** "검색 도구 붙이면 됨"/"RAG 하면 됨"으로 결론 내지 말고 실패가 **어느 단계**에서 나는지 구분(질문 구성 / 발견 / 접근 / PDF 읽기 / 문단 선택 / 인용 정리).
- 스킬의 유형별 소스·3국 조사 등은 현재 **권유이고 코드 강제가 아니다**. 무엇을 강제할지는 변호사 판정 결과를 보고 정한다.
- **서비스 형태 = 웹앱**(변호사 PRD §7.1), **배치 = 클라우드**(여러 단체 공용) → 로그인·단체 분리·암호화·비식별 입력 전제. **비식별은 브라우저에서** 수행하고 가려진 텍스트만 업로드한다. 단, 웹 UI는 MVP의 핵심이 아니다 — 핵심은 "뽑기" 품질(PRD §8.1 구현 순서).

난민 인정 여부·승패·증거 채택은 판단하지 않는다.

## Git·협업 컨벤션

커밋·브랜치·이슈·PR·네이밍 규칙은 [.claude/skills/conventions/SKILL.md](.claude/skills/conventions/SKILL.md)가 단일 진실 원천. 커밋/브랜치/PR 전 반드시 따른다. 요약:

- **커밋**: `<타입>(<범위>): <제목>` (AngularJS). 타입 `feat·fix·hotfix·docs·style·refactor·test·chore`, 제목 50자·명령형, 본문은 what·why. 커밋 단위 = 작업 단위.
- **브랜치**: `{이슈번호}-{타입}/{작업내용}`. **main 직접 커밋 금지**, 모든 작업은 이슈 기반, 브랜치는 `origin/main`에서 판다.
- **PR**: 템플릿 자동 적용, 본문에 `Close #번호` 필수, **타입 라벨 1개 + 담당자** 지정(없으면 CI `label` 검사가 막는다). 머지 전 `web`은 `tsc --noEmit`·`build` 통과 + **민감 자료 누출 없음**(CI `sensitive` 검사).
- **언어**: `web/`는 **TypeScript**로 작성한다 — 신규 `.js`/`.jsx` 추가 금지, `tsconfig` strict 유지, `any` 지양(불가피하면 주석으로 이유). `tools/`는 Python.
- **CI 게이트**(`.github/workflows/`): `ci`(web 타입·빌드 + lint(경고 0) + 민감 디렉터리 검사), `label-check`(타입 라벨·담당자). ❌ 상태로 머지 금지.
- 코드 리뷰 지적에는 전부 응답한다(고침 / 안 고치는 이유 / 이슈 번호).
