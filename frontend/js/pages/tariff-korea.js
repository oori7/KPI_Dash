/* ④ 한국 수입 관세 (해외 → 한국) + 관세율 변경 시뮬레이션 */
(async function () {
  "use strict";
  const { el } = KT;
  const content = KT.shell({ page: "tariff-korea", title: "한국 수입 관세", subtitle: "Korea Import Tariff · 해외에서 한국으로 수입되는 제품에 적용되는 관세율을 분석합니다" });

  const filtersEl = el("div", { class: "filters" });
  const kpiEl = el("div", { class: "grid kpis" });
  const body = el("div", {});
  const simEl = el("div", {});
  const infoEl = el("div", {});
  content.append(filtersEl,
    el("div", { class: "notice", text: "관세청 무역통계 API는 관세율·실제 징수액을 제공하지 않습니다. 관세율은 관세청 FTA 포털·관세법령정보포털(CLIP) 등에서 확인한 값을 별도로 적재해 사용합니다." }),
    kpiEl, body, simEl, infoEl);

  let base, meta;
  try {
    [meta, base] = await Promise.all([KT.api("/api/meta"), KT.api("/api/tariff/korea")]);
  } catch (e) { content.replaceChildren(KT.errorBox(e.message)); return; }
  KT.setMode(meta.datasets.korea_tariff, "한국 수입 관세", "공식 출처에서 확인한 관세율을 CSV로 적재하면 실제 데이터로 자동 전환됩니다.");
  if (base.empty) { kpiEl.replaceChildren(KT.emptyBox("관세율 데이터가 없습니다. data/templates/korea_import_tariff.csv 형식으로 적재하세요.")); KT.dataInfo(infoEl, base.data_info); return; }

  const ch = { origins: el("div", { class: "chart tall" }), agreements: el("div", { class: "chart tall" }), sim: el("div", { class: "chart" }) };
  const metas = {};
  const card = (title, key, node, cls, tools) => {
    const c = KT.card({ title, body: node, cls, tools });
    metas[key] = el("div", { class: "card-meta" });
    c.querySelector(".card-head > div").append(metas[key]);
    return c;
  };
  const tblMain = el("div", {}), tblMajor = el("div", {});
  body.append(
    el("div", { class: "grid g2" },
      card("원산국별 평균 관세율 비교", "origins", ch.origins),
      card("FTA 협정별 평균 세율 비교", "agreements", ch.agreements)),
    el("div", { class: "grid" }, card("주요 수입 품목의 기본 관세율", "major", tblMajor)),
    el("div", { class: "grid" }, card("HS Code별 관세율 조회", "main", tblMain)),
  );

  const tMain = new KT.DataTable(tblMain, {
    columns: [
      { key: "hs_code", label: "HS", type: "text" }, { key: "product_name", label: "품목명", type: "text" },
      { key: "origin_country_name", label: "원산국", type: "text" },
      { key: "base_tariff_rate", label: "기본세율", type: "rate" }, { key: "fta_tariff_rate", label: "FTA 협정세율", type: "rate" },
      { key: "applied_tariff_rate", label: "적용세율", type: "rate" }, { key: "gap", label: "차이(기본−협정)", type: "pp" },
      { key: "tariff_type", label: "적용 구분", type: "text" }, { key: "agreement_name", label: "협정", type: "text" },
      { key: "effective_date", label: "적용 시작일", type: "text" }, { key: "source", label: "출처", type: "text" },
    ], rows: [], filename: "korea_import_tariff", sortKey: "hs_code", sortDir: "asc",
    source: "관세율 데이터 (FTA 포털·CLIP 확인값 적재)", emptyText: "조건에 맞는 관세율이 없습니다.",
  });
  const tMajor = new KT.DataTable(tblMajor, {
    columns: [
      { key: "hs", label: "HS", type: "text" }, { key: "name", label: "품목명", type: "text" },
      { key: "import_value", label: "수입액(최근 12개월)", type: "usd" }, { key: "base_tariff_rate", label: "기본세율", type: "rate" },
    ], rows: [], pageSize: 10, filename: "major_import_items_tariff", sortKey: "import_value",
    source: "수입액: 관세청 품목별 국가별 수출입실적 / 세율: 관세율 데이터",
  });

  const originOpts = [{ value: "", label: "전체 원산국" }].concat(base.origins.map((o) => ({ value: o.code, label: `${o.name} (${o.code})` })));
  const SORTS = [
    { value: "hs_code_asc", label: "HS 순" }, { value: "base_tariff_rate_desc", label: "기본세율 높은 순" },
    { value: "applied_tariff_rate_desc", label: "적용세율 높은 순" }, { value: "gap_desc", label: "세율 차이 큰 순" },
  ];
  KT.filterBar(filtersEl, [
    { key: "origin", label: "원산국", type: "select", options: originOpts },
    { key: "hs", label: "HS Code", type: "text", placeholder: "예: 0202", pattern: true },
    { key: "q", label: "품목명", type: "text", placeholder: "예: 쇠고기", wide: true },
    { key: "sort", label: "정렬", type: "select", options: SORTS, default: "hs_code_asc" },
  ], load, "기준: 조회일 현재 유효한 세율(적용 시작일 ≤ 오늘 ≤ 종료일). 관세율 단위 %.");

  async function load(f) {
    Object.values(ch).forEach(KT.chartLoading);
    let d;
    const { sort, ...q } = f;
    try { d = await KT.api("/api/tariff/korea", q); } catch (e) { kpiEl.replaceChildren(KT.errorBox(e.message)); return; }
    const demo = d.data_info.is_demo;
    const k = d.kpis;
    const scope = f.origin ? `원산국 ${(base.origins.find((o) => o.code === f.origin) || {}).name || f.origin}` : "전체 원산국";

    kpiEl.replaceChildren(
      KT.kpi({ label: "분석 대상 품목 수", kind: "num", value: k.item_count, unit: "개 품목", demo,
        deltaText: `세율 행 ${KT.num(k.row_count)}건`, deltaClass: "flat", basis: `${scope} · HS 기준` }),
      KT.kpi({ label: "평균 기본 관세율", kind: "pct", value: k.avg_base_rate, demo,
        deltaText: "품목 단순평균", deltaClass: "flat", basis: "필터 범위 내 HS별 기본세율 평균",
        tip: "주요 수입 품목별 기본세율은 아래 '주요 수입 품목의 기본 관세율' 표에서 확인하세요." }),
      KT.kpi({ label: "FTA 협정세율 적용 비율", kind: "pct", value: k.fta_ratio, demo,
        deltaText: `${KT.num(k.fta_rows)} / ${KT.num(k.row_count)}건 협정세율 보유`, deltaClass: "flat", basis: scope,
        tip: "협정세율이 존재하는 품목·원산국 조합의 비율. 실제 적용은 원산지 요건 충족 시에만 가능합니다." }),
      KT.kpi({ label: "기본세율 − 협정세율 평균 차이", kind: "num", value: k.avg_gap, digits: 1, unit: "%p", demo,
        deltaText: "협정세율 보유 행 기준", deltaClass: "flat", basis: "관세율 차이 = 기본 관세율 − FTA 협정세율" }),
    );

    metas.origins.textContent = "단위: % · 필터 범위 품목 평균 · 기본세율 vs 실제 적용세율";
    const og = d.origins;
    KT.renderOrEmpty(ch.origins, og, () => KT.groupBarH(ch.origins, {
      categories: og.map((o) => o.name), demo, axisName: "%", axisFmt: (v) => KT.num(v, 0), valueFmt: (v) => KT.pct(v),
      series: [
        { name: "평균 기본세율", color: "#9aa3af", data: og.map((o) => o.avg_base) },
        { name: "평균 적용세율", color: KT.colors.export, data: og.map((o) => o.avg_applied) },
      ],
    }));
    metas.agreements.textContent = "단위: % · 협정세율이 있는 품목 기준 평균";
    const ag = d.agreements;
    KT.renderOrEmpty(ch.agreements, ag, () => KT.groupBarH(ch.agreements, {
      categories: ag.map((a) => a.agreement), demo, axisName: "%", axisFmt: (v) => KT.num(v, 0), valueFmt: (v) => KT.pct(v),
      series: [
        { name: "평균 기본세율", color: "#9aa3af", data: ag.map((a) => a.avg_base) },
        { name: "평균 협정세율", color: KT.colors.third, data: ag.map((a) => a.avg_fta) },
      ],
    }));

    const mp = d.major_items_period;
    metas.major.textContent = mp ? `수입액 기간: ${KT.period(mp)}${mp.is_demo ? " (데모)" : ""} · 수입액 상위 10개 품목` : "무역 데이터 없음";
    tMajor.o.demo = demo || (mp && mp.is_demo); tMajor.build(); tMajor.setRows(d.major_items);

    const [sk, sd] = splitSort(sort || "hs_code_asc");
    tMain.o.demo = demo; tMain.sortKey = sk; tMain.sortDir = sd; tMain.build(); tMain.setRows(d.rows);
    metas.main.textContent = `${scope} · 단위 % · 적용세율 = 협정세율이 기본세율보다 낮으면 협정세율, 아니면 기본세율`;
    KT.dataInfo(infoEl, Object.assign({}, d.data_info, { title: "데이터 정보 — 관세율" }));
  }

  // ── 관세율 변경 시뮬레이션 ─────────────────────────────────
  const allRows = base.rows;
  const hsList = [...new Map(allRows.map((r) => [r.hs_code, r.product_name])).entries()].sort();
  const iHs = el("select", { id: "s-hs" }, ...hsList.map(([h, n]) => el("option", { value: h, text: `${h} ${n}` })));
  const iOrigin = el("select", { id: "s-origin" }, ...base.origins.map((o) => el("option", { value: o.code, text: o.name })));
  const iValue = el("input", { id: "s-value", type: "number", min: "0", step: "any", value: "100000000" });
  const iCur = el("select", { id: "s-cur" }, el("option", { value: "KRW", text: "원(KRW)" }), el("option", { value: "USD", text: "달러(USD)" }));
  const iRate = el("input", { id: "s-rate", type: "number", min: "0", step: "0.1" });
  const iNew = el("input", { id: "s-new", type: "number", min: "0", step: "0.1" });
  const iVol = el("input", { id: "s-vol", type: "number", step: "0.1", value: "0" });
  const rateInfo = el("div", { class: "filter-note" });
  const results = el("div", {});
  const scenTbl = el("div", {}), sensTbl = el("div", {});
  const f = (label, input, id) => el("div", { class: "field" }, el("label", { for: id, text: label }), input);

  function fillRate() {
    const r = allRows.find((x) => x.hs_code === iHs.value && x.origin_country === iOrigin.value);
    if (r) {
      iRate.value = r.applied_tariff_rate ?? "";
      if (!iNew.value) iNew.value = r.applied_tariff_rate ?? "";
      rateInfo.textContent = `조회된 세율 — 기본 ${KT.pct(r.base_tariff_rate)}, FTA 협정 ${r.fta_tariff_rate === null ? "없음" : KT.pct(r.fta_tariff_rate)}` +
        `${r.agreement_name ? ` (${r.agreement_name})` : ""}, 적용 ${KT.pct(r.applied_tariff_rate)} · 기준일 ${r.effective_date}${r.is_demo ? " · 데모 세율" : ""}`;
    } else {
      rateInfo.textContent = "선택한 품목·원산국 조합의 세율 데이터가 없습니다. 현재 적용 관세율을 직접 입력하세요.";
    }
  }
  iHs.addEventListener("change", () => { iNew.value = ""; fillRate(); simulate(); });
  iOrigin.addEventListener("change", () => { iNew.value = ""; fillRate(); simulate(); });
  [iValue, iRate, iNew, iVol, iCur].forEach((i) => i.addEventListener("change", simulate));

  const money = (v) => (KT.isNA(v) ? KT.NA : `${KT.num(v, 0)} ${iCur.value === "KRW" ? "원" : "달러"}`);
  const signedMoney = (v) => (KT.isNA(v) ? KT.NA : `${v > 0 ? "+" : ""}${money(v)}`);

  async function simulate() {
    if (iValue.value === "" || iRate.value === "") return;
    let r;
    try {
      r = await KT.api("/api/tariff/korea/simulate", null, { method: "POST", body: {
        taxable_value: +iValue.value, current_rate: +iRate.value, new_rate: iNew.value === "" ? null : +iNew.value,
        volume_change_per_pp: +iVol.value || 0 } });
    } catch (e) { results.replaceChildren(KT.errorBox(e.message)); return; }
    const res = (label, v, cls) => el("div", { class: "result" }, el("div", { class: "r-label", text: label }), el("div", { class: `r-value ${cls || ""}`, text: v }));
    results.replaceChildren(
      el("div", { class: "result-grid" },
        res("기존 예상 관세액", money(r.current_duty)),
        res("변경 후 예상 관세액", money(r.new_duty)),
        res("예상 관세수입 증감액", signedMoney(r.change), KT.dirClass(r.change)),
        res("세율 효과만 (수입량 불변)", signedMoney(r.change_static), KT.dirClass(r.change_static))),
      el("div", { class: "filter-note", text: `계산식: 예상 관세액 = 과세가격 × 적용 관세율 · 증감액 = 과세가격 × (변경 관세율 − 기존 관세율). ${r.note}` }));
    const sc = r.scenarios;
    KT.columnChart(ch.sim, {
      categories: sc.map((s) => `${s.label}\n(${KT.num(s.rate, 1)}%)`), values: sc.map((s) => s.duty),
      fmt: (v) => KT.num(v, 0), axisName: iCur.value === "KRW" ? "원" : "달러",
      colors: sc.map((s) => (s.delta_pp === 0 ? "#9aa3af" : s.label === "사용자 지정" ? KT.colors.import : KT.colors.export)),
      refValue: r.current_duty, refLabel: "현재 관세액",
    });
    new KT.DataTable(scenTbl, {
      columns: [
        { key: "label", label: "시나리오", type: "text" }, { key: "rate", label: "관세율", type: "rate" },
        { key: "delta_pp", label: "변화", type: "pp" }, { key: "taxable_value", label: "과세가격(수입량 가정 반영)", type: "num" },
        { key: "duty", label: "예상 관세액", type: "num" }, { key: "change_vs_current", label: "현재 대비 증감", type: "num" },
      ], rows: sc, pageSize: 10, filename: "tariff_simulation", source: "시뮬레이션 추정치 (실제 징수액 아님)",
    });
    const sensRows = r.sensitivity.map((s) => {
      const row = { assumption: `${s.volume_change_per_pp > 0 ? "+" : ""}${s.volume_change_per_pp}% / 1%p` };
      s.scenarios.forEach((x) => (row[x.label] = x.change_vs_current));
      return row;
    });
    new KT.DataTable(sensTbl, {
      columns: [{ key: "assumption", label: "수입량 변화 가정", type: "text", sortable: false }]
        .concat(sc.map((s) => ({ key: s.label, label: `${s.label} 증감`, type: "num" }))),
      rows: sensRows, pageSize: 10, filename: "tariff_sensitivity", source: "시뮬레이션 추정치 (실제 징수액 아님)",
    });
  }

  simEl.append(
    el("h2", { class: "section-title", text: "관세율 변경 시뮬레이션" }),
    KT.card({
      title: "예상 관세수입 효과 시뮬레이션",
      tools: el("span", { class: "badge est", text: "추정치 · 실제 징수액 아님" }),
      body: el("div", {},
        el("div", { class: "form-grid" },
          f("HS Code / 품목", iHs, "s-hs"), f("원산국", iOrigin, "s-origin"),
          f("과세가격", iValue, "s-value"), f("통화", iCur, "s-cur"),
          f("현재 적용 관세율 (%)", iRate, "s-rate"), f("변경할 관세율 (%)", iNew, "s-new"),
          f("관세율 1%p 변화당 수입량 변화율 (%)", iVol, "s-vol"),
          el("div", { class: "field" }, el("button", { class: "btn primary", type: "button", text: "계산", onclick: simulate }))),
        rateInfo, results,
        el("div", { class: "grid g2", style: "margin-top:8px" },
          el("div", {}, el("h3", { class: "card-title", style: "font-size:15px", text: "시나리오별 예상 관세액" }),
            el("div", { class: "card-meta", text: "현재 / +1%p / +3%p / +5%p / 사용자 지정 · 단위: 입력 통화" }), ch.sim),
          el("div", {}, el("h3", { class: "card-title", style: "font-size:15px", text: "시나리오 비교표" }), scenTbl)),
        el("h3", { class: "card-title", style: "font-size:15px;margin-top:8px", text: "민감도 분석 — 수입량 변화 가정별 관세수입 증감" }),
        el("div", { class: "card-meta", text: "관세율 1%p 인상 시 수입량(과세가격)이 해당 비율만큼 변한다고 가정. 단위: 입력 통화" }), sensTbl),
    }),
    el("div", { class: "notice warn", style: "margin-top:16px", text: "실제 관세 징수액 데이터는 연동되어 있지 않습니다. 위 결과는 입력값에 따른 시뮬레이션 추정치이며, 실제 징수액과 다를 수 있습니다." }),
  );
  fillRate();
  simulate();

  function splitSort(s) { const i = s.lastIndexOf("_"); return [s.slice(0, i), s.slice(i + 1)]; }
})();
