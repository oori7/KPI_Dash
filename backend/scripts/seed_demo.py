"""데모 데이터를 DB에 생성한다 (실제 데이터 행은 유지).

사용법: python -m backend.scripts.seed_demo
"""
from ..db import session
from ..demo_data import seed_demo

if __name__ == "__main__":
    with session() as conn:
        counts = seed_demo(conn)
    print("데모 데이터 생성 완료 (실제 통계 아님):", counts)
