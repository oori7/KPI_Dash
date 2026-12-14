"""데이터 조회 + KPI 조립 계층.

- SQL 은 이 모듈에서만 작성하고, 계산식은 calculations 모듈을 사용한다.
- 국가 총액은 hs_code='*' 행(국가별 API), 품목 분석은 HS 행(품목별 국가별 API)에서만 집계한다.
  품목 필터(HS·품목명)가 걸리면 총액도 HS 행 합계로 계산하며, 이때 '목록 외 품목'은 포함되지 않는다.
"""
from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import date
from typing import Optional

from . import calculations as calc
from . import config

UNITS = {
    "value": "USD (미 달러)",
    "weight": "kg",
    "unit_price": "USD/kg",
    "rate": "%",
    "share": "% (0~100)",
    "hhi": config.HHI_SCALE_NOTE,
}

VALUATION_NOTE = (
    "수출액과 수입액의 가격 평가 기준(CIF/FOB)은 원천 API 명세에서 확인해야 합니다. "
    "두 금액의 평가 기준이 다르면 무역수지·국가 간 비교 시 차이가 발생할 수 있습니다."
)
ORIGIN_NOTE = "수입 통계의 국가는 원산국, 수출 통계의 국가는 목적국 기준이며 서로 다른 개념입니다."


# ── 필터 / 데이터 모드 ─────────────────────────────────────

@dataclass
class Filters:
    start: Optional[str] = None
    end: Optional[str] = None
    country: Optional[str] = None
    hs: Optional[str] = None
    q: Optional[str] = None

    @property
    def item_filtered(self) -> bool:
        return bool(self.hs or self.q)


def dataset_mode(conn: sqlite3.Connection, table: str) -> dict:
    real = conn.execute(f"SELECT COUNT(*) FROM {table} WHERE is_demo = 0").fetchone()[0]
    demo = conn.execute(f"SELECT COUNT(*) FROM {table} WHERE is_demo = 1").fetchone()[0]
    mode = config.DATA_MODE
    if mode == "real":
        flag = 0 if real else None
    elif mode == "demo":
        flag = 1 if demo else None
    else:
        flag = 0 if real else (1 if demo else None)
    return {
        "table": table,
        "is_demo": flag == 1,
        "flag": flag,
        "status": "empty" if flag is None else ("demo" if flag == 1 else "real"),
        "real_rows": real,
        "demo_rows": demo,
        "setting": mode,
    }


def _last_collected(conn, table: str, flag) -> Optional[str]:
    if flag is None:
        return None
    return conn.execute(f"SELECT MAX(collected_at) FROM {table} WHERE is_demo = ?", (flag,)).fetchone()[0]


def _months(conn, flag) -> list[str]:
    if flag is None:
        return []
    return [r[0] for r in conn.execute(
        "SELECT DISTINCT year_month FROM trade_stats WHERE is_demo = ? ORDER BY year_month", (flag,))]


def resolve_period(f: Filters, months: list[str]) -> tuple[Optional[str], Optional[str]]:
    if not months:
        return None, None
    end = f.end if f.end and f.end in months else (min(f.end, months[-1]) if f.end else months[-1])
    if end < months[0]:
        end = months[0]
    start = f.start or calc.shift_month(end, -11)
    if start > end:
        start = end
    if start < months[0]:
        start = months[0]
    return start, end


def _trade_where(f: Filters, flag: int, start: str, end: str, item_rows: bool) -> tuple[str, list]:
    cond = ["is_demo = ?", "year_month BETWEEN ? AND ?"]
    args: list = [flag, start, end]
    cond.append("hs_code <> '*'" if item_rows else "hs_code = '*'")
    if f.country:
        cond.append("country_code = ?")
        args.append(f.country.upper())
    if f.hs:
        cond.append("hs_code LIKE ?")
        args.append(f.hs.strip() + "%")
    if f.q:
        cond.append("product_name LIKE ?")
        args.append(f"%{f.q.strip()}%")
    return " AND ".join(cond), args


def _shift_year(ym: str) -> str:
    return calc.shift_month(ym, -12)


