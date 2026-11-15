---
name: conventions
description: Re:Born 팀의 Git·코드 컨벤션 상세 가이드. 커밋 메시지 작성, 브랜치 생성/네이밍, 이슈 발급, PR 생성·머지, 코드/파일 네이밍 규칙이 필요할 때 참조한다. 커밋하거나 브랜치를 만들거나 PR을 올리기 전에 반드시 이 규칙을 따를 것.
---

# Re:Born Git · 코드 컨벤션

핵심 요약은 [CLAUDE.md](../../../CLAUDE.md)의 "Git·협업 컨벤션" 절에 있다. 이 문서는 상세 기준.

> **프로젝트 절대 규칙([CLAUDE.md](../../../CLAUDE.md)「절대 규칙」)이 항상 우선한다.** 특히 `cases/`·`eval/`·`input/`·`reports/`는 커밋·푸시·게시 금지(비식별 전 원본·정답셋). 커밋 전 반드시 확인한다.

## 1. 커밋 컨벤션 (AngularJS 규칙 기반)

```
<타입>(<범위>): <제목>

<본문>          ← 선택
<푸터>          ← 선택
```

**타입** (필수):

| 타입 | 용도 |
| --- | --- |
| `feat` | 새로운 기능 추가 |
| `fix` | 버그 수정 |
| `hotfix` | 서비스 중 긴급 수정 |
| `docs` | 문서 수정 (README, 주석 등) |
| `style` | 코드 포맷팅 등 로직 변경 없는 수정 |
| `refactor` | 기능 변경 없는 리팩터링 |
| `test` | 테스트 코드 추가/수정 |
| `chore` | 빌드 설정·의존성 등 기타 |

**규칙**:
- 제목 50자 이내, 마침표 없음, 명령형("추가", "수정")
- 범위(scope)는 영문 권장: 컴포넌트명(`InterviewStep`)·모듈명(`deid`)·영역명(`web`, `tools`)
- 본문은 어떻게(how)가 아니라 **무엇을(what)·왜(why)** — 변경 동기와 이전 동작과의 차이
- 푸터에 이슈 참조: `Closes #123`, `Resolves #321`, `Related to #100`
- 하위 호환이 깨지면 푸터에 `BREAKING CHANGE:` + 마이그레이션 안내
- **커밋 단위 = 작업(기능) 단위** — 파일 단위 금지, 너무 크거나 작지 않게
- Claude가 만든 커밋은 푸터에 `Co-Authored-By: Claude ...`.

**예시**:
```
feat(deid): 스캔 문서 이미지 리댁션 경로 추가
fix(interview): IME 조합 중 Enter 전송 버그 해결
refactor(coi): 문단 추출 로직 분리
chore(deps): 의존성 업데이트
```

## 1-1. 이슈 발급

이슈는 **저장소 템플릿으로 만든다** — `.github/ISSUE_TEMPLATE/`의 `🐛 버그(fix)` 또는
`✨ 기능(feat)`. 템플릿이 타입 라벨을 자동으로 달아 준다(담당자는 본인이 수동 지정).

`gh issue create`로 만들 때는 템플릿이 안 붙으므로 **네 칸과 라벨·담당자를 손으로 채운다.**

```bash
gh issue create --title "작은 화면에서 인터뷰 입력칸이 가려짐" \
  --label "🐛fix" --assignee "@me" --body-file issue.md
```

| 칸 | 내용 |
| --- | --- |
| `## 🌳 브랜치명` | `{이슈번호}-{타입}/{작업내용}` — 이슈를 판 뒤 번호를 채운다 |
| `## 📂 브랜치 타입` | 해당하는 것 하나에 `[x]` |
| `## 📝 상세 내용` | 버그는 **무엇이 잘못됐나 · 어떻게 재현하나 · 원래 어떻게 돼야 하나**, 기능은 무엇을 왜 만드는지 |
| `## ✅ 체크리스트` | 실제로 할 일. "무엇을 해야 하나"에 적은 것을 항목으로 옮긴다 |

- **제목**은 접두사 없이 짧은 자연어. `fix:` 같은 접두사도, 함수·컴포넌트 이름도 쓰지 않는다.
- **라벨**은 타입 하나(`🐛fix`·`✨feat`·`♻️refactor`·`📝docs`·`🔧chore`·`🔥hotfix`).
- **담당자**는 본인. 아무도 안 맡은 이슈는 목록에서 존재감이 없어 그대로 묻힌다.

## 2. 브랜치 전략 (GitHub Flow)

흐름: **이슈 생성(→브랜치 자동 생성) → 브랜치 작업 → 커밋 → 푸시 → PR → 리뷰 → main 머지**

**브랜치명**: `{이슈번호}-{타입}/{작업내용}`

| 타입 | 용도 | 예시 |
| --- | --- | --- |
| feat | 기능 구현 | `1-feat/비식별-정확도` |
| fix | 버그 수정 | `2-fix/인터뷰-엔터-버그` |
| hotfix | 긴급 수정 | `3-hotfix/업로드-오류` |
| refactor | 리팩터링 | `4-refactor/추출-로직` |
| docs | 문서 | `5-docs/README-업데이트` |
| chore | 기타 | `6-chore/의존성-업데이트` |

**철칙**:
- `main`에 직접 커밋 금지 — 항상 브랜치에서 작업 후 PR
- 모든 작업은 이슈 기반 (이슈 없이 브랜치 만들지 않기)
- **브랜치는 로컬 `main` 을 거치지 말고 `origin/main` 에서 판다**

  ```bash
  git fetch origin
  git switch -c {이슈번호}-{타입}/{작업내용} origin/main
  ```

  `main` 과 `origin/main` 은 다른 것이다. 다른 사람이 PR 을 머지하면 **`origin/main` 만**
  움직이고 로컬 `main` 은 그 자리에 멈춰 있다 — `git fetch` 를 해도 안 따라온다(fetch 는
  `origin/main` 만 갱신한다). 그래서 `git switch main && git switch -c …` 는 **여러 개
  뒤처진 자리에서 브랜치를 파는 일**이 되어, 그사이 들어온 기능이 없는 버전의 파일이
  담기고 머지할 때 되돌아갈 수 있다.
