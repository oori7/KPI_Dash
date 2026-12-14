"""KPI 계산 로직 (단일 모듈).

프론트엔드는 이 모듈의 결과를 API로 받아 표시만 한다. 계산식을 화면 코드에 중복 작성하지 않는다.

공통 규칙
- 값이 없으면(None) 0으로 대체하지 않고 None 을 반환한다. 화면에서는 '데이터 없음'으로 표시.
- 비교 기간 값이 없거나 0이면 증가율을 계산하지 않는다(None).
- 비중은 0~100(%) 단위로 통일한다. HHI 는 이 비중의 제곱합(0~10,000)이다.
"""
from __future__ import annotations

from statistics import median
from typing import Iterable, Optional, Sequence

from . import config

Number = Optional[float]


# ── 기본 지표 ──────────────────────────────────────────────

def trade_balance(export_value: Number, import_value: Number) -> Number:
    """무역수지 = 수출액 - 수입액"""
    if export_value is None or import_value is None:
        return None
    return export_value - import_value


def growth_rate(current: Number, previous: Number) -> Number:
    """증가율(%) = (당기 - 비교기간) / 비교기간 × 100. 비교값이 없거나 0이면 None."""
    if current is None or previous is None or previous == 0:
        return None
    return (current - previous) / abs(previous) * 100.0


def share(part: Number, total: Number) -> Number:
    """비중(%) = 부분 / 전체 × 100"""
    if part is None or total is None or total == 0:
        return None
    return part / total * 100.0


def unit_price(value: Number, weight: Number) -> Number:
    """단가 = 금액 / 중량 (USD/kg). 중량이 없거나 0이면 None."""
    if value is None or weight is None or weight == 0:
        return None
    return value / weight


def hhi(values: Iterable[Number]) -> Number:
    """허핀달-허쉬만 지수. HHI = Σ(비중[%]²), 0~10,000.

    None 값은 제외하고 계산한다. 합계가 0이면 None.
    """
    vals = [v for v in values if v is not None and v > 0]
    total = sum(vals)
    if total <= 0:
        return None
    return sum((v / total * 100.0) ** 2 for v in vals)


def hhi_level(value: Number) -> Optional[str]:
    """HHI 구간. 고집중 ≥1,800 (DOJ·FTC 2023 Merger Guidelines), 중간 ≥1,000 (내부 기준)."""
    if value is None:
        return None
    if value >= config.HHI_HIGH:
        return "high"
    if value >= config.HHI_MODERATE:
        return "moderate"
    return "low"


def market_share(korea_export: Number, market_total_import: Number) -> Number:
    """시장점유율(%) = 한국의 해당국 수출액 / 해당국의 해당 품목 전체 수입액 × 100.

    해외 시장 전체 수입액 데이터가 확보된 경우에만 계산한다. 없으면 None.
    """
    return share(korea_export, market_total_import)


# ── 기간 유틸 ──────────────────────────────────────────────

def ym_to_index(ym: str) -> int:
    return int(ym[:4]) * 12 + int(ym[4:6]) - 1


def index_to_ym(idx: int) -> str:
    return f"{idx // 12:04d}{idx % 12 + 1:02d}"


def shift_month(ym: str, months: int) -> str:
    return index_to_ym(ym_to_index(ym) + months)


def month_range(start: str, end: str) -> list[str]:
    return [index_to_ym(i) for i in range(ym_to_index(start), ym_to_index(end) + 1)]


# ── 성장 기회 매트릭스 ─────────────────────────────────────

QUADRANTS = {
    "expand": "성장 확대",   # 규모 大, 성장 高
    "stable": "안정 유지",   # 규모 大, 성장 低
    "new": "신규 기회",      # 규모 小, 성장 高
    "review": "재검토",      # 규모 小, 성장 低
}


def growth_matrix(items: Sequence[dict], value_key: str = "value", growth_key: str = "growth",
                  value_split: Number = None, growth_split: Number = None) -> dict:
    """규모·성장률 기준 4분면 분류.

    기준선 기본값: 규모 = 대상의 중앙값, 성장률 = 대상의 중앙값.
    성장률을 산출할 수 없는 항목(None)은 분류에서 제외하고 excluded 로 돌려준다.
    """
    valid = [i for i in items if i.get(value_key) is not None and i.get(growth_key) is not None]
    excluded = [i for i in items if i not in valid]
    if not valid:
        return {"value_split": None, "growth_split": None, "points": [], "excluded": excluded}
    vs = value_split if value_split is not None else median(i[value_key] for i in valid)
    gs = growth_split if growth_split is not None else median(i[growth_key] for i in valid)
    points = []
    for i in valid:
        big = i[value_key] >= vs
        fast = i[growth_key] >= gs
        q = "expand" if big and fast else "stable" if big else "new" if fast else "review"
        points.append({**i, "quadrant": q, "quadrant_label": QUADRANTS[q]})
    return {"value_split": vs, "growth_split": gs, "points": points, "excluded": excluded}


