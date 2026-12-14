"""데모 데이터 생성기.

⚠ 여기서 만드는 모든 수치는 화면 개발·테스트용으로 난수로 생성한 '데모 데이터'이며 실제 통계가 아니다.
  - 모든 행은 is_demo = 1, source = 'DEMO' 로 저장되고 화면에 '데모 데이터'로 표시된다.
  - 국가명·HS 품목명은 필터 테스트를 위해 실제 분류명을 사용하지만, 금액·중량·관세율은 실제와 무관하다.
  - 고정 시드(20260101)를 사용해 매번 같은 값이 생성된다.
"""
from __future__ import annotations

import math
import random
import sqlite3
from datetime import datetime, timezone

from .calculations import month_range, trade_balance

SEED = 20260101
DEMO_SOURCE = "DEMO"
DEMO_START, DEMO_END = "202301", "202512"

COUNTRIES = [
    ("CN", "중국"), ("US", "미국"), ("VN", "베트남"), ("JP", "일본"), ("HK", "홍콩"),
    ("TW", "대만"), ("SG", "싱가포르"), ("IN", "인도"), ("AU", "호주"), ("DE", "독일"),
    ("MX", "멕시코"), ("ID", "인도네시아"), ("MY", "말레이시아"), ("PH", "필리핀"),
    ("SA", "사우디아라비아"), ("AE", "아랍에미리트"), ("QA", "카타르"), ("RU", "러시아"),
    ("GB", "영국"), ("CA", "캐나다"), ("BR", "브라질"), ("TH", "태국"), ("PL", "폴란드"),
    ("NL", "네덜란드"), ("FR", "프랑스"), ("IT", "이탈리아"), ("CL", "칠레"),
]

