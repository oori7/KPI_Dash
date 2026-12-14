"""관세청 OpenAPI 수집 공통 모듈.

설계 원칙
- 요청 파라미터명·응답 필드명은 코드에 하드코딩하지 않고 field_mapping.json 에서 읽는다.
  (공식 명세 확인 전 필드명을 임의 확정하지 않기 위함)
- 서비스키는 서버 환경변수에서만 읽고, 로그·예외 메시지에 노출하지 않는다.
- 호출 실패 시 재시도(지수 백오프), 타임아웃, 결과코드 검사.
- 값이 없거나 숫자로 변환할 수 없으면 0이 아닌 None 으로 저장한다.
- 저장은 UNIQUE(year_month, country_code, hs_code, source_api) 기준 UPSERT → 중복 저장 방지.
"""
from __future__ import annotations

import json
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator, Optional

import httpx

from .. import config
from ..calculations import shift_month, trade_balance, ym_to_index

MAPPING_PATH = Path(__file__).with_name("field_mapping.json")


class MappingNotConfirmed(RuntimeError):
    """field_mapping.json 의 필수 항목이 비어 있음 (명세 미확인)."""


class CollectorError(RuntimeError):
    pass


def load_mapping(api: str) -> dict:
    return json.loads(MAPPING_PATH.read_text(encoding="utf-8"))[api]


def _mask(text: str) -> str:
    if config.SERVICE_KEY and config.SERVICE_KEY in text:
        text = text.replace(config.SERVICE_KEY, "***")
    return text


def to_number(v: Any) -> Optional[float]:
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip().replace(",", "")
    if s == "" or s.lower() in {"null", "none", "-"}:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def get_path(obj: Any, path: Optional[str]) -> Any:
    """'response.body.items.item' 형태의 경로로 dict/list 를 탐색."""
    if not path:
        return obj
    cur = obj
    for part in path.split("."):
        if isinstance(cur, dict):
            cur = cur.get(part)
        else:
            return None
    return cur


def xml_to_dict(elem: ET.Element) -> Any:
    children = list(elem)
    if not children:
        return elem.text
    out: dict = {}
    for c in children:
        val = xml_to_dict(c)
        if c.tag in out:
            if not isinstance(out[c.tag], list):
                out[c.tag] = [out[c.tag]]
            out[c.tag].append(val)
        else:
            out[c.tag] = val
    return out