def _data_info(conn, mode: dict, start, end, sources: list[str], extra_notes=None) -> dict:
    return {
        "is_demo": mode["is_demo"],
        "status": mode["status"],
        "sources": [
            {"name": "데모 데이터 (난수 생성, 실제 통계 아님)", "url": None}
        ] if mode["is_demo"] else [config.SOURCES[s] for s in sources],
        "period": {"start": start, "end": end},
        "last_collected": _last_collected(conn, mode["table"], mode["flag"]),
        "units": UNITS,
        "notes": [n for n in (extra_notes or []) if n],
    }


# ── 집계 쿼리 ──────────────────────────────────────────────

def _sum(conn, f: Filters, flag, start, end, col: str) -> tuple[Optional[float], int]:
    where, args = _trade_where(f, flag, start, end, f.item_filtered)
    row = conn.execute(
        f"SELECT SUM({col}), COUNT(DISTINCT CASE WHEN {col} IS NOT NULL THEN year_month END) "
        f"FROM trade_stats WHERE {where}", args).fetchone()
    return row[0], row[1]


def _period_compare(conn, f: Filters, flag, start, end, col: str) -> dict:
    cur, cur_months = _sum(conn, f, flag, start, end, col)
    ps, pe = _shift_year(start), _shift_year(end)
    prev, prev_months = _sum(conn, f, flag, ps, pe, col)
    expected = len(calc.month_range(start, end))
    # 비교 기간의 월 데이터가 당기와 같은 개월 수만큼 있을 때만 증가율 산출
    comparable = prev is not None and prev_months == cur_months == expected
    return {
        "value": cur,
        "prev": prev if comparable else None,
        "growth": calc.growth_rate(cur, prev) if comparable else None,
        "compare_period": {"start": ps, "end": pe},
        "growth_note": None if comparable else "비교 기간 데이터가 부족하여 증가율을 산출하지 않음",
    }


def _monthly(conn, f: Filters, flag, start, end, cols: list[str]) -> list[dict]:
    where, args = _trade_where(f, flag, start, end, f.item_filtered)
    sel = ", ".join(f"SUM({c}) AS {c}" for c in cols)
    got = {r["year_month"]: dict(r) for r in conn.execute(
        f"SELECT year_month, {sel} FROM trade_stats WHERE {where} GROUP BY year_month", args)}
    return [{"ym": ym, **{c: got.get(ym, {}).get(c) for c in cols}} for ym in calc.month_range(start, end)]


def _group(conn, f: Filters, flag, start, end, key: str, cols: list[str], item_rows: bool) -> dict:
    where, args = _trade_where(f, flag, start, end, item_rows)
    keys = {"country": "country_code, country_name", "hs": "hs_code, product_name",
            "cross": "country_code, country_name, hs_code, product_name"}[key]
    sel = ", ".join(f"SUM({c}) AS {c}" for c in cols)
    out = {}
    for r in conn.execute(f"SELECT {keys}, {sel} FROM trade_stats WHERE {where} GROUP BY {keys}", args):
        d = dict(r)
        k = (d.get("country_code"), d.get("hs_code"))
        out[k] = d
    return out


def _latest_month(conn, f: Filters, flag, end, col) -> dict:
    cur, _ = _sum(conn, f, flag, end, end, col)
    mom, _ = _sum(conn, f, flag, calc.shift_month(end, -1), calc.shift_month(end, -1), col)
    yoy, _ = _sum(conn, f, flag, _shift_year(end), _shift_year(end), col)
    return {
        "ym": end, "value": cur,
        "mom": calc.growth_rate(cur, mom), "yoy": calc.growth_rate(cur, yoy),
        "mom_base": calc.shift_month(end, -1), "yoy_base": _shift_year(end),
    }


# ── 메타 ───────────────────────────────────────────────────

