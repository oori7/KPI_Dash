"""K-TRADE INSIGHT API 서버 (FastAPI).

실행: uvicorn backend.main:app --reload
- /api/*   : JSON API (DB 조회 + KPI 계산). 외부 API 를 요청마다 호출하지 않는다.
- /        : frontend/ 정적 파일 (HTML/CSS/JS)
서비스키는 서버 환경변수에서만 사용하며 어떤 응답에도 포함하지 않는다.
"""
from __future__ import annotations

import re
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import config, services
from .db import session
from .demo_data import seed_demo

@asynccontextmanager
async def lifespan(_app):
    # DB 가 비어 있으면 화면 확인용 데모 데이터를 생성 (auto 모드에서는 실제 데이터가 있으면 실제 데이터 우선)
    with session() as conn:
        empty = conn.execute("SELECT COUNT(*) FROM trade_stats").fetchone()[0] == 0
        if empty and config.DATA_MODE != "real":
            seed_demo(conn)
    yield


app = FastAPI(title="K-TRADE INSIGHT API", version="1.0.0", lifespan=lifespan)

YM = re.compile(r"^\d{6}$")
HS = re.compile(r"^[0-9]{1,10}$")
CC = re.compile(r"^[A-Za-z]{2}$")


def _filters(start, end, country, hs, q) -> services.Filters:
    for name, v, pat in (("start", start, YM), ("end", end, YM), ("country", country, CC), ("hs", hs, HS)):
        if v and not pat.match(v):
            raise HTTPException(400, f"{name} 형식이 올바르지 않습니다: {v}")
    if start and end and start > end:
        raise HTTPException(400, "시작월이 종료월보다 늦습니다.")
    return services.Filters(start=start or None, end=end or None, country=country or None,
                            hs=hs or None, q=(q or "").strip()[:50] or None)


@app.exception_handler(Exception)
async def _unhandled(_, exc: Exception):
    return JSONResponse(status_code=500, content={"detail": "서버 오류가 발생했습니다.", "type": type(exc).__name__})


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/meta")
def meta():
    with session() as conn:
        return services.meta(conn)


@app.get("/api/overview")
def overview(start: Optional[str] = None, end: Optional[str] = None, country: Optional[str] = None,
             hs: Optional[str] = None, q: Optional[str] = None):
    with session() as conn:
        return services.overview(conn, _filters(start, end, country, hs, q))


@app.get("/api/trade/{flow}")
def trade(flow: str, start: Optional[str] = None, end: Optional[str] = None, country: Optional[str] = None,
          hs: Optional[str] = None, q: Optional[str] = None):
    if flow not in ("import", "export"):
        raise HTTPException(404, "flow 는 import 또는 export")
    with session() as conn:
        return services.trade_analysis(conn, flow, _filters(start, end, country, hs, q))


@app.get("/api/tariff/korea")
def tariff_korea(hs: Optional[str] = None, origin: Optional[str] = None, q: Optional[str] = None):
    _filters(None, None, origin, hs, q)
    with session() as conn:
        return services.korea_tariff(conn, hs or None, origin or None, (q or "").strip() or None)


@app.post("/api/tariff/korea/simulate")
def tariff_korea_simulate(payload: dict = Body(...)):
    try:
        return services.korea_simulate(payload)
    except (KeyError, TypeError, ValueError) as e:
        raise HTTPException(400, f"입력값 오류: {e}")


@app.get("/api/tariff/foreign")
def tariff_foreign(importer: Optional[str] = None, hs: Optional[str] = None, q: Optional[str] = None):
    _filters(None, None, importer, hs, q)
    with session() as conn:
        return services.foreign_tariff(conn, importer or None, hs or None, (q or "").strip() or None)


@app.post("/api/tariff/foreign/benefit")
def tariff_foreign_benefit(payload: dict = Body(...)):
    try:
        with session() as conn:
            return services.foreign_benefit(conn, payload)
    except (KeyError, TypeError, ValueError) as e:
        raise HTTPException(400, f"입력값 오류: {e}")


# 정적 프론트엔드 (API 라우트 뒤에 마운트)
app.mount("/", StaticFiles(directory=config.FRONTEND_DIR, html=True), name="frontend")