class BaseCollector:
    api_key: str = ""          # field_mapping.json 의 키
    url_setting: str = ""      # config 의 URL 속성명
    required_request = ["service_key_param", "period_start_param", "period_end_param", "period_format"]
    required_fields = ["year_month", "country_code", "export_value", "import_value"]

    def __init__(self, client: Optional[httpx.Client] = None):
        self.mapping = load_mapping(self.api_key)
        self.url = getattr(config, self.url_setting)
        self.client = client or httpx.Client(timeout=config.API_TIMEOUT_SECONDS)

    # ── 사전 점검 ──
    def check_ready(self) -> None:
        missing = []
        if not config.SERVICE_KEY:
            missing.append("DATA_GO_KR_SERVICE_KEY (.env 또는 Actions Secret)")
        if not self.url:
            missing.append(f"{self.url_setting} (.env 또는 Actions Variable)")
        req, res = self.mapping["request"], self.mapping["response"]
        missing += [f"request.{k}" for k in self.required_request if not req.get(k)]
        if not res.get("format"):
            missing.append("response.format")
        if not res.get("items_path"):
            missing.append("response.items_path")
        missing += [f"response.fields.{k}" for k in self.required_fields if not res["fields"].get(k)]
        if res.get("value_multiplier_to_usd") is None:
            missing.append("response.value_multiplier_to_usd")
        if missing:
            raise MappingNotConfirmed(
                "API 명세가 확인되지 않아 수집을 중단합니다. 다음 항목을 채워 주세요: " + ", ".join(missing))

    # ── 호출 ──
    def build_params(self, start: str, end: str, page: int, **kw) -> dict:
        req = self.mapping["request"]
        fmt = req["period_format"]  # 예: "%Y%m" — 명세 확인 후 입력
        p = {
            req["service_key_param"]: config.SERVICE_KEY,
            req["period_start_param"]: datetime.strptime(start, "%Y%m").strftime(fmt),
            req["period_end_param"]: datetime.strptime(end, "%Y%m").strftime(fmt),
        }
        if req.get("page_param"):
            p[req["page_param"]] = page
        if req.get("page_size_param") and req.get("page_size"):
            p[req["page_size_param"]] = req["page_size"]
        if req.get("response_type_param") and req.get("response_type_value"):
            p[req["response_type_param"]] = req["response_type_value"]
        p.update(req.get("extra_params") or {})
        for k, v in kw.items():
            if v is not None and req.get(f"{k}_param"):
                p[req[f"{k}_param"]] = v
        return p

    def fetch(self, params: dict) -> Any:
        last = None
        for attempt in range(config.API_MAX_RETRIES):
            try:
                r = self.client.get(self.url, params=params)
                r.raise_for_status()
                return self.parse(r.text)
            except (httpx.HTTPError, ET.ParseError, ValueError) as e:
                last = e
                time.sleep(min(2 ** attempt, 8))
        raise CollectorError(_mask(f"API 호출 실패({config.API_MAX_RETRIES}회 재시도): {last}"))

    def parse(self, text: str) -> Any:
        fmt = (self.mapping["response"].get("format") or "").lower()
        if fmt == "json":
            return json.loads(text)
        if fmt == "xml":
            root = ET.fromstring(text)
            return {root.tag: xml_to_dict(root)}
        raise ValueError("response.format 은 json 또는 xml 이어야 합니다")

    def check_result(self, payload: Any) -> None:
        res = self.mapping["response"]
        if res.get("result_code_path") and res.get("success_codes"):
            code = get_path(payload, res["result_code_path"])
            if str(code) not in {str(c) for c in res["success_codes"]}:
                msg_path = res.get("result_msg_path") or res["result_code_path"].rsplit(".", 1)[0] + ".resultMsg"
                msg = get_path(payload, msg_path)
                detail = f" — {str(msg).strip()}" if msg else ""
                raise CollectorError(_mask(f"API 결과코드 오류: {code}{detail}"))

    def items(self, payload: Any) -> list[dict]:
        items = get_path(payload, self.mapping["response"]["items_path"])
        if items is None:
            return []
        return items if isinstance(items, list) else [items]

    def period_chunks(self, start: str, end: str) -> list[tuple[str, str]]:
        """조회 기간을 request.max_period_months(기본 12) 개월 단위로 나눈다.
        관세청 수출입실적 API 는 한 번에 1년 이내 기간만 조회할 수 있다."""
        size = int(self.mapping["request"].get("max_period_months") or 12)
        chunks, cur = [], start
        while ym_to_index(cur) <= ym_to_index(end):
            stop = shift_month(cur, size - 1)
            if ym_to_index(stop) > ym_to_index(end):
                stop = end
            chunks.append((cur, stop))
            cur = shift_month(stop, 1)
        return chunks

    def iter_pages(self, start: str, end: str, **kw) -> Iterator[list[dict]]:
        res = self.mapping["response"]
        page = 1
        seen = 0
        while True:
            payload = self.fetch(self.build_params(start, end, page, **kw))
            self.check_result(payload)
            batch = self.items(payload)
            yield batch
            seen += len(batch)
            total = to_number(get_path(payload, res.get("total_count_path"))) if res.get("total_count_path") else None
            if not batch or total is None or seen >= total or not self.mapping["request"].get("page_param"):
                break
            page += 1

    # ── 변환 ──
    def normalize(self, raw: dict, collected_at: str) -> Optional[dict]:
        res = self.mapping["response"]
        fields = res["fields"]
        for k, v in (res.get("skip_rows_where") or {}).items():
            if str(raw.get(k)) == str(v):
                return None
        g = lambda k: raw.get(fields[k]) if fields.get(k) else None  # noqa: E731
        vm = float(res["value_multiplier_to_usd"])
        wm = res.get("weight_multiplier_to_kg")
        ym_raw = str(g("year_month") or "").replace("-", "").replace(".", "")[:6]
        if len(ym_raw) != 6 or not ym_raw.isdigit():
            return None
        ev, iv = to_number(g("export_value")), to_number(g("import_value"))
        ew, iw = to_number(g("export_weight")), to_number(g("import_weight"))
        row = {
            "year_month": ym_raw,
            "country_code": (g("country_code") or "").strip().upper(),
            "country_name": g("country_name"),
            "hs_code": "*", "hs_level": 0, "product_name": "전 품목",
            "export_value": ev * vm if ev is not None else None,
            "import_value": iv * vm if iv is not None else None,
            "export_weight": ew * float(wm) if ew is not None and wm is not None else None,
            "import_weight": iw * float(wm) if iw is not None and wm is not None else None,
            "source_api": self.api_key, "is_demo": 0, "collected_at": collected_at,
        }
        row["trade_balance"] = trade_balance(row["export_value"], row["import_value"])
        return row if row["country_code"] else None

    # ── 저장 ──
    def collect(self, conn, start: str, end: str, **kw) -> int:
        self.check_ready()
        started = datetime.now(timezone.utc).isoformat(timespec="seconds")
        log_id = conn.execute(
            "INSERT INTO collection_log (source_api, started_at, status) VALUES (?, ?, 'running')",
            (self.api_key, started)).lastrowid
        conn.commit()
        n = 0
        try:
            for s, e in self.period_chunks(start, end):
                for batch in self.iter_pages(s, e, **kw):
                    rows = [r for r in (self.normalize(x, started) for x in batch) if r]
                    upsert_trade(conn, rows)
                    n += len(rows)
            conn.execute("UPDATE collection_log SET finished_at=?, status='success', row_count=? WHERE id=?",
                         (datetime.now(timezone.utc).isoformat(timespec="seconds"), n, log_id))
            conn.commit()
        except Exception as e:  # 실패 이력 기록 후 재발생
            conn.rollback()
            conn.execute("UPDATE collection_log SET finished_at=?, status='failed', row_count=?, message=? WHERE id=?",
                         (datetime.now(timezone.utc).isoformat(timespec="seconds"), n, _mask(str(e))[:500], log_id))
            conn.commit()
            raise
        return n


TRADE_COLS = ["year_month", "country_code", "country_name", "hs_code", "hs_level", "product_name",
              "import_value", "export_value", "import_weight", "export_weight", "trade_balance",
              "source_api", "is_demo", "collected_at"]


def upsert_trade(conn, rows: list[dict]) -> None:
    if not rows:
        return
    upd = ", ".join(f"{c}=excluded.{c}" for c in TRADE_COLS if c not in
                    ("year_month", "country_code", "hs_code", "source_api"))
    conn.executemany(
        f"INSERT INTO trade_stats ({', '.join(TRADE_COLS)}) VALUES ({', '.join('?' * len(TRADE_COLS))}) "
        f"ON CONFLICT (year_month, country_code, hs_code, source_api) DO UPDATE SET {upd}",
        [tuple(r.get(c) for c in TRADE_COLS) for r in rows])
    conn.commit()