- 푸시한 커밋을 수정할 땐 `--force`가 아니라 `--force-with-lease`
- 머지된 로컬 브랜치는 삭제 (`git branch -d`)

## 3. Pull Request

- **제목: `fix:`/`feat:` 등 접두사 + 짧은 자연어 요약(10~20자 내외).** 두 가지를 모두 피한다 — ① 과한 개발 용어(컴포넌트명·함수명·내부 구현어) ② 장문 서술형 문장(AI가 쓴 티 나는 설명체).
  - ✅ `fix: AI 연결 안 됐을 때 안내 표시` / ✅ `feat: 인터뷰 쟁점 확정 단계 추가`
  - ❌ `fix(deid): maskSpan 경계 클램프` (구현 용어) / ❌ `비식별이 안 된 채 업로드되면 가짜 응답 대신 바로 알려줌` (서술형 장문)
  - GitHub **이슈 제목**은 접두사 없이 같은 톤으로 짧게 (예: `작은 화면에서 인터뷰 입력칸이 가려짐`)
- 본문: 변경 사항 상세 + **`Close #이슈번호` 필수** (기술 상세·구현 용어는 본문에서 자유롭게)
- **Assignee 본인 할당 + 타입 라벨 태깅**, 리뷰어 지정. 빠뜨리면 CI `label` 검사가 막는다.
  - `gh pr create`는 라벨·담당자를 **자동으로 안 단다** — 만들 때 같이 준다.

```bash
gh pr create --base main --title "fix: 라벨 빠뜨리는 것 막기" \
  --label "🐛fix" --assignee "@me" --body-file pr.md
```

  타입 라벨은 하나만: `✨feat` · `🐛fix` · `🔥hotfix` · `♻️refactor` · `📝docs` · `🔧chore`.
  커밋 타입과 같은 것을 고른다. 라벨이 없으면 목록에서 색 띠가 없어 무슨 작업인지 안 읽히고,
  담당자가 없으면 누가 잡고 있는지 몰라 그대로 묻힌다.

**PR 본문 템플릿**: `.github/pull_request_template.md`가 자동으로 붙는다.

**머지 전 필수**:
- 불필요한 주석·`console.log`·디버깅 코드·미사용 코드 제거
- **`web/`**: `npx tsc --noEmit` + `npm run lint` + `npm run build` 성공 확인
- **민감 자료 누출 없음**: `cases/`·`eval/`·`input/`·`reports/`와 실명·사건번호가 diff에 섞이지 않았는지 확인(CI `sensitive` 검사가 강제)
- CI 실패(❌) 상태에서 머지 금지, 로컬에서 동일 명령으로 재현 후 수정

**UI 변경 PR은 스크린샷 증빙 권장**: 변경 화면을 실제 dev 서버에서 재현해 PR 본문/코멘트에 첨부(비공개 저장소라 GitHub 웹 UI 업로드=user-attachments로 붙여야 팀원에게 인라인으로 보인다). 백엔드·문서 전용 PR은 "해당 없음"이라고 적는다.

**충돌 해결**: 작업 브랜치에서 `git pull origin main` → 해결 → 커밋 → 푸시.

## 4. 언어

- **`web/`는 TypeScript로 작성한다.** 신규 `.js`/`.jsx` 파일 추가 금지(설정 파일 `*.config.mjs` 제외).
- `tsconfig`의 `strict`를 유지하고, 타입 검사(`npx tsc --noEmit`)를 통과시킨다 — CI `web` 게이트가 강제한다.
- `any`는 지양한다. 불가피하면 주석으로 이유를 남긴다. 외부 데이터 경계는 `unknown` + 좁히기를 우선.
- `tools/`는 Python으로 작성한다.

## 5. 코드 네이밍

| 대상 | 표기법 | 예시 |
| --- | --- | --- |
| 클래스/타입/컴포넌트 | PascalCase | `class UserAccount`, `type Extracted`, `InterviewStep` |
| 함수/변수/파라미터 | camelCase | `getUserData`, `userName` |
| 상수 (`const` 불변값) | SCREAMING_SNAKE_CASE | `MAX_RETRY_COUNT`, `API_BASE_URL` |
| 일반 변수의 `const` | camelCase 유지 | `const userId = 123` |

- **한글 발음 영어 표기 금지** — 의미에 맞는 정확한 영어 사용 (❌ `biSikByeol` → ✅ `deidentify`). 예외: 고유명사/브랜드명
- 함수는 `GetData`/`process_data` 금지 → `getData`, `processData`
- Python(`tools/`)은 PEP 8을 따른다 — 함수·변수 `snake_case`, 상수 `SCREAMING_SNAKE_CASE`, 클래스 `PascalCase`.

## 6. 파일·폴더 네이밍

- React 컴포넌트 파일: **PascalCase** (`InterviewStep.tsx`, `PersonaOrb.tsx`)
- Hook 파일: **camelCase** + `use` 접두사 (`useAuth.ts`)
- 유틸/헬퍼·라이브러리 파일: **camelCase** (`deid.ts`, `formatDate.ts`)
- 폴더명: 소문자 (`web/components/`, `web/lib/`, `tools/`)
- Python 파일: **snake_case** (`coi.py`, `retrieval_eval.py`)
- 기존 파일 옆에 새 파일을 만들 땐 주변 파일의 기존 스타일을 따른다