# (HS4, 품목명, 데모 단가 USD/kg)
PRODUCTS = [
    ("8542", "전자집적회로", 900.0), ("8541", "반도체 디바이스", 300.0),
    ("8486", "반도체 제조장비", 250.0), ("8471", "자동자료처리기계", 80.0),
    ("8517", "전화기·통신기기", 120.0), ("8703", "승용자동차", 18.0),
    ("8708", "자동차 부분품", 9.0), ("8901", "선박", 6.0),
    ("8507", "축전지", 25.0), ("2710", "석유제품", 0.8),
    ("2709", "원유", 0.6), ("2711", "석유가스", 0.7),
    ("2701", "석탄", 0.15), ("2601", "철광석", 0.12),
    ("7208", "열간압연 평판압연제품", 0.8), ("3901", "에틸렌 중합체", 1.3),
    ("2902", "환식탄화수소", 1.1), ("3004", "의약품", 150.0),
    ("3002", "혈액·백신 등", 900.0), ("3304", "화장품류", 40.0),
    ("9013", "액정디바이스·광학기기", 70.0), ("7403", "정제구리", 9.0),
    ("7108", "금", 60000.0), ("8429", "불도저·굴착기 등", 12.0),
    ("8481", "탭·밸브류", 30.0), ("4011", "고무 타이어", 4.0),
    ("0202", "냉동 쇠고기", 7.0), ("1005", "옥수수", 0.3),
]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def generate_trade_rows(rng: random.Random) -> list[dict]:
    months = month_range(DEMO_START, DEMO_END)
    collected = _now()
    rows: list[dict] = []
    c_w = {c: rng.uniform(0.3, 3.0) * (3.5 if i < 4 else 1.0) for i, (c, _) in enumerate(COUNTRIES)}
    p_exp = {p[0]: rng.uniform(0.1, 3.0) for p in PRODUCTS}
    p_imp = {p[0]: rng.uniform(0.1, 3.0) for p in PRODUCTS}
    c_trend = {c: rng.uniform(-0.15, 0.30) for c, _ in COUNTRIES}
    p_trend = {p[0]: rng.uniform(-0.20, 0.40) for p in PRODUCTS}

    # 국가×품목 조합 존재 여부 (희소 행렬)
    combos_exp = {(c, p[0]) for c, _ in COUNTRIES for p in PRODUCTS if rng.random() < 0.55}
    combos_imp = {(c, p[0]) for c, _ in COUNTRIES for p in PRODUCTS if rng.random() < 0.45}

    # 데이터 누락 시연: 일부 국가는 2024-01부터 데이터가 존재 → 2023년 비교 불가
    late_start = {"PL": "202401", "QA": "202401"}

    for idx, ym in enumerate(months):
        season = 1 + 0.08 * math.sin(2 * math.pi * (int(ym[4:]) - 3) / 12)
        for code, name in COUNTRIES:
            if code in late_start and ym < late_start[code]:
                continue
            tot_exp = tot_imp = tot_ew = tot_iw = 0.0
            for hs, pname, price in PRODUCTS:
                growth = (1 + c_trend[code] + p_trend[hs]) ** (idx / 12)
                ev = iv = ew = iw = None
                if (code, hs) in combos_exp:
                    ev = 1.6e7 * c_w[code] * p_exp[hs] * growth * season * rng.uniform(0.85, 1.15)
                    ew = ev / (price * rng.uniform(0.9, 1.1))
                if (code, hs) in combos_imp:
                    iv = 1.4e7 * c_w[code] * p_imp[hs] * growth * season * rng.uniform(0.85, 1.15)
                    iw = iv / (price * rng.uniform(0.9, 1.1))
                if ev is None and iv is None:
                    continue
                rows.append({
                    "year_month": ym, "country_code": code, "country_name": name,
                    "hs_code": hs, "hs_level": 4, "product_name": pname,
                    "import_value": iv, "export_value": ev, "import_weight": iw, "export_weight": ew,
                    # 품목 단위에서는 한쪽 흐름만 있는 경우가 있어 둘 다 있을 때만 무역수지 산출
                    "trade_balance": trade_balance(ev, iv),
                })
                tot_exp += ev or 0
                tot_imp += iv or 0
                tot_ew += ew or 0
                tot_iw += iw or 0
            # 국가 총액('*') = 표시 품목 합계 + 목록 외 품목(기타)
            other = rng.uniform(0.25, 0.45)
            te, ti = tot_exp * (1 + other), tot_imp * (1 + other)
            rows.append({
                "year_month": ym, "country_code": code, "country_name": name,
                "hs_code": "*", "hs_level": 0, "product_name": "전 품목",
                "import_value": ti, "export_value": te,
                "import_weight": tot_iw * (1 + other), "export_weight": tot_ew * (1 + other),
                "trade_balance": te - ti,
            })
    for r in rows:
        r.update({"source_api": DEMO_SOURCE, "is_demo": 1, "collected_at": collected})
    return rows


# 데모 관세 데이터용 협정명. 데모 표시 목적이며 실제 협정 적용 여부·세율은 관세청 FTA 포털에서 확인해야 한다.
KR_ORIGINS = [
    ("CN", "중국", "한-중 FTA"), ("US", "미국", "한-미 FTA"), ("VN", "베트남", "한-베트남 FTA"),
    ("JP", "일본", "RCEP"), ("DE", "독일", "한-EU FTA"), ("AU", "호주", "한-호주 FTA"),
    ("IN", "인도", "한-인도 CEPA"), ("CL", "칠레", "한-칠레 FTA"), ("GB", "영국", "한-영 FTA"),
    ("CA", "캐나다", "한-캐나다 FTA"), ("RU", "러시아", None), ("BR", "브라질", None),
]
FOREIGN_IMPORTERS = [
    ("US", "미국", "한-미 FTA"), ("CN", "중국", "한-중 FTA"), ("VN", "베트남", "한-베트남 FTA"),
    ("JP", "일본", "RCEP"), ("IN", "인도", "한-인도 CEPA"), ("DE", "독일(EU)", "한-EU FTA"),
    ("AU", "호주", "한-호주 FTA"), ("GB", "영국", "한-영 FTA"), ("CA", "캐나다", "한-캐나다 FTA"),
    ("MX", "멕시코", None), ("BR", "브라질", None), ("RU", "러시아", None),
]
RATE_CHOICES = [0.0, 3.0, 5.0, 6.5, 8.0, 10.0, 13.0, 20.0, 27.0, 40.0]


