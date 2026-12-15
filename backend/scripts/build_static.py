"""GitHub Pages용 정적 사이트 빌드.

1) 임시 SQLite DB 생성
2) 서비스키·요청 주소·field_mapping.json 이 모두 준비된 경우에만 관세청 API 수집
   (실패해도 빌드는 계속하고, 실패 사실을 화면 '데이터 정보'의 수집 이력에 남긴다)
3) data/tariffs/*.csv (공식 출처에서 확인한 관세율) 가 있으면 적재
4) 실제 데이터가 없는 데이터셋은 데모 데이터로 채움 (화면에 '데모 데이터'로 표시)
5) frontend/ 를 출력 폴더로 복사하고 data/*.json 과 js/runtime-config.js 를 생성

서비스키는 이 스크립트 실행 환경(GitHub Actions Secrets)에서만 사용되며 출력물에 포함되지 않는다.
빌드 마지막에 출력물 전체에서 키 문자열을 검색해, 발견되면 빌드를 실패시킨다.

사용법: python -m backend.scripts.build_static --out _site [--months 36]
"""
from __future__ import annotations

import argparse
import csv
import json
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

from .. import calculations as calc
from .. import config, services
from ..collectors.base import MappingNotConfirmed, _mask, to_number
from ..collectors.customs import COLLECTORS
from ..db import connect, init_schema
from ..demo_data import seed_demo
from .import_csv import TABLES

TARIFF_DIR = config.DATA_DIR / "tariffs"   # 공식 출처 확인 관세율 CSV 를 두는 폴더 (선택)
TRADE_COLS = ["year_month", "country_code", "country_name", "hs_code", "product_name",
              "import_value", "export_value", "import_weight", "export_weight"]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _default_period(months: int) -> tuple[str, str]:
    """전월까지 months 개월 (당월 통계는 아직 공표 전일 수 있어 제외)."""
    today = datetime.now(timezone.utc)
    end = calc.shift_month(f"{today.year:04d}{today.month:02d}", -1)
    return calc.shift_month(end, -(months - 1)), end


def collect_trade(conn, start: str, end: str) -> list[dict]:
    results = []
    for name, cls in COLLECTORS.items():
        try:
            n = cls().collect(conn, start, end)
            results.append({"api": name, "status": "success", "rows": n})
        except MappingNotConfirmed as e:
            # 상세 사유는 빌드 로그에만 출력하고, 공개 화면에는 짧은 사유만 남긴다
            print(f"[collect:{name}] {e}", file=sys.stderr)
            results.append({"api": name, "status": "skipped",
                            "message": "서비스키·요청 주소 미설정 또는 API 명세(field_mapping.json) 미확인"})
        except Exception as e:  # noqa: BLE001 — 수집 실패해도 빌드는 계속
            print(f"[collect:{name}] 실패: {_mask(str(e))}", file=sys.stderr)
            results.append({"api": name, "status": "failed", "message": _mask(str(e))[:200]})
    return results


HS_EXPORT_LEVEL = 4  # 정적 사이트에 싣는 품목 단위 (HS 10단위 그대로 두면 trade.json 이 수백 MB 가 됨)


def aggregate_items_to_hs(conn, level: int = HS_EXPORT_LEVEL) -> int:
    """실제 품목 행(HS 10단위 등)을 HS level 단위로 합친다. 반환: 합친 뒤 품목 행 수.

    금액·중량은 합계(값이 모두 없으면 NULL 유지). 품목명은 공식 HS 4단위 명칭이 없어
    'HS 8542 · 주요: <해당 단위에서 교역액이 가장 큰 세부 품목명>' 형태로 만든다."""
    src = "is_demo = 0 AND hs_code <> '*' AND LENGTH(hs_code) >= ?"
    if not conn.execute("SELECT 1 FROM trade_stats WHERE is_demo = 0 AND hs_code <> '*' "
                        "AND LENGTH(hs_code) > ? LIMIT 1", (level,)).fetchone():
        return 0
    best: dict[str, tuple[float, str]] = {}
    for hs, name, total in conn.execute(
            f"SELECT hs_code, product_name, SUM(COALESCE(export_value,0) + COALESCE(import_value,0)) "
            f"FROM trade_stats WHERE {src} GROUP BY hs_code, product_name", (level,)):
        key, name = hs[:level], (name or "").strip()
        rank = (0 if not name or name.startswith("기타") else 1, total or 0)
        if key not in best or rank > best[key][0]:
            best[key] = (rank, name)
    names = {k: f"HS {k}" + (f" · 주요: {n[:40]}" if n else "") for k, (_, n) in best.items()}
    rows = conn.execute(
        f"SELECT year_month, country_code, MAX(country_name), SUBSTR(hs_code, 1, ?) AS hs, source_api, "
        f"SUM(import_value), SUM(export_value), SUM(import_weight), SUM(export_weight), MAX(collected_at) "
        f"FROM trade_stats WHERE {src} GROUP BY year_month, country_code, hs, source_api", (level, level)).fetchall()
    conn.execute(f"DELETE FROM trade_stats WHERE {src}", (level,))
    conn.executemany(
        "INSERT INTO trade_stats (year_month, country_code, country_name, hs_code, hs_level, product_name, "
        "import_value, export_value, import_weight, export_weight, trade_balance, source_api, is_demo, collected_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)",
        [(ym, cc, cn, hs, level, names[hs], iv, ev, iw, ew, calc.trade_balance(ev, iv), api, at)
         for ym, cc, cn, hs, api, iv, ev, iw, ew, at in rows])
    conn.commit()
    return len(rows)