def meta(conn) -> dict:
    trade = dataset_mode(conn, "trade_stats")
    months = _months(conn, trade["flag"])
    countries, products = [], []
    if trade["flag"] is not None:
        countries = [dict(r) for r in conn.execute(
            "SELECT DISTINCT country_code AS code, country_name AS name FROM trade_stats "
            "WHERE is_demo = ? ORDER BY country_name", (trade["flag"],))]
        products = [dict(r) for r in conn.execute(
            "SELECT DISTINCT hs_code AS hs, product_name AS name FROM trade_stats "
            "WHERE is_demo = ? AND hs_code <> '*' ORDER BY hs_code", (trade["flag"],))]
    logs = [dict(r) for r in conn.execute(
        "SELECT source_api, started_at, finished_at, status, row_count, message "
        "FROM collection_log ORDER BY id DESC LIMIT 10")]
    return {
        "datasets": {
            "trade": trade,
            "korea_tariff": dataset_mode(conn, "korea_import_tariff"),
            "foreign_tariff": dataset_mode(conn, "foreign_import_tariff"),
        },
        "months": months,
        "default_period": dict(zip(("start", "end"), resolve_period(Filters(), months))),
        "countries": countries,
        "products": products,
        "collection_log": logs,
        "sources": config.SOURCES,
        "api_configured": {
            "service_key": bool(config.SERVICE_KEY),  # 값은 절대 반환하지 않음
            "country_api_url": bool(config.CUSTOMS_COUNTRY_API_URL),
            "item_country_api_url": bool(config.CUSTOMS_ITEM_COUNTRY_API_URL),
        },
    }


# ── ① 종합 현황 ────────────────────────────────────────────

def overview(conn, f: Filters) -> dict:
    mode = dataset_mode(conn, "trade_stats")
    months = _months(conn, mode["flag"])
    start, end = resolve_period(f, months)
    if start is None:
        return {"empty": True, "data_info": _data_info(conn, mode, None, None, [])}
    flag = mode["flag"]
    exp = _period_compare(conn, f, flag, start, end, "export_value")
    imp = _period_compare(conn, f, flag, start, end, "import_value")
    bal = calc.trade_balance(exp["value"], imp["value"])
    bal_prev = calc.trade_balance(exp["prev"], imp["prev"])
    monthly = _monthly(conn, f, flag, start, end, ["export_value", "import_value"])
    for m in monthly:
        m["trade_balance"] = calc.trade_balance(m["export_value"], m["import_value"])

    by_country = _group(conn, f, flag, start, end, "country", ["export_value", "import_value"], f.item_filtered)

    def top_countries(col, total, n=10):
        rows = [r for r in by_country.values() if r[col] is not None]
        rows.sort(key=lambda r: r[col], reverse=True)
        return [{"code": r["country_code"], "name": r["country_name"], "value": r[col],
                 "share": calc.share(r[col], total)} for r in rows[:n]]

    def share_donut(col, total, n=7):
        rows = top_countries(col, total, n=999)
        head = rows[:n]
        rest = sum(r["value"] for r in rows[n:])
        if rest > 0:
            head.append({"code": "OTHER", "name": "기타", "value": rest, "share": calc.share(rest, total)})
        return head

    item_f = Filters(**{**f.__dict__})
    by_item = _group(conn, item_f, flag, start, end, "hs", ["export_value", "import_value"], True)
    items = sorted(by_item.values(), key=lambda r: (r["export_value"] or 0) + (r["import_value"] or 0), reverse=True)
    items = [{
        "hs": r["hs_code"], "name": r["product_name"], "export": r["export_value"], "import": r["import_value"],
        "balance": calc.trade_balance(r["export_value"], r["import_value"]),
    } for r in items]

    return {
        "period": {"start": start, "end": end},
        "kpis": {
            "export": exp,
            "import": imp,
            "balance": {"value": bal, "prev": bal_prev,
                        "diff": None if bal is None or bal_prev is None else bal - bal_prev,
                        "compare_period": exp["compare_period"]},
            "latest": {"export": _latest_month(conn, f, flag, end, "export_value"),
                       "import": _latest_month(conn, f, flag, end, "import_value")},
        },
        "monthly": monthly,
        "top_export_countries": top_countries("export_value", exp["value"]),
        "top_import_countries": top_countries("import_value", imp["value"]),
        "export_share": share_donut("export_value", exp["value"]),
        "import_share": share_donut("import_value", imp["value"]),
        "items": items,
        "data_info": _data_info(conn, mode, start, end, ["customs_country", "customs_item_country"],
                                [VALUATION_NOTE, ORIGIN_NOTE,
                                 "품목 필터 적용 시 총액은 선택 품목 합계 기준입니다." if f.item_filtered else None]),
    }


