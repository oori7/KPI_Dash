"""Python(계산 기준) ↔ 브라우저 엔진(frontend/js/engine.js) 결과 일치 검증.

GitHub Pages 배포는 브라우저 엔진으로 동작하므로, 같은 데이터·같은 필터에서
FastAPI 서비스와 동일한 결과를 내는지 확인한다. (부동소수 합산 순서 차이만 허용)
"""
import json
import math
import shutil
import subprocess

import pytest

from backend import services
from backend.db import connect
from backend.scripts import build_static

CASES = [
    ("/api/overview", {}),
    ("/api/overview", {"start": "202407", "end": "202506"}),
    ("/api/overview", {"country": "CN"}),
    ("/api/overview", {"hs": "85", "q": "반도체"}),
    ("/api/overview", {"start": "202301", "end": "202312"}),
    ("/api/trade/import", {}),
    ("/api/trade/import", {"country": "JP", "hs": "27"}),
    ("/api/trade/import", {"start": "202401", "end": "202412"}),
    ("/api/trade/export", {}),
    ("/api/trade/export", {"start": "202401", "end": "202412"}),
    ("/api/trade/export", {"q": "자동차"}),
    ("/api/trade/export", {"start": "202301", "end": "202306", "country": "PL"}),
    ("/api/tariff/korea", {}),
    ("/api/tariff/korea", {"origin": "US"}),
    ("/api/tariff/korea", {"hs": "02", "q": "쇠고기"}),
    ("/api/tariff/foreign", {}),
    ("/api/tariff/foreign", {"importer": "MX"}),
    ("/api/tariff/foreign", {"hs": "87"}),
]
POSTS = [
    ("/api/tariff/korea/simulate", {"taxable_value": 50000000, "current_rate": 8, "new_rate": 12, "volume_change_per_pp": -1.5}),
    ("/api/tariff/korea/simulate", {"taxable_value": 1000, "current_rate": 0}),
    ("/api/tariff/foreign/benefit", {"taxable_value": 1000000, "base_rate": 10, "fta_rate": 2.5}),
    ("/api/tariff/foreign/benefit", {"taxable_value": 1000, "base_rate": 10, "fta_rate": None}),
]
ERRORS = [
    ("/api/overview", {"start": "2025-01"}),
    ("/api/overview", {"start": "202512", "end": "202501"}),
    ("/api/trade/foo", {}),
]


def python_result(conn, path, params, body=None):
    f = lambda: services.Filters(**{k: params.get(k) for k in ("start", "end", "country", "hs", "q")})  # noqa: E731
    if path == "/api/overview":
        return services.overview(conn, f())
    if path.startswith("/api/trade/"):
        return services.trade_analysis(conn, path.rsplit("/", 1)[1], f())
    if path == "/api/tariff/korea":
        return services.korea_tariff(conn, params.get("hs"), params.get("origin"), params.get("q"))
    if path == "/api/tariff/foreign":
        return services.foreign_tariff(conn, params.get("importer"), params.get("hs"), params.get("q"))
    if path == "/api/tariff/korea/simulate":
        return services.korea_simulate(body)
    if path == "/api/tariff/foreign/benefit":
        return services.foreign_benefit(conn, body)
    raise AssertionError(path)


def same(py, js, where="$"):
    """Python 결과의 모든 키·값이 JS 결과와 같은지 (JS 전용 추가 필드 'build' 는 무시)."""
    if isinstance(py, dict):
        assert isinstance(js, dict), f"{where}: dict 아님 ({js!r})"
        for k, v in py.items():
            assert k in js, f"{where}.{k}: JS 결과에 없음"
            same(v, js[k], f"{where}.{k}")
    elif isinstance(py, (list, tuple)):
        assert isinstance(js, list) and len(py) == len(js), f"{where}: 길이 다름 {len(py)} vs {len(js) if isinstance(js, list) else js!r}"
        for i, (a, b) in enumerate(zip(py, js)):
            same(a, b, f"{where}[{i}]")
    elif isinstance(py, bool) or py is None or isinstance(py, str):
        assert py == js, f"{where}: {py!r} != {js!r}"
    elif isinstance(py, (int, float)):
        assert isinstance(js, (int, float)) and not isinstance(js, bool), f"{where}: 숫자 아님 {js!r}"
        assert math.isclose(py, js, rel_tol=1e-9, abs_tol=1e-6), f"{where}: {py!r} != {js!r}"
    else:
        raise AssertionError(f"{where}: 알 수 없는 타입 {type(py)}")


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    if not shutil.which("node"):
        pytest.skip("node 미설치")
    tmp = tmp_path_factory.mktemp("site")
    build_static.build(tmp / "_site", 36, tmp / "build.db")
    return tmp


