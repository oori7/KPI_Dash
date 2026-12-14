"""KPI 계산 로직 검증 (손으로 계산한 기대값과 비교)."""
import math

import pytest

from backend import calculations as c


def test_trade_balance():
    assert c.trade_balance(100, 60) == 40
    assert c.trade_balance(None, 60) is None


def test_growth_rate():
    assert c.growth_rate(110, 100) == pytest.approx(10.0)
    assert c.growth_rate(90, 100) == pytest.approx(-10.0)
    # 비교값 없음/0 → 산출하지 않음
    assert c.growth_rate(100, None) is None
    assert c.growth_rate(100, 0) is None


def test_share_and_unit_price():
    assert c.share(25, 200) == pytest.approx(12.5)
    assert c.share(1, 0) is None
    assert c.unit_price(1000, 50) == pytest.approx(20)
    assert c.unit_price(1000, 0) is None
    assert c.unit_price(1000, None) is None


def test_hhi():
    # 비중 50%, 30%, 20% → 2500 + 900 + 400 = 3800
    assert c.hhi([50, 30, 20]) == pytest.approx(3800)
    # 독점 → 10,000
    assert c.hhi([123]) == pytest.approx(10000)
    # 균등 4개 → 4 × 25² = 2500
    assert c.hhi([1, 1, 1, 1]) == pytest.approx(2500)
    # None 무시, 전부 없으면 None
    assert c.hhi([50, None, 50]) == pytest.approx(5000)
    assert c.hhi([None, 0]) is None


def test_hhi_level():
    assert c.hhi_level(2000) == "high"
    assert c.hhi_level(1800) == "high"
    assert c.hhi_level(1200) == "moderate"
    assert c.hhi_level(500) == "low"
    assert c.hhi_level(None) is None


def test_market_share_requires_market_data():
    assert c.market_share(10, 200) == pytest.approx(5)
    assert c.market_share(10, None) is None


def test_period_helpers():
    assert c.shift_month("202501", -1) == "202412"
    assert c.shift_month("202512", -12) == "202412"
    assert c.month_range("202411", "202502") == ["202411", "202412", "202501", "202502"]


def test_tariff_formulas():
    assert c.tariff_amount(1_000_000, 8) == pytest.approx(80_000)
    assert c.tariff_change(1_000_000, 8, 11) == pytest.approx(30_000)
    assert c.rate_gap(10, 2.5) == pytest.approx(7.5)
    assert c.fta_saving(1_000_000, 10, 2.5) == pytest.approx(75_000)
    assert c.fta_saving(1_000_000, 10, None) is None


def test_simulation_static():
    r = c.simulate_tariff(50_000_000, 8, new_rate=13)
    assert r["current_duty"] == pytest.approx(4_000_000)
    assert r["new_duty"] == pytest.approx(6_500_000)
    assert r["change"] == pytest.approx(2_500_000)
    # 사용자 지정 13% = 현재 8% + 5%p 시나리오와 같으므로 중복 추가하지 않음
    labels = [s["label"] for s in r["scenarios"]]
    assert labels == ["현재 관세율", "관세율 +1%p", "관세율 +3%p", "관세율 +5%p"]
    r12 = c.simulate_tariff(50_000_000, 8, new_rate=12)
    assert [s["label"] for s in r12["scenarios"]][-1] == "사용자 지정"
    assert r12["change"] == pytest.approx(2_000_000)
    plus3 = r["scenarios"][2]
    assert plus3["rate"] == 11 and plus3["duty"] == pytest.approx(5_500_000)
    assert r["is_estimate"] is True


def test_simulation_volume_assumption():
    # 1%p당 -2% → +5%p 시 과세가격 50M × 0.9 = 45M, 관세 45M × 13% = 5.85M
    r = c.simulate_tariff(50_000_000, 8, new_rate=13, volume_change_per_pp=-2)
    assert r["new_duty"] == pytest.approx(5_850_000)
    assert r["change"] == pytest.approx(1_850_000)
    assert r["change_static"] == pytest.approx(2_500_000)
    assert len(r["sensitivity"]) == 4


def test_simulation_validation():
    with pytest.raises(ValueError):
        c.simulate_tariff(-1, 8)
    with pytest.raises(ValueError):
        c.simulate_tariff(100, -1)


def test_growth_matrix():
    items = [
        {"name": "A", "value": 100, "growth": 30},
        {"name": "B", "value": 100, "growth": -5},
        {"name": "C", "value": 10, "growth": 40},
        {"name": "D", "value": 10, "growth": -10},
        {"name": "E", "value": 50, "growth": None},
    ]
    m = c.growth_matrix(items, value_split=50, growth_split=0)
    q = {p["name"]: p["quadrant"] for p in m["points"]}
    assert q == {"A": "expand", "B": "stable", "C": "new", "D": "review"}
    assert [e["name"] for e in m["excluded"]] == ["E"]
