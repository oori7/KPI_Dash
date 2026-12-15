"""API·집계 정합성 검증 (임시 DB + 데모 데이터)."""
import importlib
import os
import sqlite3

import pytest


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    db = tmp_path_factory.mktemp("db") / "test.db"
    os.environ["DB_PATH"] = str(db)
    os.environ["DATA_MODE"] = "auto"
    os.environ["DATA_GO_KR_SERVICE_KEY"] = "TEST-SECRET-KEY-123"
    from backend import config
    importlib.reload(config)
    from backend import db as dbm, services, main
    importlib.reload(dbm); importlib.reload(services); importlib.reload(main)
    from fastapi.testclient import TestClient
    with TestClient(main.app) as c:
        c.db_path = db
        yield c


def test_meta_does_not_leak_key(client):
    r = client.get("/api/meta")
    assert r.status_code == 200
    assert "TEST-SECRET-KEY-123" not in r.text
    assert r.json()["datasets"]["trade"]["status"] == "demo"
    assert r.json()["api_configured"]["service_key"] is True


def test_overview_totals_match_db(client):
    d = client.get("/api/overview", params={"start": "202501", "end": "202512"}).json()
    con = sqlite3.connect(client.db_path)
    exp, imp = con.execute(
        "SELECT SUM(export_value), SUM(import_value) FROM trade_stats "
        "WHERE hs_code='*' AND year_month BETWEEN '202501' AND '202512'").fetchone()
    assert d["kpis"]["export"]["value"] == pytest.approx(exp)
    assert d["kpis"]["import"]["value"] == pytest.approx(imp)
    assert d["kpis"]["balance"]["value"] == pytest.approx(exp - imp)
    pexp = con.execute("SELECT SUM(export_value) FROM trade_stats WHERE hs_code='*' "
                       "AND year_month BETWEEN '202401' AND '202412'").fetchone()[0]
    assert d["kpis"]["export"]["growth"] == pytest.approx((exp - pexp) / pexp * 100)
    # 월별 합 = 기간 합
    assert sum(m["export_value"] for m in d["monthly"]) == pytest.approx(exp)
    assert d["data_info"]["is_demo"] is True


def test_no_growth_without_comparison_period(client):
    d = client.get("/api/trade/export", params={"start": "202301", "end": "202312"}).json()
    assert d["kpis"]["total"]["growth"] is None
    assert d["kpis"]["total"]["growth_note"]
    # 2024 비교 시 2023 데이터가 없는 국가(PL)는 증가율 미산출
    d = client.get("/api/trade/export", params={"start": "202401", "end": "202412"}).json()
    pl = next(c for c in d["countries"] if c["code"] == "PL")
    assert pl["growth"] is None and pl["prev"] is None


def test_shares_and_hhi_consistent(client):
    d = client.get("/api/trade/import").json()
    total = d["kpis"]["total"]["value"]
    assert sum(c["value"] for c in d["countries"]) == pytest.approx(total)
    assert sum(c["share"] for c in d["countries"]) == pytest.approx(100)
    expected = sum(c["share"] ** 2 for c in d["countries"])
    assert d["kpis"]["hhi"]["value"] == pytest.approx(expected)
    # 품목 합계는 국가 총액(기타 품목 포함)보다 작거나 같다 — 중복 집계 없음
    assert sum(i["value"] for i in d["items"]) <= total


def test_item_filter(client):
    d = client.get("/api/trade/import", params={"hs": "27"}).json()
    assert d["items"] and all(i["hs"].startswith("27") for i in d["items"])
    assert d["kpis"]["total"]["value"] == pytest.approx(sum(i["value"] for i in d["items"]))


def test_market_share_not_estimated(client):
    d = client.get("/api/trade/export").json()
    assert d["market_share"]["available"] is False


def test_invalid_params(client):
    assert client.get("/api/overview", params={"start": "2025-01"}).status_code == 400
    assert client.get("/api/overview", params={"start": "202512", "end": "202501"}).status_code == 400
    assert client.get("/api/trade/foo").status_code == 404


def test_tariff_endpoints(client):
    d = client.get("/api/tariff/korea", params={"origin": "US"}).json()
    assert d["rows"] and all(r["origin_country"] == "US" for r in d["rows"])
    r = client.post("/api/tariff/korea/simulate", json={"taxable_value": 1000000, "current_rate": 8, "new_rate": 10}).json()
    assert r["change"] == pytest.approx(20000)
    assert client.post("/api/tariff/korea/simulate", json={"taxable_value": -1, "current_rate": 8}).status_code == 400
    f = client.get("/api/tariff/foreign", params={"importer": "MX"}).json()
    assert all(r["fta_tariff_rate"] is None for r in f["rows"])  # 데모: 협정세율 없음 → 절감 미산출
    assert all(r["est_saving"] is None for r in f["rows"])
    b = client.post("/api/tariff/foreign/benefit", json={"taxable_value": 1000, "base_rate": 10, "fta_rate": 0}).json()
    assert b["saving"] == pytest.approx(100)


