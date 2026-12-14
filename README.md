# K-TRADE INSIGHT

한국의 국가별·품목별 수출입 현황과 관세 정보를 분석하는 웹 대시보드입니다.

> ⚠ **현재 화면의 모든 수치는 데모 데이터입니다.** 화면 확인용으로 난수 생성한 값이며 실제 통계가 아닙니다.
> 데모 데이터는 화면 상단 배너, KPI·차트·표의 `데모` 배지, 차트 워터마크, CSV 파일명(`_DEMO`), 하단 '데이터 정보'에 모두 표시됩니다.
> 관세청 OpenAPI 수집(또는 관세율 CSV 적재) 후에는 실제 데이터로 자동 전환됩니다(`DATA_MODE=auto`).

## 화면 구성

| 메뉴 | 파일 | 주요 내용 |
|---|---|---|
| ① 종합 현황 | `frontend/index.html` | 총 수출·수입액, 무역수지, 전년 동월 대비 증감률, 월별 추이, 수출·수입 상위 10개국, 국가별 비중, 품목별 수출입 |
| ② 수입 분석 | `frontend/import.html` | 총 수입액·증가율·최대 수입국·최대 품목·수입국 HHI, 국가/품목 순위, 히트맵, 단가, 품목별 공급국 집중도(공급망 리스크) |
| ③ 수출 분석 | `frontend/export.html` | 총 수출액·증가율·최대 수출국·최대 품목·시장 HHI, 성장 기회 2×2 매트릭스(국가/품목), 시장점유율(해외 수입액 확보 시에만) |
| ④ 한국 수입 관세 | `frontend/tariff-korea.html` | HS별 기본·협정·적용세율, 원산국·협정별 비교, 주요 수입 품목 기본세율, **관세율 변경 시뮬레이션**(+1/+3/+5%p, 수입량 변화 민감도) |
| ⑤ 해외 수입 관세 | `frontend/tariff-export.html` | 수입국별 한국산 기본·협정세율, 관세 장벽 비교, 수입국×HS 히트맵, FTA 관세 절감 추정·계산기 |

공통: 기간·국가·HS Code·품목명 필터, 정렬, 조건 초기화(필터는 URL에 저장되어 메뉴 이동 시 유지), 표 페이지네이션·컬럼 정렬·키워드 검색·CSV 다운로드, 페이지 하단 데이터 정보(출처·기준 기간·수집일·단위·데모 여부), 반응형(1024px 이하 사이드바 접힘).

## 기술 스택

