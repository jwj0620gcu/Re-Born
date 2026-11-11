# 어필 디자인 가이드 (개발 세션용)

공익법센터 어필(apil.or.kr)과 비슷하게 보이도록 페이지를 만들기 위한 기준. 어필 허가를 받았다. 값은 어필 프로덕션 CSS에서 역추출했다.

## 파일

| 파일 | 역할 |
|---|---|
| `design/apil-theme.css` | Tailwind v4 토큰(`@theme`), 폰트 선언, 공통 컴포넌트 클래스. **값은 여기서만 고친다.** |
| `design/fonts/*.woff2` | Spoqa Han Sans Neo 5종(100·300·400·500·700) |

로고와 이미지는 포함하지 않았다.

## 설치 (Tailwind v4 전제)

1. `design/fonts/*.woff2`를 앱의 `public/fonts/`로 복사한다.
2. 전역 CSS 상단에 넣는다. 경로는 앱 위치에 맞춘다.

```css
@import "tailwindcss";
@import "../design/apil-theme.css";
```

v3에서는 `@theme`와 CSS 중첩 구조가 그대로 동작하지 않으니 v4를 쓴다.

## 지켜야 할 규칙

- HEX를 화면 코드에 직접 쓰지 않고 토큰 클래스를 쓴다.
- `gray`는 어필 값(slate 계열)으로 덮어썼다. `slate-*` 대신 `gray-*`를 쓴다.
- **파랑이 주 강조색이고 노랑은 포인트다.** 이름과 달리 `secondary`가 메인이다. `primary`(노랑)는 화면당 한두 곳만 쓴다.
- **파랑 글자:** 링크와 작은 글자는 `text-secondary-600`. `text-secondary-500`(`main`)은 큰 제목과 큰 숫자에만 쓴다. 흰 배경 대비가 3.68:1이다.
- **회색 글자:** 흰 배경의 보조 글자는 `text-gray-500` 이상. `text-gray-400`은 어두운 배경에서만 쓴다.
- 모든 제목과 한글 본문에 `word-break: keep-all`을 적용한다(`break-keep`).
- 어필 `text-15xl`은 옮기지 않았다. 같은 크기인 `text-1.5xl`을 쓴다.
- Tailwind v4의 `rounded-sm`은 `.25rem`으로, 어필(v3)의 `.125rem`과 다르다. `rounded`, `rounded-md`, `rounded-full`, `shadow-lg`, `shadow-xl`은 어필과 같다.

## 공통 클래스

| 용도 | 클래스 |
|---|---|
| 버튼 | `btn` + `btn-contained`·`btn-outlined`·`btn-text`·`btn-link` + `btn-primary`·`btn-secondary`·`btn-success`·`btn-danger`·`btn-white` |
| 버튼 크기 | `btn-sm`, `btn-lg` |
| 버튼 내부 | `btn-label`, `btn-icon`, `btn-icon-start`, `btn-icon-end` |
| 배지 | `badge` + `badge-red`·`green`·`teal`·`yellow`·`sky`·`fuchsia`·`pink`, 크기 `badge-sm`·`badge-lg`. 클릭 불가면 `non-clickable-badge` 추가 |
| 입력창 | `input-field-label`, `input-field`, 오류 시 부모에 `input-has-error` |
| 제목 | `hero-header-title`, `hero-header-description`, `section-title`, `section-long-title`, `standard-page-section-title`, `article-title` |
| 긴 본문 | `rich-text` (어필 `tiptap-body-block`을 옮기며 이름만 바꿈) |
| 접근성 | `skip-content-link` |

기본 버튼은 `btn btn-contained`(진한 남색 배경)다.

## 화면 패턴

어필 홈페이지 마크업에서 가져왔다. 어필다운 인상은 색보다 아래 패턴에서 나온다.

**얇은 제목 + 굵은 핵심어**

```html
<h2 class="text-4xl tracking-tighter text-gray-800 font-thin !leading-snug break-keep">
  어필의 활동에 <strong class="font-bold">함께해주세요</strong>
</h2>
```