# ── ②③ 수입·수출 분석 ─────────────────────────────────────

def trade_analysis(conn, flow: str, f: Filters) -> dict:
    if flow not in ("import", "export"):
        raise ValueError("flow must be import or export")
    mode = dataset_mode(conn, "trade_stats")
    months = _months(conn, mode["flag"])
    start, end = resolve_period(f, months)
    if start is None:
        return {"empty": True, "data_info": _data_info(conn, mode, None, None, [])}
    flag = mode["flag"]
    vcol, wcol = f"{flow}_value", f"{flow}_weight"
    ps, pe = _shift_year(start), _shift_year(end)
    total = _period_compare(conn, f, flag, start, end, vcol)
    latest = _latest_month(conn, f, flag, end, vcol)

    # 당기/전년 동기 집계
    cur_c = _group(conn, f, flag, start, end, "country", [vcol, wcol], f.item_filtered)
    prv_c = _group(conn, f, flag, ps, pe, "country", [vcol], f.item_filtered)
    cur_i = _group(conn, f, flag, start, end, "hs", [vcol, wcol], True)
    prv_i = _group(conn, f, flag, ps, pe, "hs", [vcol], True)
    cur_x = _group(conn, f, flag, start, end, "cross", [vcol, wcol], True)
    prv_x = _group(conn, f, flag, ps, pe, "cross", [vcol], True)
    expected = len(calc.month_range(start, end))

    # 전년 동기 데이터가 당기와 같은 개월 수만큼 있는 키만 증가율 산출
    cov_c = _coverage(conn, f, flag, ps, pe, "country_code", vcol, f.item_filtered)
    cov_i = _coverage(conn, f, flag, ps, pe, "hs_code", vcol, True)
    cov_x = _coverage(conn, f, flag, ps, pe, "country_code || '|' || hs_code", vcol, True)

    tv = total["value"]
    countries = []
    for k, r in cur_c.items():
        v = r[vcol]
        if v is None:
            continue
        prev = prv_c.get(k, {}).get(vcol) if cov_c.get(r["country_code"]) == expected else None
        countries.append({
            "code": r["country_code"], "name": r["country_name"], "value": v,
            "share": calc.share(v, tv), "prev": prev, "growth": calc.growth_rate(v, prev),
            "weight": r[wcol], "unit_price": calc.unit_price(v, r[wcol]),
        })
    countries.sort(key=lambda r: r["value"], reverse=True)

    # 품목별 공급국/시장 집중도
    per_item_country: dict[str, list[tuple[str, str, float]]] = {}
    for (cc, hs), r in cur_x.items():
        if r[vcol] is not None:
            per_item_country.setdefault(hs, []).append((cc, r["country_name"], r[vcol]))

    items = []
    for (_, hs), r in cur_i.items():
        v = r[vcol]
        if v is None:
            continue
        prev = prv_i.get((None, hs), {}).get(vcol) if cov_i.get(hs) == expected else None
        sup = sorted(per_item_country.get(hs, []), key=lambda t: t[2], reverse=True)
        h = calc.hhi(t[2] for t in sup)
        items.append({
            "hs": hs, "name": r["product_name"], "value": v, "share": calc.share(v, tv),
            "prev": prev, "growth": calc.growth_rate(v, prev),
            "weight": r[wcol], "unit_price": calc.unit_price(v, r[wcol]),
            "hhi": h, "hhi_level": calc.hhi_level(h), "partner_count": len(sup),
            "top_partner": sup[0][1] if sup else None,
            "top_partner_share": calc.share(sup[0][2], v) if sup else None,
        })
    items.sort(key=lambda r: r["value"], reverse=True)

    cross = []
    for (cc, hs), r in cur_x.items():
        v = r[vcol]
        if v is None:
            continue
        prev = prv_x.get((cc, hs), {}).get(vcol) if cov_x.get(f"{cc}|{hs}") == expected else None
        cross.append({
            "code": cc, "country": r["country_name"], "hs": hs, "name": r["product_name"],
            "value": v, "weight": r[wcol], "unit_price": calc.unit_price(v, r[wcol]),
            "prev": prev, "growth": calc.growth_rate(v, prev),
        })
    cross.sort(key=lambda r: r["value"], reverse=True)

    # 히트맵: 상위 10개국 × 상위 10품목, 셀 값 = 금액, 보조 = 해당 품목 내 국가 비중
    c_tot: dict[str, float] = {}
    for x in cross:
        c_tot[x["code"]] = c_tot.get(x["code"], 0.0) + x["value"]
    top_c = [c for c, _ in sorted(c_tot.items(), key=lambda t: t[1], reverse=True)[:10]]
    top_i = [i["hs"] for i in items[:10]]
    item_val = {i["hs"]: i["value"] for i in items}
    cell = {(x["code"], x["hs"]): x["value"] for x in cross}
    names_c = {x["code"]: x["country"] for x in cross}
    names_i = {i["hs"]: i["name"] for i in items}
    heatmap = {
        "countries": [{"code": c, "name": names_c[c]} for c in top_c],
        "items": [{"hs": h, "name": names_i[h]} for h in top_i],
        "cells": [{"code": c, "hs": h, "value": cell.get((c, h)),
                   "share_of_item": calc.share(cell.get((c, h)), item_val.get(h))}
                  for c in top_c for h in top_i],
    }

    monthly = _monthly(conn, f, flag, start, end, [vcol])
    prev_monthly = {m["ym"]: m[vcol] for m in _monthly(conn, f, flag, ps, pe, [vcol])}
    series = [{"ym": m["ym"], "value": m[vcol], "prev_year": prev_monthly.get(_shift_year(m["ym"])),
               "yoy": calc.growth_rate(m[vcol], prev_monthly.get(_shift_year(m["ym"])))} for m in monthly]

    c_hhi = calc.hhi(c["value"] for c in countries)
    result = {
        "flow": flow,
        "period": {"start": start, "end": end},
        "compare_period": {"start": ps, "end": pe},
        "kpis": {
            "total": total,
            "latest": latest,
            "top_country": countries[0] if countries else None,
            "top_item": items[0] if items else None,
            "hhi": {"value": c_hhi, "level": calc.hhi_level(c_hhi), "count": len(countries)},
        },
        "monthly": series,
        "countries": countries,
        "items": items,
        "cross": cross,
        "heatmap": heatmap,
        "data_info": _data_info(conn, mode, start, end, ["customs_country", "customs_item_country"], [
            VALUATION_NOTE, ORIGIN_NOTE,
            "단가 = 금액 ÷ 중량(USD/kg). 중량이 없거나 0인 경우 산출하지 않습니다.",
            f"집중도(HHI)는 비중을 %로 두고 제곱합한 값(0~10,000)입니다. 고집중 기준 {config.HHI_HIGH:,} "
            "(미국 DOJ·FTC 2023 Merger Guidelines, https://www.justice.gov/atr/2023-merger-guidelines), "
            f"중간 구분 {config.HHI_MODERATE:,}은 본 대시보드 내부 기준입니다.",
            "품목 필터 적용 시 총액·비중은 선택 품목 합계 기준입니다." if f.item_filtered else None,
        ]),
    }
    if flow == "export":
        result["growth_matrix"] = {
            "countries": calc.growth_matrix(countries),
            "items": calc.growth_matrix(items),
            "note": "기준선은 대상 항목의 규모·성장률 중앙값입니다. 전년 동기 데이터가 없는 항목은 분류에서 제외됩니다.",
        }
        result["market_share"] = _market_share(conn, cross, end)
    return result


