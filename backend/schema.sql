-- K-TRADE INSIGHT SQLite 스키마
-- PostgreSQL 이전 시에도 그대로 쓸 수 있도록 표준 SQL 타입 위주로 작성.
-- 금액 단위: USD (원천 API 단위가 다르면 수집 모듈의 field_mapping.json 에서 환산 계수 지정)
-- 중량 단위: kg

-- ── 무역 통계 ──────────────────────────────────────────────
-- hs_code = '*' : 국가별 수출입실적 API의 '전 품목 합계' 행 (국가 총액)
-- hs_code = 실제 HS : 품목별 국가별 수출입실적 API 행
-- 국가 총액은 '*' 행에서만, 품목 분석은 HS 행에서만 집계하여 중복 집계를 방지한다.
CREATE TABLE IF NOT EXISTS trade_stats (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    year_month      TEXT    NOT NULL,              -- YYYYMM
    country_code    TEXT    NOT NULL,              -- ISO 3166-1 alpha-2
    country_name    TEXT,
    hs_code         TEXT    NOT NULL,
    hs_level        INTEGER NOT NULL DEFAULT 0,    -- HS 자릿수 (0 = 전 품목 합계)
    product_name    TEXT,
    import_value    REAL,                          -- NULL = 데이터 없음 (0과 구분)
    export_value    REAL,
    import_weight   REAL,
    export_weight   REAL,
    trade_balance   REAL,                          -- export_value - import_value (둘 다 있을 때만)
    source_api      TEXT    NOT NULL,
    is_demo         INTEGER NOT NULL DEFAULT 0,
    collected_at    TEXT    NOT NULL,
    UNIQUE (year_month, country_code, hs_code, source_api)
);
CREATE INDEX IF NOT EXISTS ix_trade_ym ON trade_stats (year_month);
CREATE INDEX IF NOT EXISTS ix_trade_country ON trade_stats (country_code);
CREATE INDEX IF NOT EXISTS ix_trade_hs ON trade_stats (hs_code);

-- ── 한국 수입 관세 (해외 → 한국) ───────────────────────────
CREATE TABLE IF NOT EXISTS korea_import_tariff (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    hs_code             TEXT NOT NULL,
    product_name        TEXT,
    origin_country      TEXT NOT NULL,             -- 원산국 코드
    origin_country_name TEXT,
    base_tariff_rate    REAL,                      -- 기본세율 (%)
    fta_tariff_rate     REAL,                      -- 협정세율 (%), NULL = 협정세율 없음/미확인
    applied_tariff_rate REAL,                      -- 실제 적용세율 (%)
    tariff_type         TEXT,                      -- 기본 / FTA / WTO양허 등
    agreement_name      TEXT,
    effective_date      TEXT NOT NULL,             -- 적용 시작일 YYYY-MM-DD
    end_date            TEXT,                      -- 적용 종료일 (NULL = 현행)
    source              TEXT NOT NULL,
    is_demo             INTEGER NOT NULL DEFAULT 0,
    collected_at        TEXT NOT NULL,
    UNIQUE (hs_code, origin_country, effective_date, source)
);

-- ── 해외 수입 관세 (한국 → 해외, 수입국이 적용) ────────────
CREATE TABLE IF NOT EXISTS foreign_import_tariff (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    importing_country       TEXT NOT NULL,
    importing_country_name  TEXT,
    origin_country          TEXT NOT NULL DEFAULT 'KR',
    hs_code                 TEXT NOT NULL,         -- 수입국 HS 체계 기준 (국가별 세분류 상이)
    product_name            TEXT,
    base_tariff_rate        REAL,                  -- MFN 기본세율 (%)
    fta_tariff_rate         REAL,                  -- 한국산 협정세율 (%)
    applied_tariff_rate     REAL,
    agreement_name          TEXT,
    effective_date          TEXT NOT NULL,
    end_date                TEXT,
    source                  TEXT NOT NULL,
    is_demo                 INTEGER NOT NULL DEFAULT 0,
    collected_at            TEXT NOT NULL,
    UNIQUE (importing_country, origin_country, hs_code, effective_date, source)
);

-- ── 해외 시장 전체 수입액 (시장점유율 산출용, 확보 시에만 사용) ──
CREATE TABLE IF NOT EXISTS market_imports (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    importing_country  TEXT NOT NULL,
    hs_code            TEXT NOT NULL,
    year               INTEGER NOT NULL,
    total_import_value REAL NOT NULL,              -- USD
    source             TEXT NOT NULL,
    collected_at       TEXT NOT NULL,
    UNIQUE (importing_country, hs_code, year, source)
);

-- ── 수집 이력 ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS collection_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    source_api  TEXT NOT NULL,
    started_at  TEXT NOT NULL,
    finished_at TEXT,
    status      TEXT NOT NULL,                     -- running / success / failed
    row_count   INTEGER,
    message     TEXT
);