**상단 내비**

```html
<div class="relative bg-white border-b border-gray-100 px-4 sm:px-6">
  <div class="max-w-site-layout mx-auto h-mobile-nav sm:h-nav flex items-center">
    <!-- 메뉴 항목 -->
    <button class="h-full px-3 text-base font-bold text-gray-600 hover:text-gray-900">소개</button>
    <!-- 오른쪽 CTA -->
    <a class="bg-gray-800 px-5 py-2 rounded-full hover:bg-gray-700 text-white font-bold text-sm">후원하기</a>
  </div>
</div>
```

**섹션**: 배경을 번갈아 쓴다. `bg-gray-100/80` → 흰색 → `bg-gray-50/60` → `bg-secondary-50/85`.

```html
<section class="relative bg-gray-100/80">
  <div class="py-18 sm:py-20 lg:py-24 xl:py-36 2xl:py-40 px-6 sm:px-10">
    <div class="w-full max-w-full lg:max-w-site-layout mx-auto">...</div>
  </div>
</section>
```

**번호 목록**

```html
<div class="border-t border-b border-gray-200 divide-y divide-gray-200">
  <a class="block group">
    <div class="py-7 lg:pl-3 lg:pr-4.5 lg:flex transition duration-200 group-hover:bg-secondary-50/50">
      <span class="font-bold text-2xl text-secondary-main tracking-tighter mr-6">01</span>
      <div class="flex-1">
        <h3 class="font-bold text-gray-700 group-hover:text-secondary-main transition duration-150 text-1.5xl tracking-tighter mb-1">제목</h3>
        <p class="text-gray-700 text-base tracking-tight">설명</p>
      </div>
    </div>
  </a>
</div>
```

**카드**

```html
<article class="flex flex-col justify-between p-8 md:px-10 rounded-md h-full bg-white transition-shadow duration-500 ease-in-out shadow-lg hover:shadow-xl">
  <div class="bg-gray-700 rounded text-white inline-block px-2 py-0.5 mb-4">
    <span class="font-bold text-sm">분류</span>
  </div>
  <a class="text-1.5xl leading-more-snug font-medium tracking-tight hover:text-secondary-600 line-clamp-3">제목</a>
</article>
```

**강조 패널**

```html
<div class="bg-gradient-to-br from-secondary-600/75 via-secondary-500/90 to-secondary-500 rounded py-8 px-6 lg:py-12 lg:px-12 shadow-secondary-300 shadow-xl">
  <h2 class="text-white text-2xl tracking-tight font-bold">제목</h2>
</div>
```

흰 글자는 이 패널에서 제목처럼 큰 글자에만 쓴다.

**2단 레이아웃**: `grid grid-cols-1 lg:grid-cols-12`, 본문 `lg:col-span-8`, 사이드 `lg:col-span-4`.

**푸터**: `bg-gray-800 py-8 sm:py-10 px-6 sm:px-7 lg:py-16 lg:px-8`, 글자는 `text-gray-300` 또는 `text-gray-400`.

## 검토 도구 화면에서 다르게 할 것

어필 사이트는 소개·후원 중심이고, 이 서비스는 변호사가 긴 인용문을 읽고 판단하는 도구다.

- 큰 얇은 제목(`font-thin`)은 랜딩과 페이지 맨 위 제목에만 쓴다. 카드와 표의 제목은 `font-medium` 또는 `font-bold`로 쓴다.
- 세로 여백 `xl:py-36` 같은 큰 값은 랜딩에만 쓴다. 작업 화면은 `py-6`~`py-8`.
- 원문 발췌는 `rich-text`로 표시한다.
- 변호사 판정 상태는 동등 `badge-green`, 부분 `badge-yellow`, 무관 `badge-red`로 표시한다. 색은 표시용이고, 판정은 변호사만 한다.

## 데이터 주의

`cases/`와 `eval/`의 자료를 샘플 데이터, 스크린샷, 배포물에 넣지 않는다. 화면 예시에는 가상의 비식별 데이터만 쓴다.