def _coverage(conn, f: Filters, flag, start, end, key_col: str, vcol: str, item_rows: bool) -> dict:
    """비교 기간 중 데이터가 있는 월 수 (키별)."""
    where, args = _trade_where(f, flag, start, end, item_rows)
    return {r[0]: r[1] for r in conn.execute(
        f"SELECT {key_col}, COUNT(DISTINCT year_month) FROM trade_stats "
        f"WHERE {where} AND {vcol} IS NOT NULL GROUP BY {key_col}", args)}


def _market_share(conn, cross: list[dict], end: str) -> dict:
    n = conn.execute("SELECT COUNT(*) FROM market_imports").fetchone()[0]
    if n == 0:
        return {
            "available": False,
            "reason": "해외 시장 전체 수입액 데이터가 확보되지 않아 시장점유율을 계산하지 않습니다. "
                      "(한국의 수출액만으로 점유율을 추정하지 않음)",
            "rows": [],
        }
    year = int(end[:4])
    totals = {(r["importing_country"], r["hs_code"]): (r["total_import_value"], r["source"]) for r in conn.execute(
        "SELECT importing_country, hs_code, total_import_value, source FROM market_imports WHERE year = ?", (year,))}
    rows = []
    for x in cross:
        t = totals.get((x["code"], x["hs"]))
        if t:
            rows.append({**x, "market_total": t[0], "market_share": calc.market_share(x["value"], t[0]),
                         "source": t[1], "year": year})
    return {"available": bool(rows), "year": year, "rows": rows,
            "reason": None if rows else f"{year}년 해외 시장 수입액 데이터와 일치하는 국가·품목이 없습니다.",
            "note": "한국 수출액(통관 기준)과 해외 수입액(수입국 통계)의 집계 기준·기간·평가 기준이 달라 근사치입니다."}


