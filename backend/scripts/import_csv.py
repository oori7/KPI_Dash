"""관세율·해외 시장 수입액 CSV 적재 (UPSERT).

관세청 무역통계 API 는 관세율을 제공하지 않으므로, 관세율은 공식 출처에서 확인한 값을 CSV 로 적재한다.
템플릿: data/templates/*.csv  (source 열에 출처명/URL 필수)

사용법: python -m backend.scripts.import_csv --table korea_import_tariff --file 경로.csv
"""
import argparse
import csv
from datetime import datetime, timezone

from ..collectors.base import to_number
from ..db import session

TABLES = {
    "korea_import_tariff": {
        "cols": ["hs_code", "product_name", "origin_country", "origin_country_name", "base_tariff_rate",
                 "fta_tariff_rate", "applied_tariff_rate", "tariff_type", "agreement_name", "effective_date",
                 "end_date", "source"],
        "numeric": ["base_tariff_rate", "fta_tariff_rate", "applied_tariff_rate"],
        "required": ["hs_code", "origin_country", "effective_date", "source"],
        "conflict": "hs_code, origin_country, effective_date, source",
        "demo_col": True,
    },
    "foreign_import_tariff": {
        "cols": ["importing_country", "importing_country_name", "origin_country", "hs_code", "product_name",
                 "base_tariff_rate", "fta_tariff_rate", "applied_tariff_rate", "agreement_name",
                 "effective_date", "end_date", "source"],
        "numeric": ["base_tariff_rate", "fta_tariff_rate", "applied_tariff_rate"],
        "required": ["importing_country", "hs_code", "effective_date", "source"],
        "conflict": "importing_country, origin_country, hs_code, effective_date, source",
        "demo_col": True,
    },
    "market_imports": {
        "cols": ["importing_country", "hs_code", "year", "total_import_value", "source"],
        "numeric": ["total_import_value"],
        "required": ["importing_country", "hs_code", "year", "total_import_value", "source"],
        "conflict": "importing_country, hs_code, year, source",
        "demo_col": False,
    },
}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--table", choices=list(TABLES), required=True)
    ap.add_argument("--file", required=True)
    a = ap.parse_args()
    spec = TABLES[a.table]
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    rows, errors = [], []
    with open(a.file, encoding="utf-8-sig", newline="") as fh:
        for i, r in enumerate(csv.DictReader(fh), start=2):
            miss = [c for c in spec["required"] if not (r.get(c) or "").strip()]
            if miss:
                errors.append(f"{i}행: 필수값 없음 {miss}")
                continue
            row = {c: ((r.get(c) or "").strip() or None) for c in spec["cols"]}
            for c in spec["numeric"]:
                row[c] = to_number(row[c])  # 빈 값은 NULL (0으로 대체하지 않음)
            if a.table == "foreign_import_tariff" and not row["origin_country"]:
                row["origin_country"] = "KR"
            row["collected_at"] = now
            if spec["demo_col"]:
                row["is_demo"] = 0
            rows.append(row)
    if errors:
        print("\n".join(errors))
    if not rows:
        raise SystemExit("적재할 행이 없습니다.")
    cols = list(rows[0].keys())
    upd = ", ".join(f"{c}=excluded.{c}" for c in cols)
    with session() as conn:
        conn.executemany(
            f"INSERT INTO {a.table} ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))}) "
            f"ON CONFLICT ({spec['conflict']}) DO UPDATE SET {upd}",
            [tuple(r[c] for c in cols) for r in rows])
        conn.commit()
    print(f"{a.table}: {len(rows)}행 적재/갱신, 오류 {len(errors)}행")


if __name__ == "__main__":
    main()
