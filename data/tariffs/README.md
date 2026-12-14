# 관세율 CSV (선택)

공식 출처에서 확인한 관세율을 아래 파일명으로 이 폴더에 두면, GitHub Actions 빌드 때 자동으로 적재되어
해당 관세 페이지가 '실제 데이터'로 표시됩니다. 형식은 `data/templates/`의 같은 이름 파일을 따르세요.

- `korea_import_tariff.csv` — 한국 수입 관세 (출처 예: 관세청 FTA 포털 https://www.customs.go.kr/ftaportalkor/ad/ftaCnvn/AllTariffRate.do , 관세법령정보포털 CLIP https://unipass.customs.go.kr/clip/index.do)
- `foreign_import_tariff.csv` — 해외 수입국의 한국산 관세 (출처 예: WTO TTD https://ttd.wto.org/ , WITS https://wits.worldbank.org/)
- `market_imports.csv` — 해외 시장 전체 수입액 (시장점유율 계산용, 출처 예: UN Comtrade https://comtrade.un.org/)

`source` 열(출처명 또는 URL)은 필수입니다. 빈 값은 0이 아닌 '데이터 없음'으로 처리됩니다.