# ── ④ 한국 수입 관세 ───────────────────────────────────────

def _current_rows(conn, table: str, flag, cond: list[str], args: list) -> list[dict]:
    today = date.today().isoformat()
    cond = ["is_demo = ?", "effective_date <= ?", "(end_date IS NULL OR end_date >= ?)"] + cond
    return [dict(r) for r in conn.execute(
        f"SELECT * FROM {table} WHERE {' AND '.join(cond)}", [flag, today, today] + args)]


def _avg(vals) -> Optional[float]:
    v = [x for x in vals if x is not None]
    return sum(v) / len(v) if v else None


def korea_tariff(conn, hs: Optional[str], origin: Optional[str], q: Optional[str]) -> dict:
    mode = dataset_mode(conn, "korea_import_tariff")
    info_notes = [
        "관세청 무역통계 API는 관세율·실제 징수액을 제공하지 않으므로 관세율은 별도 데이터로 관리합니다.",
        "FTA 협정세율은 원산지 기준 충족, 원산지증명 등 협정별 요건을 갖춘 경우에만 적용됩니다.",
        "관세율은 적용 시작일/종료일 기준으로 현재 유효한 행만 표시합니다.",
    ]
    if mode["flag"] is None:
        return {"empty": True, "data_info": _data_info(conn, mode, None, None, ["fta_portal", "clip"], info_notes)}
    cond, args = [], []
    if hs:
        cond.append("hs_code LIKE ?"); args.append(hs.strip() + "%")
    if q:
        cond.append("product_name LIKE ?"); args.append(f"%{q.strip()}%")
    all_rows = _current_rows(conn, "korea_import_tariff", mode["flag"], cond, args)
    rows = [r for r in all_rows if not origin or r["origin_country"] == origin.upper()]
    for r in rows:
        r["gap"] = calc.rate_gap(r["base_tariff_rate"], r["fta_tariff_rate"])

    hs_set = sorted({r["hs_code"] for r in rows})
    base_by_hs = {r["hs_code"]: r["base_tariff_rate"] for r in rows}
    fta_rows = [r for r in rows if r["fta_tariff_rate"] is not None]

    # 원산국별 비교 (선택 필터 범위 내 평균)
    by_origin = {}
    for r in all_rows:
        o = by_origin.setdefault(r["origin_country"], {"code": r["origin_country"], "name": r["origin_country_name"],
                                                        "base": [], "applied": [], "fta": [], "agreement": set()})
        o["base"].append(r["base_tariff_rate"]); o["applied"].append(r["applied_tariff_rate"])
        o["fta"].append(r["fta_tariff_rate"])
        if r["agreement_name"]:
            o["agreement"].add(r["agreement_name"])
    origins = sorted(({
        "code": o["code"], "name": o["name"], "avg_base": _avg(o["base"]),
        "avg_applied": _avg(o["applied"]), "avg_fta": _avg(o["fta"]),
        "fta_items": sum(1 for x in o["fta"] if x is not None), "items": len(o["base"]),
        "agreements": sorted(o["agreement"]),
    } for o in by_origin.values()), key=lambda o: o["avg_applied"] if o["avg_applied"] is not None else 1e9)

    by_agr: dict = {}
    for r in fta_rows:
        a = by_agr.setdefault(r["agreement_name"], {"agreement": r["agreement_name"], "fta": [], "base": []})
        a["fta"].append(r["fta_tariff_rate"]); a["base"].append(r["base_tariff_rate"])
    agreements = sorted(({"agreement": k, "avg_fta": _avg(v["fta"]), "avg_base": _avg(v["base"]),
                          "items": len(v["fta"])} for k, v in by_agr.items()), key=lambda a: a["avg_fta"])

    # 주요 수입 품목(무역통계 최근 12개월 상위)의 기본세율
    trade = dataset_mode(conn, "trade_stats")
    major = []
    months = _months(conn, trade["flag"])
    if months:
        s, e = resolve_period(Filters(), months)
        imp = _group(conn, Filters(), trade["flag"], s, e, "hs", ["import_value"], True)
        top = sorted((r for r in imp.values() if r["import_value"]), key=lambda r: r["import_value"], reverse=True)
        all_base = {r["hs_code"]: r["base_tariff_rate"] for r in all_rows}
        for r in top[:10]:
            major.append({"hs": r["hs_code"], "name": r["product_name"], "import_value": r["import_value"],
                          "base_tariff_rate": all_base.get(r["hs_code"])})
        major_period = {"start": s, "end": e, "is_demo": trade["is_demo"]}
    else:
        major_period = None

    return {
        "filters": {"hs": hs, "origin": origin, "q": q},
        "kpis": {
            "item_count": len(hs_set),
            "row_count": len(rows),
            "avg_base_rate": _avg(base_by_hs.values()),
            "fta_rows": len(fta_rows),
            "fta_ratio": calc.share(len(fta_rows), len(rows)),
            "avg_gap": _avg(r["gap"] for r in rows),
        },
        "rows": rows,
        "origins": origins,
        "agreements": agreements,
        "major_items": major,
        "major_items_period": major_period,
        "data_info": _data_info(conn, mode, None, None, ["fta_portal", "clip"], info_notes),
    }