def test_collector_refuses_without_mapping(client):
    from backend.collectors.base import MappingNotConfirmed
    from backend.collectors.customs import CountryTradeCollector
    from backend.db import connect
    with pytest.raises(MappingNotConfirmed):
        CountryTradeCollector().collect(connect(client.db_path), "202401", "202401")


def test_collector_normalize_and_upsert(client, tmp_path):
    """매핑이 채워졌다고 가정한 가상 응답으로 변환·UPSERT 동작만 검증 (실제 필드명 아님)."""
    from backend.collectors import base
    from backend.collectors.customs import ItemCountryTradeCollector
    from backend.db import connect
    col = ItemCountryTradeCollector.__new__(ItemCountryTradeCollector)
    col.api_key = "customs_item_country"
    col.mapping = {"request": {}, "response": {
        "fields": {"year_month": "ym", "country_code": "cc", "country_name": "cn", "hs_code": "hs",
                   "product_name": "pn", "export_value": "ev", "import_value": "iv",
                   "export_weight": "ew", "import_weight": "iw"},
        "value_multiplier_to_usd": 1000, "weight_multiplier_to_kg": 1}}
    raw = {"ym": "2026.01", "cc": "zz", "cn": "테스트국", "hs": "8542", "pn": "x", "ev": "1,234", "iv": "", "ew": "10", "iw": None}
    row = col.normalize(raw, "2026-02-01T00:00:00+00:00")
    assert row["year_month"] == "202601" and row["country_code"] == "ZZ"
    assert row["export_value"] == 1_234_000
    assert row["import_value"] is None  # 빈 값은 0이 아닌 NULL
    assert row["trade_balance"] is None
    con = connect(client.db_path)
    base.upsert_trade(con, [row]); base.upsert_trade(con, [row])
    n = con.execute("SELECT COUNT(*) FROM trade_stats WHERE country_code='ZZ'").fetchone()[0]
    assert n == 1  # 중복 저장 없음
    con.execute("DELETE FROM trade_stats WHERE country_code='ZZ'"); con.commit()


def test_collector_splits_period_into_12_months():
    """관세청 API 는 1년 이내 기간만 조회 가능 → 36개월 요청을 12개월씩 3번으로 나눈다."""
    from backend.collectors.customs import CountryTradeCollector
    col = CountryTradeCollector.__new__(CountryTradeCollector)
    col.mapping = {"request": {"max_period_months": 12}}
    assert col.period_chunks("202312", "202611") == [
        ("202312", "202411"), ("202412", "202511"), ("202512", "202611")]
    assert col.period_chunks("202401", "202405") == [("202401", "202405")]


def test_collector_error_includes_result_message():
    from backend.collectors.base import CollectorError
    from backend.collectors.customs import CountryTradeCollector
    col = CountryTradeCollector.__new__(CountryTradeCollector)
    col.mapping = {"response": {"result_code_path": "response.header.resultCode", "success_codes": ["00"]}}
    payload = {"response": {"header": {"resultCode": "99", "resultMsg": "조회기간은 1년 이내입니다"}}}
    with pytest.raises(CollectorError, match="99 — 조회기간은 1년 이내입니다"):
        col.check_result(payload)


def test_item_collector_calls_top_countries(client):
    """품목별 API 는 국가코드가 필수 → 국가별 실적 기준 상위국마다 cntyCd 를 붙여 호출한다."""
    from backend.collectors import base
    from backend.collectors.customs import ItemCountryTradeCollector
    from backend.db import connect
    con = connect(client.db_path)
    rows = []
    for cc, v in (("AA", 300), ("BB", 100), ("CC", 200)):
        rows.append({"year_month": "202401", "country_code": cc, "country_name": cc, "hs_code": "*",
                     "hs_level": 0, "product_name": "전 품목", "export_value": v, "import_value": 0,
                     "source_api": "customs_country", "is_demo": 0, "collected_at": "x"})
    base.upsert_trade(con, rows)
    col = ItemCountryTradeCollector.__new__(ItemCountryTradeCollector)
    col.top_n = 2
    assert col.top_countries(con, "202401", "202401") == ["AA", "CC"]
    con.execute("DELETE FROM trade_stats WHERE country_code IN ('AA','BB','CC')"); con.commit()

    col.mapping = {"request": {"service_key_param": "k", "period_start_param": "s", "period_end_param": "e",
                               "period_format": "%Y%m", "country_param": "cntyCd"}}
    p = col.build_params("202401", "202412", 1, country="US")
    assert p["cntyCd"] == "US"