# ── 관세 ───────────────────────────────────────────────────

def tariff_amount(taxable_value: Number, rate_pct: Number) -> Number:
    """예상 관세액 = 과세가격 × 적용 관세율"""
    if taxable_value is None or rate_pct is None:
        return None
    return taxable_value * rate_pct / 100.0


def tariff_change(taxable_value: Number, old_rate: Number, new_rate: Number) -> Number:
    """관세율 변경에 따른 예상 증감액 = 과세가격 × (변경 관세율 - 기존 관세율)"""
    if taxable_value is None or old_rate is None or new_rate is None:
        return None
    return taxable_value * (new_rate - old_rate) / 100.0


def rate_gap(base_rate: Number, fta_rate: Number) -> Number:
    """관세율 차이(%p) = 기본 관세율 - FTA 협정세율"""
    if base_rate is None or fta_rate is None:
        return None
    return base_rate - fta_rate


def fta_saving(taxable_value: Number, base_rate: Number, fta_rate: Number) -> Number:
    """관세 절감 추정액 = 과세가격 × (기본 관세율 - FTA 협정세율)"""
    gap = rate_gap(base_rate, fta_rate)
    if taxable_value is None or gap is None:
        return None
    return taxable_value * gap / 100.0


def simulate_tariff(taxable_value: float, current_rate: float, new_rate: Optional[float] = None,
                    steps_pp: Sequence[float] = (0, 1, 3, 5),
                    volume_change_per_pp: float = 0.0,
                    sensitivity_values: Sequence[float] = (0, -0.5, -1, -2)) -> dict:
    """관세율 변경 시뮬레이션 (추정치).

    - 시나리오: 현재 관세율 + steps_pp(%p), 그리고 사용자가 지정한 변경 관세율(new_rate)
    - 수입량 변화 가정: 관세율 1%p 변화당 과세가격(수입량) 변화율(%) = volume_change_per_pp
        변경 후 과세가격 = 과세가격 × (1 + volume_change_per_pp × Δ%p / 100), 0 미만이면 0
    - 민감도: sensitivity_values 의 각 가정에 대해 시나리오별 관세액을 다시 계산
    """
    if taxable_value is None or taxable_value < 0:
        raise ValueError("과세가격은 0 이상이어야 합니다.")
    if current_rate is None or current_rate < 0:
        raise ValueError("현재 관세율은 0 이상이어야 합니다.")
    if new_rate is not None and new_rate < 0:
        raise ValueError("변경 관세율은 0 이상이어야 합니다.")

    def scenario(label: str, rate: float, k: float) -> dict:
        delta_pp = rate - current_rate
        adj_value = max(taxable_value * (1 + k * delta_pp / 100.0), 0.0)
        base_duty = tariff_amount(taxable_value, current_rate)
        duty = tariff_amount(adj_value, rate)
        return {
            "label": label,
            "rate": rate,
            "delta_pp": delta_pp,
            "taxable_value": adj_value,
            "duty": duty,
            "change_vs_current": duty - base_duty,
            # 수입량 불변 가정의 순수 세율 효과 (기본 계산식)
            "change_static": tariff_change(taxable_value, current_rate, rate),
        }

    rates: list[tuple[str, float]] = []
    for s in steps_pp:
        rates.append(("현재 관세율" if s == 0 else f"관세율 {s:+g}%p", current_rate + s))
    if new_rate is not None and all(abs(r - new_rate) > 1e-9 for _, r in rates):
        rates.append(("사용자 지정", new_rate))

    scenarios = [scenario(lbl, r, volume_change_per_pp) for lbl, r in rates]
    sensitivity = [
        {"volume_change_per_pp": k, "scenarios": [scenario(lbl, r, k) for lbl, r in rates]}
        for k in sensitivity_values
    ]
    target = new_rate if new_rate is not None else current_rate
    return {
        "inputs": {
            "taxable_value": taxable_value,
            "current_rate": current_rate,
            "new_rate": new_rate,
            "volume_change_per_pp": volume_change_per_pp,
        },
        "current_duty": tariff_amount(taxable_value, current_rate),
        "new_duty": scenario("사용자 지정", target, volume_change_per_pp)["duty"],
        "change": scenario("사용자 지정", target, volume_change_per_pp)["change_vs_current"],
        "change_static": tariff_change(taxable_value, current_rate, target),
        "scenarios": scenarios,
        "sensitivity": sensitivity,
        "is_estimate": True,
        "note": "시뮬레이션 추정액이며 실제 징수액이 아닙니다. 부가가치세·개별소비세 등 내국세와 감면·할당관세는 반영하지 않았습니다.",
    }
