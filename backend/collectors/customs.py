"""관세청 무역통계 수집기 2종.

- CountryTradeCollector     : 국가별 수출입실적 (국가 총액 → hs_code='*')
- ItemCountryTradeCollector : 품목별 국가별 수출입실적 (HS 행)

API 를 추가·교체할 때는 BaseCollector 를 상속한 클래스를 만들고 field_mapping.json 에 항목을 추가한다.
"""
from __future__ import annotations

import sys
from typing import Optional

from .base import BaseCollector, CollectorError, _mask, to_number  # noqa: F401

# 국가별 실적이 아직 없을 때 쓰는 기본 교역 상위국 (2024년 수출입 합계 기준 대략)
FALLBACK_TOP_COUNTRIES = ["CN", "US", "VN", "JP", "HK", "TW", "AU", "SA", "DE", "IN",
                          "SG", "MX", "ID", "MY", "PH", "AE", "QA", "PL", "TH", "RU"]


class CountryTradeCollector(BaseCollector):
    api_key = "customs_country"
    url_setting = "CUSTOMS_COUNTRY_API_URL"


class ItemCountryTradeCollector(BaseCollector):
    api_key = "customs_item_country"
    url_setting = "CUSTOMS_ITEM_COUNTRY_API_URL"
    required_fields = BaseCollector.required_fields + ["hs_code"]
    top_n = 20

    def top_countries(self, conn, start: str, end: str) -> list[str]:
        """국가별 수출입실적(실제 데이터)에서 기간 내 교역액(수출+수입) 상위 국가.
        관세청 품목별 API 는 국가코드나 품목코드 중 하나가 필수라 국가마다 따로 호출한다."""
        rows = conn.execute(
            "SELECT country_code FROM trade_stats "
            "WHERE source_api = 'customs_country' AND is_demo = 0 AND year_month BETWEEN ? AND ? "
            "GROUP BY country_code "
            "ORDER BY SUM(COALESCE(export_value, 0) + COALESCE(import_value, 0)) DESC LIMIT ?",
            (start, end, self.top_n)).fetchall()
        return [r[0] for r in rows] or FALLBACK_TOP_COUNTRIES[: self.top_n]

    def collect(self, conn, start: str, end: str, **kw) -> int:
        if kw.get("country") or kw.get("hs"):
            return super().collect(conn, start, end, **kw)
        self.check_ready()
        total, errors = 0, []
        for cc in self.top_countries(conn, start, end):
            try:
                total += super().collect(conn, start, end, country=cc, **kw)
            except CollectorError as e:
                errors.append(f"{cc}: {e}")
                print(f"[collect:item_country] {cc} 실패: {_mask(str(e))}", file=sys.stderr)
        if errors and total == 0:
            raise CollectorError(f"모든 국가 수집 실패 ({len(errors)}개국) — 첫 오류 {errors[0]}")
        return total

    def normalize(self, raw: dict, collected_at: str) -> Optional[dict]:
        row = super().normalize(raw, collected_at)
        if row is None:
            return None
        fields = self.mapping["response"]["fields"]
        hs = str(raw.get(fields["hs_code"]) or "").strip().replace(".", "")
        if not hs:
            return None
        row["hs_code"] = hs
        row["hs_level"] = len(hs)
        row["product_name"] = raw.get(fields["product_name"]) if fields.get("product_name") else None
        return row


COLLECTORS = {
    "country": CountryTradeCollector,
    "item_country": ItemCountryTradeCollector,
}
