# COI 소스와 접근 정책

출처: 어필 변호사 PRD v3.3 §6, §6.1.1, §6.2와 변호사 작성 「COI 리서치 핵심 사이트」(링크 기준일 2026-10-24). 약관 판정은 2026-09-06 조사 기준이며, 조사되지 않은 소스는 "미확인"이다.

## 사건 유형별 우선 소스

| 사건 유형 | 먼저 볼 곳 |
|---|---|
| 정치적 의견, 야당 활동 | 영국 CPIN(정치활동 주제), 미 국무부 인권보고서, HRW, Amnesty, Freedom House, 캐나다 IRB RIR |
| 개종, 종교 | 미 국무부 종교자유보고서, USCIRF, Open Doors, Forum 18, 영국 CPIN(개종 주제) |
| 성소수자 | ILGA World 데이터베이스, 영국 CPIN(성소수자 주제), 캐나다 IRB RIR |
| 젠더 기반 박해, 가정폭력 | 영국 CPIN, 캐나다 IRB RIR, UN Women, OHCHR 조약기구(CEDAW), 현지 언론 |
| 언론인 | CPJ, RSF |
| 소수민족, 소수종교 | Minority Rights Group, 미 국무부 종교자유보고서 |
| 분쟁, 무장세력, 치안 | 안보리 전문가 패널, ACLED, International Crisis Group, UCDP, ReliefWeb, EUAA 국가별 지침 |
| 세부 사실 질문 (제도, 절차, 특정 사건) | 캐나다 IRB RIR, Landinfo, 덴마크 이민청, Ireland RDC |

## 통합 검색 (발견 전용)

| 소스 | 도메인 | 비고 |
|---|---|---|
| ecoi.net | ecoi.net | 프로젝트에 허락된 비상업적 조사에서 공개 본문·PDF 수집. 원 발행처도 확인 |
| UNHCR Refworld | refworld.org | 프로젝트에 허락된 비상업적 조사에서 공개 본문·PDF 수집. 차단 시 UNHCR·유엔 디지털도서관의 공식 게재본 확인 |
| EUAA COI Portal | coi.euaa.europa.eu | 미확인 |
| 스웨덴 Lifos | lifos.migrationsverket.se | 미확인. 스웨덴어 문서 다수 |

## 정부·국제기구

| 소스 | 도메인 | 비고 |
|---|---|---|
| UK Home Office CPIN | gov.uk | OGL v3, 자동 수집 가능 |
| Canada IRB RIR / NDP | irb.gc.ca, irb-cisr.gc.ca | 자동 수집 가능, 출처 표기 |
| US DOS 인권·종교자유 보고서 | state.gov | 봇 탐지, robots 403. 자동 실패 시 수동 등록 |
| USCIRF | uscirf.gov | 미확인 |
| Australia DFAT | dfat.gov.au | 미확인 |
| Norway Landinfo | landinfo.no | 미확인. 영문판은 `/en/` |
| Denmark 이민청 | us.dk | 미확인. 'Landerapport'로 거름 |
| EUAA Country Guidance | euaa.europa.eu | 미확인 |
| UNHCR | unhcr.org | 미확인 |
| OHCHR UPR, 조약기구 | ohchr.org, uhri.ohchr.org | 미확인. UHRI는 권고 색인이므로 발견 용도 |
| ReliefWeb | reliefweb.int | 프로젝트에 허락된 비상업적 조사에서 공개 보고서 웹페이지·첨부 PDF 수집. API는 별도의 승인된 appname 필요 |
| 안보리 전문가 패널 | main.un.org/securitycouncil, undocs.org | 미확인 |
| Ireland RDC | rdc.ie | 미확인 |
| Netherlands BZ, Switzerland SEM | government.nl, sem.admin.ch | 미확인 |

## NGO·조사기구

