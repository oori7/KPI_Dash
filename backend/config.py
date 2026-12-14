"""서버 설정. 모든 비밀값은 환경변수(.env)에서만 읽는다."""
from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

FRONTEND_DIR = ROOT_DIR / "frontend"
DATA_DIR = ROOT_DIR / "data"
RAW_DIR = DATA_DIR / "raw"


def _db_path() -> Path:
    p = Path(os.getenv("DB_PATH", "data/ktrade.db"))
    return p if p.is_absolute() else ROOT_DIR / p


DB_PATH = _db_path()
DATA_MODE = os.getenv("DATA_MODE", "auto").strip().lower()  # auto | real | demo

SERVICE_KEY = os.getenv("DATA_GO_KR_SERVICE_KEY", "").strip()
CUSTOMS_COUNTRY_API_URL = os.getenv("CUSTOMS_COUNTRY_API_URL", "").strip()
CUSTOMS_ITEM_COUNTRY_API_URL = os.getenv("CUSTOMS_ITEM_COUNTRY_API_URL", "").strip()
API_TIMEOUT_SECONDS = float(os.getenv("API_TIMEOUT_SECONDS", "20"))
API_MAX_RETRIES = int(os.getenv("API_MAX_RETRIES", "3"))

# 데이터 출처 (화면 하단 '데이터 정보'에 표시)
SOURCES = {
    "customs_country": {
        "name": "관세청 국가별 수출입실적 OpenAPI",
        "url": "https://www.data.go.kr/data/15101612/openapi.do",
    },
    "customs_item_country": {
        "name": "관세청 품목별 국가별 수출입실적 OpenAPI",
        "url": "https://www.data.go.kr/data/15100475/openapi.do",
    },
    "fta_portal": {
        "name": "관세청 FTA 포털 — 관세율 조회",
        "url": "https://www.customs.go.kr/ftaportalkor/ad/ftaCnvn/AllTariffRate.do",
    },
    "clip": {"name": "관세법령정보포털 CLIP", "url": "https://unipass.customs.go.kr/clip/index.do"},
    "wto_ttd": {"name": "WTO Tariff & Trade Data", "url": "https://ttd.wto.org/"},
    "wits": {"name": "World Bank WITS", "url": "https://wits.worldbank.org/"},
    "comtrade": {"name": "UN Comtrade", "url": "https://comtrade.un.org/"},
}

# HHI 표시 기준: 비중을 0~100(%)으로 두고 제곱합 → 0~10,000
HHI_SCALE_NOTE = "HHI = Σ(국가별 비중[%]²), 범위 0~10,000"
# 고집중 기준 1,800: 미국 DOJ·FTC 2023 Merger Guidelines
#   https://www.justice.gov/atr/2023-merger-guidelines
# 중간 기준 1,000: 본 대시보드 내부 구분값(조정 가능)
HHI_HIGH = 1800
HHI_MODERATE = 1000
