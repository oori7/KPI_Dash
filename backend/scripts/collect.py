"""관세청 무역통계 수집 → SQLite 저장 (UPSERT, 중복 저장 없음).

사용법: python -m backend.scripts.collect --api country --start 202401 --end 202412
        python -m backend.scripts.collect --api item_country --start 202401 --end 202412 [--hs 8542] [--country CN]
field_mapping.json 이 명세대로 채워져 있지 않으면 실행을 거부한다.
"""
import argparse

from ..collectors.base import MappingNotConfirmed
from ..collectors.customs import COLLECTORS
from ..db import session


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", choices=list(COLLECTORS), required=True)
    ap.add_argument("--start", required=True, help="YYYYMM")
    ap.add_argument("--end", required=True, help="YYYYMM")
    ap.add_argument("--country")
    ap.add_argument("--hs")
    a = ap.parse_args()
    collector = COLLECTORS[a.api]()
    with session() as conn:
        try:
            n = collector.collect(conn, a.start, a.end, country=a.country, hs=a.hs)
        except MappingNotConfirmed as e:
            raise SystemExit(str(e))
    print(f"{a.api}: {n}행 저장/갱신")


if __name__ == "__main__":
    main()