- 프론트엔드: HTML / CSS / JavaScript (프레임워크 없음), 차트 [Apache ECharts 5.6.0](https://echarts.apache.org/) (`frontend/vendor/`에 포함, Apache-2.0)
- 백엔드: Python [FastAPI](https://fastapi.tiangolo.com/) + Uvicorn
- DB: SQLite (`backend/schema.sql`, PostgreSQL 이전을 고려한 표준 SQL)
- 계산 로직: `backend/calculations.py` 한 곳에서만 관리 (프론트는 표시만)

```
backend/
  main.py              FastAPI 앱 (API + 정적 파일 제공)
  config.py            환경변수·출처·HHI 기준
  schema.sql, db.py    DB 스키마·연결
  calculations.py      KPI 계산식 (무역수지, 증가율, 비중, 단가, HHI, 시장점유율, 관세 시뮬레이션, FTA 절감)
  services.py          조회·집계 (SQL) + KPI 조립
  demo_data.py         데모 데이터 생성기 (고정 시드)
  collectors/          관세청 API 수집 모듈 (field_mapping.json 기반)
  scripts/             seed_demo / probe_api / collect / import_csv / build_static(Pages 빌드)
frontend/              5개 페이지 + css/js (js/engine.js = Pages용 브라우저 계산 엔진)
.github/workflows/     deploy-pages.yml (테스트 → 정적 빌드 → Pages 배포)
data/templates/        관세율·해외 시장 수입액 CSV 템플릿
tests/                 계산·API 테스트 (pytest)
```

## 실행

```bash
pip install -r requirements.txt
```

```bash
cp .env.example .env
```

```bash
uvicorn backend.main:app --port 8000
```

브라우저에서 http://localhost:8000 접속. DB가 비어 있으면 첫 실행 시 데모 데이터가 생성됩니다(`DATA_MODE=real`이면 생성하지 않음).

테스트:

```bash
python -m pytest -q
```

## GitHub Pages 배포 (GitHub Actions)

GitHub Pages는 정적 파일만 제공하므로 Python 서버를 실행할 수 없습니다. 그래서 다음 구조로 배포합니다.

```
GitHub Actions (매일 + main 푸시 시)
  ├─ 테스트: 계산식 · API · Python↔브라우저 엔진 결과 일치(tests/test_parity.py)
  ├─ 정적 빌드: backend/scripts/build_static.py
  │    ├─ 서비스키(Secret)로 관세청 API 수집 — 준비 전이면 건너뛰고 데모 데이터로 빌드
  │    ├─ data/tariffs/*.csv 관세율 적재 (있을 때만)
  │    └─ _site/ = frontend + data/*.json  (서비스키는 포함되지 않음, 포함 시 빌드 실패)
  └─ GitHub Pages 배포
브라우저: frontend/js/engine.js 가 data/*.json 으로 KPI·필터·시뮬레이션을 계산
```

- 계산 기준은 Python(`backend/calculations.py`, `services.py`)이며, `frontend/js/engine.js`는 이를 옮긴 것입니다. 계산식을 바꾸면 두 파일을 함께 고치고 `tests/test_parity.py`를 통과시켜야 배포됩니다.
- 로컬 서버(uvicorn) 실행 시에는 `frontend/js/runtime-config.js`가 `null`이라 기존처럼 `/api/*` 서버를 사용합니다.

### 최초 설정 (저장소 Settings)

1. **Settings → Pages → Build and deployment → Source: `GitHub Actions`**
2. **Settings → Secrets and variables → Actions → Secrets → New repository secret**
   - `DATA_GO_KR_SERVICE_KEY`: 공공데이터포털 서비스키
3. **Settings → Secrets and variables → Actions → Variables → New repository variable**
   - `CUSTOMS_COUNTRY_API_URL`, `CUSTOMS_ITEM_COUNTRY_API_URL`: data.go.kr 승인 화면의 요청 주소
4. `backend/collectors/field_mapping.json`을 API 명세대로 채워 커밋 (아래 'API 연동 절차')
5. **Actions → Deploy to GitHub Pages → Run workflow** 로 수동 실행하거나 main에 푸시

배포 주소: `https://<사용자명>.github.io/<저장소명>/` (Actions 실행 결과의 deploy 단계에 표시)

수집 결과(성공·건너뜀·실패)는 사이트 하단 '데이터 정보'와 Actions 로그에서 확인할 수 있습니다.

> 확인 필요: GitHub Actions 실행 서버는 해외에 있습니다. data.go.kr API가 해외 IP 요청을 허용하는지는 확인하지 못했으므로, 첫 실행 후 Actions 로그에서 수집 성공 여부를 확인하세요. 차단된다면 국내 서버에서 수집해 JSON/CSV를 커밋하는 방식으로 바꿔야 합니다.

로컬에서 정적 빌드 확인:

```bash
python -m backend.scripts.build_static --out _site
```

```bash
python -m http.server 8100 --directory _site
```

## 관세청 OpenAPI 연동 절차

공식 명세(요청 파라미터·응답 필드)를 확인하기 전에는 필드명을 코드에 확정하지 않았습니다. `backend/collectors/field_mapping.json`의 값이 `null`이면 수집 스크립트가 실행을 거부합니다.

(GitHub Pages 배포에서는 2번의 `.env` 대신 위 'Secrets/Variables'를 사용합니다. 3번 원본 응답 확인은 로컬 PC에서 실행하세요.)

1. data.go.kr에서 두 API 활용신청 승인 → 서비스키와 '상세기능'의 요청 주소 확인
   - 관세청 국가별 수출입실적: https://www.data.go.kr/data/15101612/openapi.do
   - 관세청 품목별 국가별 수출입실적: https://www.data.go.kr/data/15100475/openapi.do
2. `.env`에 `DATA_GO_KR_SERVICE_KEY`, `CUSTOMS_COUNTRY_API_URL`, `CUSTOMS_ITEM_COUNTRY_API_URL` 입력 (키는 서버에서만 사용, 브라우저·로그에 노출되지 않음)
3. 원본 응답 확인 — 명세의 요청변수명을 그대로 넣어 1회 호출, `data/raw/`에 저장됨:
   ```bash
   python -m backend.scripts.probe_api --api country --key-param <명세상 서비스키 변수명> --params "<요청변수>=<값>"
   ```
4. 확인한 요청변수명·응답 경로·필드명·금액 단위(USD 환산 계수)·중량 단위를 `field_mapping.json`에 입력
5. 수집 (UPSERT로 중복 저장 방지, 수집 이력은 `collection_log`에 기록):
   ```bash
   python -m backend.scripts.collect --api country --start 202401 --end 202412
   ```
   ```bash
   python -m backend.scripts.collect --api item_country --start 202401 --end 202412
   ```
6. 실제 데이터가 들어오면 `DATA_MODE=auto`에서 자동으로 실제 데이터를 표시합니다.

집계 규칙: 국가 총액은 국가별 API 행(`hs_code='*'`)에서만, 품목 분석은 품목별 국가별 API 행(HS 코드)에서만 집계해 중복 집계를 막습니다.

## 관세율 데이터

관세청 무역통계 API는 관세율·실제 징수액을 제공하지 않으므로, 공식 출처에서 확인한 세율을 CSV로 적재합니다(템플릿: `data/templates/`, `source` 열 필수).
GitHub Pages 배포에서는 `data/tariffs/`에 같은 이름의 CSV를 커밋하면 빌드 때 자동 적재됩니다(`data/tariffs/README.md`).

```bash
python -m backend.scripts.import_csv --table korea_import_tariff --file 경로.csv
```

`--table`은 `korea_import_tariff`, `foreign_import_tariff`, `market_imports`(시장점유율용 해외 시장 전체 수입액) 중 하나입니다. 빈 값은 0이 아닌 '데이터 없음'(NULL)으로 저장되며, 적용 시작일·종료일 기준으로 조회일에 유효한 세율만 표시합니다.

## KPI 계산식 (`backend/calculations.py`)

| 지표 | 계산식 |
|---|---|
| 무역수지 | 수출액 − 수입액 |
| 증가율(%) | (당기 − 비교 기간) ÷ 비교 기간 × 100 — 비교 기간 데이터가 당기와 같은 개월 수만큼 없으면 산출하지 않음 |
| 국가별 의존도·품목 비중(%) | 해당 금액 ÷ 전체 금액 × 100 |
| 단가(USD/kg) | 금액 ÷ 중량 (중량 없거나 0이면 미산출) |
| HHI | Σ(비중[%]²), 0~10,000. 1,800 이상 고집중(미국 DOJ·FTC 2023 Merger Guidelines), 1,000~1,800 중간은 본 대시보드 내부 기준 |
| 시장점유율(%) | 한국의 해당국 수출액 ÷ 해당국 해당 품목 전체 수입액 × 100 — `market_imports` 데이터가 있을 때만 |
| 예상 관세액 | 과세가격 × 적용 관세율 |
| 관세율 변경 증감액 | 과세가격 × (변경 관세율 − 기존 관세율) |
| 수입량 변화 가정 | 변경 후 과세가격 = 과세가격 × (1 + 1%p당 변화율 × Δ%p ÷ 100) |
| FTA 관세 절감 추정액 | 과세가격 × (기본 관세율 − FTA 협정세율) |

## 확인되지 않은 사항 (임의로 확정하지 않음)

- 관세청 두 API의 요청 파라미터명, 응답 필드명·구조, 호출 제한, 금액·중량 단위 → 명세 확인 후 `field_mapping.json`에 입력
- 수출액·수입액의 가격 평가 기준(CIF/FOB) → 명세 확인 후 화면 유의사항 문구 보완 필요
- 데모 관세 데이터의 협정명은 화면 구조 확인용이며, 실제 협정 적용 여부·세율은 관세청 FTA 포털에서 확인해야 함

## 데이터 출처

- 관세청 국가별 수출입실적 OpenAPI — https://www.data.go.kr/data/15101612/openapi.do
- 관세청 품목별 국가별 수출입실적 OpenAPI — https://www.data.go.kr/data/15100475/openapi.do
- 관세청 FTA 포털 관세율 조회 — https://www.customs.go.kr/ftaportalkor/ad/ftaCnvn/AllTariffRate.do
- 관세법령정보포털 CLIP — https://unipass.customs.go.kr/clip/index.do
- WTO Tariff & Trade Data — https://ttd.wto.org/
- World Bank WITS — https://wits.worldbank.org/
- UN Comtrade — https://comtrade.un.org/ (API 문서: https://comtrade.un.org/en/api-docs)
- HHI 고집중 기준: U.S. DOJ & FTC, 2023 Merger Guidelines — https://www.justice.gov/atr/2023-merger-guidelines
- GitHub Pages(정적 사이트 호스팅, 서버 측 코드 미지원) — https://docs.github.com/en/enterprise-server@3.9/pages/getting-started-with-github-pages/about-github-pages
- GitHub Actions Secrets — https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets
