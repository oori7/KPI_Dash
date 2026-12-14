"""관세청 무역통계 수집기 2종.

- CountryTradeCollector     : 국가별 수출입실적 (국가 총액 → hs_code='*')
- ItemCountryTradeCollector : 품목별 국가별 수출입실적 (HS 행)

API 를 추가·교체할 때는 BaseCollector 를 상속한 클래스를 만들고 field_mapping.json 에 항목을 추가한다.
"""
from __future__ import annotations

from typing import Optional

from .base import BaseCollector, to_number  # noqa: F401


class CountryTradeCollector(BaseCollector):
    api_key = "customs_country"
    url_setting = "CUSTOMS_COUNTRY_API_URL"


class ItemCountryTradeCollector(BaseCollector):
    api_key = "customs_item_country"
    url_setting = "CUSTOMS_ITEM_COUNTRY_API_URL"
    required_fields = BaseCollector.required_fields + ["hs_code"]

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