def korea_simulate(payload: dict) -> dict:
    return calc.simulate_tariff(
        taxable_value=float(payload["taxable_value"]),
        current_rate=float(payload["current_rate"]),
        new_rate=None if payload.get("new_rate") in (None, "") else float(payload["new_rate"]),
        volume_change_per_pp=float(payload.get("volume_change_per_pp") or 0),
    )


# ── ⑤ 해외 수입 관세 ───────────────────────────────────────

def foreign_tariff(conn, importer: Optional[str], hs: Optional[str], q: Optional[str]) -> dict:
    mode = dataset_mode(conn, "foreign_import_tariff")
    notes = [
        "FTA 협정세율이 실제 적용되려면 원산지 결정기준 충족, 원산지증명서 등 증빙서류, 직접운송 등 협정별 요건을 충족해야 합니다.",
        "수입국마다 HS 6단위 이하 세분류 체계가 달라 국가 간 세율 비교는 HS 6단위 이상 수준에서 해석해야 합니다.",
        "관세 절감 추정액 = 과세가격 × (기본 관세율 − FTA 협정세율). 수입국의 과세가격 산정 기준(CIF/FOB)에 따라 달라집니다.",
    ]
    if mode["flag"] is None:
        return {"empty": True, "data_info": _data_info(conn, mode, None, None, ["wto_ttd", "wits"], notes)}
    cond, args = [], []
    if hs:
        cond.append("hs_code LIKE ?"); args.append(hs.strip() + "%")
    if q:
        cond.append("product_name LIKE ?"); args.append(f"%{q.strip()}%")
    all_rows = _current_rows(conn, "foreign_import_tariff", mode["flag"], cond, args)
    rows = [r for r in all_rows if not importer or r["importing_country"] == importer.upper()]

    # 한국의 해당국·품목 수출액(최근 12개월)으로 절감 추정
    trade = dataset_mode(conn, "trade_stats")
    months = _months(conn, trade["flag"])
    exp_val = {}
    period = None
    if months:
        s, e = resolve_period(Filters(), months)
        period = {"start": s, "end": e, "is_demo": trade["is_demo"]}
        exp_val = {k: v["export_value"] for k, v in
                   _group(conn, Filters(), trade["flag"], s, e, "cross", ["export_value"], True).items()}
    for r in rows:
        r["gap"] = calc.rate_gap(r["base_tariff_rate"], r["fta_tariff_rate"])
        ev = exp_val.get((r["importing_country"], r["hs_code"]))
        r["korea_export"] = ev
        r["est_saving"] = calc.fta_saving(ev, r["base_tariff_rate"], r["fta_tariff_rate"])

    by_imp = {}
    for r in all_rows:
        g = calc.rate_gap(r["base_tariff_rate"], r["fta_tariff_rate"])
        d = by_imp.setdefault(r["importing_country"], {"code": r["importing_country"], "name": r["importing_country_name"],
                                                         "base": [], "fta": [], "applied": [], "gap": [], "agreement": set()})
        d["base"].append(r["base_tariff_rate"]); d["fta"].append(r["fta_tariff_rate"])
        d["applied"].append(r["applied_tariff_rate"]); d["gap"].append(g)
        if r["agreement_name"]:
            d["agreement"].add(r["agreement_name"])
    importers = sorted(({
        "code": d["code"], "name": d["name"], "avg_base": _avg(d["base"]), "avg_fta": _avg(d["fta"]),
        "avg_applied": _avg(d["applied"]), "avg_gap": _avg(d["gap"]), "items": len(d["base"]),
        "fta_items": sum(1 for x in d["fta"] if x is not None), "agreements": sorted(d["agreement"]),
    } for d in by_imp.values()), key=lambda d: d["avg_applied"] or 0, reverse=True)

    hs_list = sorted({(r["hs_code"], r["product_name"]) for r in all_rows})
    imp_list = [(i["code"], i["name"]) for i in importers]
    rate = {(r["importing_country"], r["hs_code"]): r["applied_tariff_rate"] for r in all_rows}
    matrix = {
        "importers": [{"code": c, "name": n} for c, n in imp_list],
        "items": [{"hs": h, "name": n} for h, n in hs_list],
        "cells": [{"code": c, "hs": h, "rate": rate.get((c, h))} for c, _ in imp_list for h, _ in hs_list],
    }
    fta_possible = [r for r in rows if r["gap"] is not None and r["gap"] > 0]
    savings = [r["est_saving"] for r in rows if r["est_saving"] is not None]
    return {
        "filters": {"importer": importer, "hs": hs, "q": q},
        "kpis": {
            "importer_count": len({r["importing_country"] for r in rows}),
            "hs_count": len({r["hs_code"] for r in rows}),
            "fta_possible": len(fta_possible),
            "fta_possible_ratio": calc.share(len(fta_possible), len(rows)),
            "avg_gap": _avg(r["gap"] for r in fta_possible),
            "est_saving_total": sum(savings) if savings else None,
            "export_period": period,
        },
        "rows": rows,
        "importers": importers,
        "matrix": matrix,
        "data_info": _data_info(conn, mode, None, None, ["wto_ttd", "wits", "fta_portal"], notes),
    }


def foreign_benefit(conn, payload: dict) -> dict:
    value = float(payload["taxable_value"])
    base = float(payload["base_rate"])
    fta = None if payload.get("fta_rate") in (None, "") else float(payload["fta_rate"])
    if value < 0 or base < 0 or (fta is not None and fta < 0):
        raise ValueError("입력값은 0 이상이어야 합니다.")
    return {
        "taxable_value": value, "base_rate": base, "fta_rate": fta,
        "base_duty": calc.tariff_amount(value, base),
        "fta_duty": calc.tariff_amount(value, fta),
        "gap": calc.rate_gap(base, fta),
        "saving": calc.fta_saving(value, base, fta),
        "is_estimate": True,
    }