| 소스 | 도메인 | 비고 |
|---|---|---|
| Human Rights Watch | hrw.org | PDF 경로 robots 차단, HTML 사용 |
| Amnesty International | www.amnesty.org | 웹 수집기는 허가 범위인 이 호스트의 공개 문서를 robots 확인 뒤 수집한다. 다른 호스트는 수동 등록 |
| Freedom House | freedomhouse.org | 미확인 |
| Open Doors | opendoors.org | 미확인. 기독교 단체의 입장이 있으므로 한계에 기재 |
| Forum 18 | forum18.org | 미확인 |
| ILGA World | database.ilga.org | 데이터베이스. 발견과 법제 확인 용도 |
| CPJ | cpj.org | 미확인 |
| RSF | rsf.org | 미확인 |
| Minority Rights Group | minorityrights.org | 미확인 |
| International Crisis Group | crisisgroup.org | 미확인 |
| ACLED | acleddata.com | 등록·라이선스 조건. 수집하지 않음 |
| UCDP | ucdp.uu.se | 데이터베이스. 발견 용도 |
| BTI | bti-project.org | 미확인 |

## 수집 규칙

- 약관 미확인 소스는 사건 단위로 문서 1건씩만 받는다. robots를 지키고 요청 간격을 도구 기본값보다 줄이지 않는다.
- 약관에서 자동 수집 금지를 발견하면 수집을 멈추고 `tools/source_policy.json`의 `discovery_only`에 추가할지 사용자에게 묻는다.
- 데이터베이스형 소스(ACLED, UCDP, ILGA, UHRI)는 문단 추출에 맞지 않으므로, 그 데이터가 인용된 보고서를 찾는 발견 용도로 쓴다.
- 현지어 문서(덴마크어, 노르웨이어, 스웨덴어)는 영어 요약이나 영문판이 있는지 먼저 확인하고, 없으면 발견 사실만 기록한다.
- 수집은 쿼리에 없는 사건 정보를 외부에 보내지 않는다.
- 신뢰등급은 신빙성 판단을 대신하지 않는다. 발행기관의 입장과 자료의 조사 방법은 `limits`에 적는다.

## 구판·게재본 찾는 경로 (v2)

판본 매트릭스의 과거 칸을 채울 때 쓴다. 모두 공개 경로이며 로그인·CAPTCHA 우회가 아니다.

| 시리즈 | 과거판 경로 |
|---|---|
| 미 국무부 인권·종교자유보고서 | 2009~2016년판: `2009-2017.state.gov/j/drl/rls/hrrpt/` (국무부 공식 아카이브). 2017년판 이후: `state.gov/reports/<연도>-country-reports-on-human-rights-practices/<국가>/`. 막히면 Refworld·ecoi.net 게재본 |
| Freedom House | `freedomhouse.org/country/<국가>/freedom-world/<연도>`. 2017년 이전 판은 Refworld 게재본이 많음 |
| HRW World Report | `hrw.org/world-report/<연도>/country-chapters/<국가>`. 주제 보고서는 HTML 판 |
| Amnesty | 연례보고서 국가 장, 긴급 성명. 웹 수집기의 허가 범위에서는 공식 주소를 사용한다. 그 밖의 자료는 수동 등록 |
| 영국 내무부 | 현행 CPIN은 gov.uk. 삭제된 구판(410)·2000년대 Country Assessment/COI Report는 영국 정부 웹 아카이브(`webarchive.nationalarchives.gov.uk`)와 Refworld |
| 캐나다 IRB RIR | `irb-cisr.gc.ca` 검색, 구판은 Refworld·ecoi.net 게재본(문서번호 `<국가코드><번호>.E`) |
| 아일랜드 RDC, 호주 RRT·DFAT, ACCORD | 대부분 ecoi.net·Refworld 게재본으로만 남아 있음 |
| 인도주의 뉴스 (구 IRIN) | 현 The New Humanitarian(`thenewhumanitarian.org`) 아카이브 |
| 언론 기사 | 원 매체 URL 우선. 사라졌으면 재게재(인권단체 포털, 뉴스 집적 사이트)나 공개 웹 아카이브 사본, `limits`에 게재 경로 명시 |