def generate_tariff_rows(rng: random.Random) -> tuple[list[dict], list[dict]]:
    collected = _now()
    kr, fx = [], []
    for hs, pname, _ in PRODUCTS:
        base = rng.choice(RATE_CHOICES)
        for code, name, agr in KR_ORIGINS:
            fta = None
            if agr is not None and rng.random() < 0.85:
                fta = round(base * rng.choice([0, 0, 0.0, 0.3, 0.5, 0.7]), 1)
            applied = fta if fta is not None and fta < base else base
            kr.append({
                "hs_code": hs, "product_name": pname, "origin_country": code, "origin_country_name": name,
                "base_tariff_rate": base, "fta_tariff_rate": fta, "applied_tariff_rate": applied,
                "tariff_type": "FTA 협정세율" if applied != base else "기본세율",
                "agreement_name": agr if fta is not None else None,
                "effective_date": "2025-01-01", "end_date": None,
                "source": DEMO_SOURCE, "is_demo": 1, "collected_at": collected,
            })
    export_items = [p for p in PRODUCTS if p[0] in {
        "8542", "8541", "8471", "8517", "8703", "8708", "8507", "2710", "7208", "3901",
        "2902", "3004", "3304", "8429", "4011", "8481", "9013", "8486"}]
    for imp, iname, agr in FOREIGN_IMPORTERS:
        for hs, pname, _ in export_items:
            base = rng.choice(RATE_CHOICES[:8])
            fta = None
            if agr is not None and rng.random() < 0.8:
                fta = round(base * rng.choice([0, 0, 0.2, 0.5, 0.8]), 1)
            applied = fta if fta is not None and fta < base else base
            fx.append({
                "importing_country": imp, "importing_country_name": iname, "origin_country": "KR",
                "hs_code": hs, "product_name": pname, "base_tariff_rate": base,
                "fta_tariff_rate": fta, "applied_tariff_rate": applied,
                "agreement_name": agr if fta is not None else None,
                "effective_date": "2025-01-01", "end_date": None,
                "source": DEMO_SOURCE, "is_demo": 1, "collected_at": collected,
            })
    return kr, fx


def _upsert(conn: sqlite3.Connection, table: str, rows: list[dict], conflict: str) -> None:
    if not rows:
        return
    cols = list(rows[0].keys())
    updates = ", ".join(f"{c}=excluded.{c}" for c in cols)
    sql = (f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)}) "
           f"ON CONFLICT ({conflict}) DO UPDATE SET {updates}")
    conn.executemany(sql, [tuple(r[c] for c in cols) for r in rows])


def seed_demo(conn: sqlite3.Connection, replace: bool = True) -> dict:
    """데모 데이터를 DB에 저장. 실제 데이터(is_demo=0)는 건드리지 않는다."""
    rng = random.Random(SEED)
    if replace:
        for t in ("trade_stats", "korea_import_tariff", "foreign_import_tariff"):
            conn.execute(f"DELETE FROM {t} WHERE is_demo = 1")
    trade = generate_trade_rows(rng)
    kr, fx = generate_tariff_rows(rng)
    _upsert(conn, "trade_stats", trade, "year_month, country_code, hs_code, source_api")
    _upsert(conn, "korea_import_tariff", kr, "hs_code, origin_country, effective_date, source")
    _upsert(conn, "foreign_import_tariff", fx,
            "importing_country, origin_country, hs_code, effective_date, source")
    conn.execute(
        "INSERT INTO collection_log (source_api, started_at, finished_at, status, row_count, message) "
        "VALUES (?, ?, ?, 'success', ?, ?)",
        (DEMO_SOURCE, _now(), _now(), len(trade) + len(kr) + len(fx), "데모 데이터 생성 (실제 통계 아님)"),
    )
    conn.commit()
    return {"trade_stats": len(trade), "korea_import_tariff": len(kr), "foreign_import_tariff": len(fx)}
