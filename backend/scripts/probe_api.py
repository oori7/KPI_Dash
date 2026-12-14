"""API 명세 확인용 원본 응답 저장 도구.

필드 매핑이 확정되지 않은 상태에서 실제 응답 구조를 확인하기 위해, 지정한 파라미터로 1회 호출하고
원본 응답을 data/raw/ 에 저장한다. 서비스키는 .env 에서 읽어 자동으로 붙이며 파일·출력에 남기지 않는다.

사용법 (파라미터명은 data.go.kr 상세기능 명세의 요청변수를 그대로 입력):
  python -m backend.scripts.probe_api --api country --key-param serviceKey --params "요청변수1=값1" "요청변수2=값2"
"""
import argparse
from datetime import datetime

import httpx

from .. import config


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", choices=["country", "item_country"], required=True)
    ap.add_argument("--key-param", required=True, help="명세상 서비스키 요청변수명")
    ap.add_argument("--params", nargs="*", default=[], help="key=value 형식")
    a = ap.parse_args()
    url = config.CUSTOMS_COUNTRY_API_URL if a.api == "country" else config.CUSTOMS_ITEM_COUNTRY_API_URL
    if not url or not config.SERVICE_KEY:
        raise SystemExit(".env 에 DATA_GO_KR_SERVICE_KEY 와 요청 주소(CUSTOMS_*_API_URL)를 입력하세요.")
    params = dict(p.split("=", 1) for p in a.params)
    params[a.key_param] = config.SERVICE_KEY
    r = httpx.get(url, params=params, timeout=config.API_TIMEOUT_SECONDS)
    body = r.text.replace(config.SERVICE_KEY, "***")
    config.RAW_DIR.mkdir(parents=True, exist_ok=True)
    out = config.RAW_DIR / f"{a.api}_{datetime.now():%Y%m%d_%H%M%S}.txt"
    out.write_text(f"HTTP {r.status_code}\nContent-Type: {r.headers.get('content-type')}\n\n{body}", encoding="utf-8")
    print(f"HTTP {r.status_code} — 원본 응답 저장: {out}")
    print(body[:1500])


if __name__ == "__main__":
    main()