def run_js(built, cases):
    cf = built / "cases.json"
    cf.write_text(json.dumps([{"path": p, "params": q, "body": b} for p, q, b in cases], ensure_ascii=False), encoding="utf-8")
    out = subprocess.run(["node", "tests/parity_runner.js", str(built / "_site" / "data"), str(cf)],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def test_get_endpoints_match(built):
    conn = connect(built / "build.db")
    js = run_js(built, [(p, q, None) for p, q in CASES])
    for (path, params), r in zip(CASES, js):
        assert r["ok"], f"{path} {params}: JS 오류 {r}"
        py = json.loads(json.dumps(python_result(conn, path, params), default=str))
        same(py, r["result"], f"{path}{params}")


def test_post_endpoints_match(built):
    conn = connect(built / "build.db")
    js = run_js(built, [(p, {}, b) for p, b in POSTS])
    for (path, body), r in zip(POSTS, js):
        assert r["ok"], f"{path}: JS 오류 {r}"
        same(json.loads(json.dumps(python_result(conn, path, {}, body))), r["result"], path)


def test_error_handling(built):
    js = run_js(built, [(p, q, None) for p, q in ERRORS])
    assert [r["status"] for r in js] == [400, 400, 404]
    neg = run_js(built, [("/api/tariff/korea/simulate", {}, {"taxable_value": -1, "current_rate": 8})])
    assert neg[0]["status"] == 400


def test_static_output_has_no_server_dependency(built):
    site = built / "_site"
    assert "KT_STATIC = { dataPath" in (site / "js" / "runtime-config.js").read_text(encoding="utf-8")
    meta = json.loads((site / "data" / "meta.json").read_text(encoding="utf-8"))
    assert "api_configured" not in meta
    assert meta["datasets"]["trade"]["status"] == "demo"


def test_aggregate_items_to_hs4(tmp_path):
    """HS 10단위 실제 품목 행을 4단위로 합치고, 국가 총액(*) 행은 그대로 둔다."""
    from backend.collectors.base import upsert_trade
    from backend.db import init_schema
    conn = connect(tmp_path / "t.db"); init_schema(conn)
    def row(hs, name, ev, iv):
        return {"year_month": "202401", "country_code": "US", "country_name": "미국", "hs_code": hs,
                "hs_level": len(hs) if hs != "*" else 0, "product_name": name, "export_value": ev,
                "import_value": iv, "export_weight": None, "import_weight": None, "trade_balance": None,
                "source_api": "customs_item_country" if hs != "*" else "customs_country",
                "is_demo": 0, "collected_at": "x"}
    upsert_trade(conn, [row("*", "전 품목", 999, 1),
                        row("8542311000", "프로세서", 100, 10), row("8542319000", "기타", 300, None),
                        row("8542390000", "메모리", 50, 5), row("0301110000", "기타", None, None)])
    assert build_static.aggregate_items_to_hs(conn) == 2
    got = {r["hs_code"]: dict(r) for r in conn.execute("SELECT * FROM trade_stats")}
    assert set(got) == {"*", "8542", "0301"}
    assert got["*"]["export_value"] == 999
    assert got["8542"]["export_value"] == 450 and got["8542"]["import_value"] == 15
    assert got["8542"]["trade_balance"] == 435 and got["8542"]["hs_level"] == 4
    assert got["8542"]["product_name"] == "HS 8542 · 주요: 프로세서"  # '기타'는 대표명에서 제외
    assert got["0301"]["export_value"] is None and got["0301"]["product_name"] == "HS 0301 · 주요: 기타"
