/* ⑤ 해외 수입 관세 (한국 → 해외, 수입국이 한국산에 적용하는 관세) */
(async function () {
  "use strict";
  const { el } = KT;
  const content = KT.shell({ page: "tariff-export", title: "해외 수입 관세", subtitle: "Export Tariff · 한국산 제품에 대해 수입국이 적용하는 관세율과 FTA 혜택을 분석합니다" });

  const filtersEl = el("div", { class: "filters" });
  const kpiEl = el("div", { class: "grid kpis" });
  const body = el("div", {});
  const calcEl = el("div", {});
  const infoEl = el("div", {});
  content.append(filtersEl,
    el("div", { class: "notice warn", text: "FTA 협정세율이 실제 적용되려면 협정별 원산지 결정기준 충족, 원산지증명서 등 증빙서류, 직접운송 등 요건을 충족해야 합니다. 협정세율이 있다고 해서 자동으로 적용되지 않습니다." }),
    kpiEl, body, calcEl, infoEl);

  let base, meta;
  try { [meta, base] = await Promise.all([KT.api("/api/meta"), KT.api("/api/tariff/foreign")]); }
  catch (e) { content.replaceChildren(KT.errorBox(e.message)); return; }
  KT.setMode(meta.datasets.foreign_tariff, "해외 수입 관세", "공식 출처(WTO·WITS·FTA 포털)에서 확인한 관세율을 CSV로 적재하면 실제 데이터로 자동 전환됩니다.");
  if (base.empty) { kpiEl.replaceChildren(KT.emptyBox("해외 관세율 데이터가 없습니다. data/templates/foreign_import_tariff.csv 형식으로 적재하세요.")); KT.dataInfo(infoEl, base.data_info); return; }

  const ch = { barrier: el("div", { class: "chart tall" }), heat: el("div", { class: "chart tall" }), benefit: el("div", { class: "chart tall" }) };
  const metas = {};
  const card = (title, key, node, cls, tools) => {
    const c = KT.card({ title, body: node, cls, tools });
    metas[key] = el("div", { class: "card-meta" });
    c.querySelector(".card-head > div").append(metas[key]);
    return c;
  };
  const tbl = el("div", {}), tblImp = el("div", {});
  body.append(
    el("div", { class: "grid g2" },
      card("수입국별 관세 장벽 비교", "barrier", ch.barrier),
      card("FTA 관세 혜택 (평균 세율 차이) 상위 품목", "benefit", ch.benefit)),
    el("div", { class: "grid" }, card("수입국 × HS 적용 관세율 히트맵", "heat", ch.heat)),
    el("div", { class: "grid" }, card("수입국별 요약", "imp", tblImp)),
    el("div", { class: "grid" }, card("국가별·품목별 관세율 비교표", "tbl", tbl)),
  );

  const tMain = new KT.DataTable(tbl, {
    columns: [
      { key: "importing_country_name", label: "수입국", type: "text" }, { key: "hs_code", label: "HS", type: "text" },
      { key: "product_name", label: "품목명", type: "text" },
      { key: "base_tariff_rate", label: "기본세율(MFN)", type: "rate" }, { key: "fta_tariff_rate", label: "한국산 FTA 협정세율", type: "rate" },
      { key: "applied_tariff_rate", label: "적용세율", type: "rate" }, { key: "gap", label: "차이(기본−협정)", type: "pp" },
      { key: "agreement_name", label: "협정", type: "text" },
      { key: "korea_export", label: "한국 수출액(12개월)", type: "usd" }, { key: "est_saving", label: "관세 절감 추정액", type: "usd" },
      { key: "effective_date", label: "적용 시작일", type: "text" }, { key: "source", label: "출처", type: "text" },
    ], rows: [], filename: "foreign_import_tariff", sortKey: "gap", source: "해외 관세율 데이터 (WTO TTD·WITS·FTA 포털 확인값 적재)",
  });
  const tImp = new KT.DataTable(tblImp, {
    columns: [
      { key: "name", label: "수입국", type: "text" }, { key: "items", label: "HS 수", type: "num" },
      { key: "avg_base", label: "평균 기본세율", type: "rate" }, { key: "avg_fta", label: "평균 협정세율", type: "rate" },
      { key: "avg_applied", label: "평균 적용세율", type: "rate" }, { key: "fta_items", label: "협정세율 보유 HS", type: "num" },
      { key: "agreements", label: "협정", type: "text", render: (r) => (r.agreements.length ? r.agreements.join(", ") : "협정세율 없음"), csvValue: (r) => r.agreements.join("; ") },
    ], rows: [], pageSize: 12, filename: "foreign_tariff_by_importer", sortKey: "avg_applied",
  });

  const impOpts = [{ value: "", label: "전체 수입국" }].concat(base.importers.map((i) => ({ value: i.code, label: `${i.name} (${i.code})` })));
  const SORTS = [
    { value: "gap_desc", label: "세율 차이 큰 순" }, { value: "applied_tariff_rate_desc", label: "적용세율 높은 순" },
    { value: "base_tariff_rate_desc", label: "기본세율 높은 순" }, { value: "est_saving_desc", label: "절감 추정액 큰 순" },
  ];
  KT.filterBar(filtersEl, [
    { key: "importer", label: "수입국", type: "select", options: impOpts },
    { key: "hs", label: "HS Code", type: "text", placeholder: "예: 8703", pattern: true },
    { key: "q", label: "품목명", type: "text", placeholder: "예: 자동차", wide: true },
    { key: "sort", label: "정렬", type: "select", options: SORTS, default: "gap_desc" },
  ], load, "기준: 조회일 현재 유효한 세율. 수입국별 HS 세분류 체계가 달라 HS 6단위 이상 수준에서 비교해야 합니다.");

  async function load(f) {
    Object.values(ch).forEach(KT.chartLoading);
    let d;
    const { sort, ...q } = f;
    try { d = await KT.api("/api/tariff/foreign", q); } catch (e) { kpiEl.replaceChildren(KT.errorBox(e.message)); return; }
    const demo = d.data_info.is_demo;
    const k = d.kpis;
    const ep = k.export_period;

    kpiEl.replaceChildren(
      KT.kpi({ label: "분석 대상 수입국 수", kind: "num", value: k.importer_count, unit: "개국", demo, basis: "한국산(원산지 KR) 기준" }),
      KT.kpi({ label: "분석 대상 HS Code 수", kind: "num", value: k.hs_count, unit: "개", demo, basis: "수입국 HS 체계 기준" }),
      KT.kpi({ label: "FTA 협정세율 적용 가능 품목", kind: "num", value: k.fta_possible, unit: "건", demo,
        deltaText: `전체의 ${KT.pct(k.fta_possible_ratio)}`, deltaClass: "flat", basis: "협정세율 < 기본세율인 수입국·HS 조합",
        tip: "원산지 요건 충족 시 협정세율 적용이 가능한 조합 수" }),
      KT.kpi({ label: "관세 절감 가능성", kind: "usd", value: k.est_saving_total, demo,
        deltaText: `평균 세율 차이 ${KT.pp(k.avg_gap)}`, deltaClass: "flat",
        basis: ep ? `한국 수출액(${KT.period(ep)}) × (기본 − 협정) 추정` : "수출액 데이터 없음",
        tip: "관세 절감 추정액 = 과세가격 × (기본 관세율 − FTA 협정세율). 과세가격 대신 한국 수출액(통관 기준)을 사용한 근사치이며 수입국 과세가격 기준(CIF/FOB)에 따라 달라집니다." }),
    );

    const imps = d.importers;
    metas.barrier.textContent = "단위: % · 수입국별 HS 단순평균 · 기본세율(MFN) vs 한국산 적용세율";
    KT.renderOrEmpty(ch.barrier, imps, () => KT.groupBarH(ch.barrier, {
      categories: imps.map((i) => i.name), demo, axisName: "%", axisFmt: (v) => KT.num(v, 0), valueFmt: (v) => KT.pct(v),
      series: [
        { name: "평균 기본세율", color: "#9aa3af", data: imps.map((i) => i.avg_base) },
        { name: "한국산 평균 적용세율", color: KT.colors.export, data: imps.map((i) => i.avg_applied) },
      ],
    }));

    // 품목별 평균 세율 차이
    const byHs = {};
    d.rows.forEach((r) => {
      if (r.gap === null) return;
      const b = (byHs[r.hs_code] = byHs[r.hs_code] || { name: r.product_name, hs: r.hs_code, gaps: [] });
      b.gaps.push(r.gap);
    });
    const ben = KT.sortBy(Object.values(byHs).map((b) => ({ ...b, value: b.gaps.reduce((a, x) => a + x, 0) / b.gaps.length, n: b.gaps.length })), "value", "desc").slice(0, 12);
    metas.benefit.textContent = "단위: %p · 협정세율 보유 수입국 기준 평균 (기본 − 협정)";
    KT.renderOrEmpty(ch.benefit, ben, () => KT.groupBarH(ch.benefit, {
      categories: ben.map((b) => b.name), demo, axisName: "%p", axisFmt: (v) => KT.num(v, 0), valueFmt: (v) => KT.pp(v),
      series: [{ name: "평균 세율 차이", color: KT.colors.third, data: ben.map((b) => b.value) }],
    }));

    const m = d.matrix;
    metas.heat.textContent = "셀 값: 한국산 적용 관세율(%) · 빈 칸 = 데이터 없음";
    const hData = [];
    m.importers.forEach((c, yi) => m.items.forEach((it, xi) => {
      const cell = m.cells.find((x) => x.code === c.code && x.hs === it.hs);
      hData.push({ value: [xi, yi, cell && cell.rate !== null ? cell.rate : null], c, it });
    }));
    KT.renderOrEmpty(ch.heat, m.importers, () => KT.heatmap(ch.heat, {
      xs: m.items.map((i) => i.name), ys: m.importers.map((c) => c.name), data: hData, demo, max: 30,
      visualLabel: "관세율", fmt: (v) => KT.num(v, 0),
      tooltip: (p) => `<div style="opacity:.8">${KT.esc(p.c.name)} · ${KT.esc(p.it.name)} (HS ${KT.esc(p.it.hs)})</div>` +
        `<div><b>${p.value[2] === null ? KT.NA : KT.esc(KT.pct(p.value[2]))}</b> 적용세율</div>`,
    }));

    const i = sort.lastIndexOf("_");
    tMain.o.demo = demo; tMain.sortKey = sort.slice(0, i); tMain.sortDir = sort.slice(i + 1); tMain.build(); tMain.setRows(d.rows);
    metas.tbl.textContent = `관세 절감 추정액 = 한국 수출액 × (기본 − 협정) · 수출액 기간 ${ep ? KT.period(ep) : "-"}${ep && ep.is_demo ? " (데모)" : ""}`;
    tImp.o.demo = demo; tImp.build(); tImp.setRows(imps);
    metas.imp.textContent = "단위: % · 현재 유효 세율";
    KT.dataInfo(infoEl, Object.assign({}, d.data_info, { title: "데이터 정보 — 해외 관세율" }));
  }

  // ── 관세 혜택 계산기 ──────────────────────────────────────
  const rows = base.rows;
  const iImp = el("select", { id: "b-imp" }, ...base.importers.map((i) => el("option", { value: i.code, text: i.name })));
  const iHs = el("select", { id: "b-hs" });
  const iVal = el("input", { id: "b-val", type: "number", min: "0", step: "any", value: "1000000" });
  const iBase = el("input", { id: "b-base", type: "number", min: "0", step: "0.1" });
  const iFta = el("input", { id: "b-fta", type: "number", min: "0", step: "0.1" });
  const info = el("div", { class: "filter-note" });
  const out = el("div", {});
  const fld = (l, i, id) => el("div", { class: "field" }, el("label", { for: id, text: l }), i);

  function fillHs() {
    const list = rows.filter((r) => r.importing_country === iImp.value);
    iHs.replaceChildren(...list.map((r) => el("option", { value: r.hs_code, text: `${r.hs_code} ${r.product_name}` })));
    fillRates();
  }
  function fillRates() {
    const r = rows.find((x) => x.importing_country === iImp.value && x.hs_code === iHs.value);
    if (!r) return;
    iBase.value = r.base_tariff_rate ?? "";
    iFta.value = r.fta_tariff_rate ?? "";
    info.textContent = `조회된 세율 — 기본 ${KT.pct(r.base_tariff_rate)}, 협정 ${r.fta_tariff_rate === null ? "없음" : KT.pct(r.fta_tariff_rate)}${r.agreement_name ? ` (${r.agreement_name})` : ""} · 기준일 ${r.effective_date}${r.is_demo ? " · 데모 세율" : ""}`;
    calc();
  }
  async function calc() {
    if (iVal.value === "" || iBase.value === "") return;
    let r;
    try { r = await KT.api("/api/tariff/foreign/benefit", null, { method: "POST", body: { taxable_value: +iVal.value, base_rate: +iBase.value, fta_rate: iFta.value === "" ? null : +iFta.value } }); }
    catch (e) { out.replaceChildren(KT.errorBox(e.message)); return; }
    const money = (v) => (KT.isNA(v) ? "협정세율 없음" : `${KT.num(v, 0)} 달러`);
    const res = (l, v, cls) => el("div", { class: "result" }, el("div", { class: "r-label", text: l }), el("div", { class: `r-value ${cls || ""}`, text: v }));
    out.replaceChildren(el("div", { class: "result-grid" },
      res("기본세율 적용 시 관세", money(r.base_duty)),
      res("FTA 협정세율 적용 시 관세", money(r.fta_duty)),
      res("관세율 차이", KT.isNA(r.gap) ? "—" : KT.pp(r.gap)),
      res("관세 절감 추정액", money(r.saving), r.saving > 0 ? "up" : "")),
      el("div", { class: "filter-note", text: "관세 절감 추정액 = 과세가격 × (기본 관세율 − FTA 협정세율). 원산지 요건 충족을 전제로 한 추정치입니다." }));
  }
  iImp.addEventListener("change", fillHs);
  iHs.addEventListener("change", fillRates);
  [iVal, iBase, iFta].forEach((i) => i.addEventListener("change", calc));

  calcEl.append(el("h2", { class: "section-title", text: "FTA 관세 혜택 계산" }),
    KT.card({
      title: "수출 품목 관세 절감 추정",
      tools: el("span", { class: "badge est", text: "추정치" }),
      body: el("div", {},
        el("div", { class: "form-grid" },
          fld("수입국", iImp, "b-imp"), fld("HS Code / 품목", iHs, "b-hs"), fld("과세가격 (USD)", iVal, "b-val"),
          fld("기본 관세율 (%)", iBase, "b-base"), fld("FTA 협정세율 (%)", iFta, "b-fta"),
          el("div", { class: "field" }, el("button", { class: "btn primary", type: "button", text: "계산", onclick: calc }))),
        info, out),
    }));
  fillHs();
})();