def load_tariff_csvs(conn) -> list[dict]:
    results = []
    for table in ("korea_import_tariff", "foreign_import_tariff", "market_imports"):
        path = TARIFF_DIR / f"{table}.csv"
        if not path.exists():
            continue
        spec = TABLES[table]
        rows, errors = [], 0
        with open(path, encoding="utf-8-sig", newline="") as fh:
            for r in csv.DictReader(fh):
                if any(not (r.get(c) or "").strip() for c in spec["required"]):
                    errors += 1
                    continue
                row = {c: ((r.get(c) or "").strip() or None) for c in spec["cols"]}
                for c in spec["numeric"]:
                    row[c] = to_number(row[c])
                if table == "foreign_import_tariff" and not row["origin_country"]:
                    row["origin_country"] = "KR"
                row["collected_at"] = _now()
                if spec["demo_col"]:
                    row["is_demo"] = 0
                rows.append(row)
        if rows:
            cols = list(rows[0])
            conn.executemany(
                f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))}) "
                f"ON CONFLICT ({spec['conflict']}) DO UPDATE SET {', '.join(f'{c}=excluded.{c}' for c in cols)}",
                [tuple(r[c] for c in cols) for r in rows])
            conn.commit()
        results.append({"table": table, "rows": len(rows), "errors": errors})
    return results


def export_json(conn, out_dir: Path, build_info: dict) -> None:
    data_dir = out_dir / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    meta = services.meta(conn)
    meta.pop("api_configured", None)
    for key, table in (("trade", "trade_stats"), ("korea_tariff", "korea_import_tariff"),
                       ("foreign_tariff", "foreign_import_tariff")):
        ds = meta["datasets"][key]
        ds["last_collected"] = services._last_collected(conn, table, ds["flag"])
    meta["build"] = build_info
    meta["today_note"] = "관세율 유효 여부는 브라우저의 오늘 날짜 기준으로 판단합니다."

    def dump(name: str, obj) -> None:
        (data_dir / name).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    dump("meta.json", meta)
    flag = meta["datasets"]["trade"]["flag"]
    compact = lambda v: int(v) if isinstance(v, float) and v.is_integer() else v  # noqa: E731 — 123.0 → 123
    rows = [] if flag is None else [[compact(v) for v in r] for r in conn.execute(
        f"SELECT {', '.join(TRADE_COLS)} FROM trade_stats WHERE is_demo = ? ORDER BY id", (flag,))]
    dump("trade.json", {"cols": TRADE_COLS, "rows": rows})
    for key, table in (("korea_tariff", "korea_import_tariff"), ("foreign_tariff", "foreign_import_tariff")):
        f = meta["datasets"][key]["flag"]
        rs = [] if f is None else [dict(r) for r in conn.execute(
            f"SELECT * FROM {table} WHERE is_demo = ? ORDER BY id", (f,))]
        dump(f"{table}.json", rs)
    dump("market_imports.json", [dict(r) for r in conn.execute("SELECT * FROM market_imports ORDER BY id")])


def assert_no_secret(out_dir: Path) -> None:
    key = config.SERVICE_KEY
    if not key:
        return
    for p in out_dir.rglob("*"):
        if p.is_file() and key.encode() in p.read_bytes():
            sys.exit(f"빌드 중단: 출력물에서 서비스키가 발견되었습니다 ({p.relative_to(out_dir)})")


def build(out_dir: Path, months: int, db_path: Path) -> dict:
    if out_dir.exists():
        shutil.rmtree(out_dir)
    shutil.copytree(config.FRONTEND_DIR, out_dir)
    if db_path.exists():
        db_path.unlink()
    conn = connect(db_path)
    init_schema(conn)

    start, end = _default_period(months)
    info = {"generated_at": _now(), "collect_period": {"start": start, "end": end}}
    info["collect"] = collect_trade(conn, start, end)
    info["tariff_csv"] = load_tariff_csvs(conn)
    info["item_rows_hs4"] = aggregate_items_to_hs(conn)
    real = conn.execute("SELECT COUNT(*) FROM trade_stats WHERE is_demo = 0").fetchone()[0]
    if config.DATA_MODE != "real":
        seed_demo(conn)  # 실제 데이터가 있는 데이터셋은 auto 모드에서 실제 데이터가 우선
        # 데모 금액·중량은 정수로 반올림해 JSON 용량을 줄임 (실제 데이터는 변경하지 않음)
        conn.execute(
            "UPDATE trade_stats SET export_value=ROUND(export_value), import_value=ROUND(import_value), "
            "export_weight=ROUND(export_weight), import_weight=ROUND(import_weight) WHERE is_demo = 1")
        conn.execute("UPDATE trade_stats SET trade_balance = export_value - import_value WHERE is_demo = 1")
        conn.commit()
    info["real_trade_rows"] = real

    export_json(conn, out_dir, info)
    (out_dir / "js" / "runtime-config.js").write_text(
        "/* 정적 빌드(GitHub Pages)용 설정 — build_static.py 가 생성 */\n"
        "window.KT_STATIC = { dataPath: \"data/\" };\n", encoding="utf-8")
    (out_dir / ".nojekyll").write_text("", encoding="utf-8")
    conn.close()
    assert_no_secret(out_dir)
    return info


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="_site")
    ap.add_argument("--months", type=int, default=36, help="수집 기간(개월, 전월까지)")
    ap.add_argument("--db", default="data/build.db")
    a = ap.parse_args()
    out = Path(a.out) if Path(a.out).is_absolute() else config.ROOT_DIR / a.out
    db = Path(a.db) if Path(a.db).is_absolute() else config.ROOT_DIR / a.db
    info = build(out, a.months, db)
    print(json.dumps(info, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
