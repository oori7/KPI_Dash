/* ① 종합 현황 */
(async function () {
  "use strict";
  const { el } = KT;
  const content = KT.shell({ page: "overview", title: "종합 현황", subtitle: "Overview · 한국 수출입 현황을 한눈에 파악합니다" });

  const filtersEl = el("div", { class: "filters" });
  const kpiEl = el("div", { class: "grid kpis" });
  const body = el("div", {});
  const infoEl = el("div", {});
  content.append(filtersEl, kpiEl, body, infoEl);

  let meta;
  try { meta = await KT.api("/api/meta"); } catch (e) { content.replaceChildren(KT.errorBox(e.message)); return; }
  KT.setMode(meta.datasets.trade, "종합 현황");

  // ── 레이아웃 골격 (차트는 필터 변경 시 같은 DOM 에서 갱신) ──
  const ch = {
    monthly: el("div", { class: "chart tall" }),
    topExp: el("div", { class: "chart tall" }), topImp: el("div", { class: "chart tall" }),
    shareExp: el("div", { class: "chart short" }), shareImp: el("div", { class: "chart short" }),
    items: el("div", { class: "chart tall" }),
  };
  const titles = {};
  const metaLine = (k) => (titles[k] = el("div", { class: "card-meta" }));
  const card = (title, k, chart, cls, tools) => {
    const c = KT.card({ title, body: chart, cls, tools });
    c.querySelector(".card-head > div").append(metaLine(k));
    return c;
  };
  const itemsTable = el("div", {});
  body.append(
    el("div", { class: "grid" }, card("월별 수출입 추이", "monthly", ch.monthly)),
    el("div", { class: "grid g2" },
      card("수출 상위 10개국", "topExp", ch.topExp),
      card("수입 상위 10개국", "topImp", ch.topImp)),
    el("div", { class: "grid g2" },
      card("국가별 수출 비중", "shareExp", ch.shareExp),
      card("국가별 수입 비중", "shareImp", ch.shareImp)),
    el("div", { class: "grid g2" },
      card("주요 품목별 수출입 현황 (상위 10)", "items", ch.items),
      card("품목별 수출입 표", "itemsTable", itemsTable)),
  );
  const table = new KT.DataTable(itemsTable, {
    columns: [
      { key: "hs", label: "HS", type: "text" },
      { key: "name", label: "품목명", type: "text" },
      { key: "export", label: "수출액", type: "usd" },
      { key: "import", label: "수입액", type: "usd" },
      { key: "balance", label: "무역수지", type: "usd" },
    ],
    rows: [], pageSize: 8, filename: "overview_items", sortKey: "export",
    source: "관세청 품목별 국가별 수출입실적",
  });

  const countryOpts = [{ value: "", label: "전체 국가" }].concat(meta.countries.map((c) => ({ value: c.code, label: `${c.name} (${c.code})` })));
  KT.filterBar(filtersEl, [
    { key: "start", label: "시작월", type: "month", options: KT.monthOptions(meta.months, "기본(최근 12개월)") },
    { key: "end", label: "종료월", type: "month", options: KT.monthOptions(meta.months, "최신월") },
    { key: "country", label: "국가", type: "select", options: countryOpts },
    { key: "hs", label: "HS Code", type: "text", placeholder: "예: 85, 8542", pattern: true },
    { key: "q", label: "품목명", type: "text", placeholder: "예: 반도체", wide: true },
  ], load, "기간을 지정하지 않으면 최신월 기준 최근 12개월을 조회합니다. 비교 기준은 전년 동기(같은 개월 수)입니다.");

  async function load(f) {
    Object.values(ch).forEach(KT.chartLoading);
    let d;
    try { d = await KT.api("/api/overview", f); } catch (e) { kpiEl.replaceChildren(KT.errorBox(e.message)); return; }
    if (d.empty) { kpiEl.replaceChildren(KT.emptyBox("조회 가능한 무역 데이터가 없습니다.")); KT.dataInfo(infoEl, d.data_info); return; }
    const demo = d.data_info.is_demo;
    const per = KT.period(d.period);
    const cmp = KT.period(d.kpis.export.compare_period);
    const k = d.kpis;

    kpiEl.replaceChildren(
      KT.kpi({ label: "총 수출액", kind: "usd", value: k.export.value, delta: k.export.growth, deltaLabel: "전년 동기 대비",
        basis: `${per} 합계 · 비교 ${cmp}`, demo, tip: "조회 기간 수출액 합계 (USD). 증감률 = (당기 − 전년 동기) ÷ 전년 동기 × 100" }),
      KT.kpi({ label: "총 수입액", kind: "usd", value: k.import.value, delta: k.import.growth, deltaLabel: "전년 동기 대비",
        basis: `${per} 합계 · 비교 ${cmp}`, demo, tip: "조회 기간 수입액 합계 (USD)" }),
      KT.kpi({ label: "무역수지", kind: "usd", value: k.balance.value,
        deltaText: KT.isNA(k.balance.diff) ? "전년 동기 비교 불가" : `${KT.dirArrow(k.balance.diff)}${KT.usd(Math.abs(k.balance.diff))} ${k.balance.diff >= 0 ? "개선" : "악화"}`,
        deltaClass: KT.dirClass(k.balance.diff), deltaLabel: "전년 동기 대비",
        basis: `무역수지 = 수출액 − 수입액 · ${per}`, demo }),
      latestCard(k.latest, demo),
    );

    // 월별 추이
    titles.monthly.textContent = `단위: 억 달러(USD) · 기간: ${per} · 무역수지 막대(파랑 흑자/빨강 적자)`;
    KT.monthlyChart(ch.monthly, {
      months: d.monthly.map((m) => m.ym), demo,
      series: [
        { name: "수출액", data: d.monthly.map((m) => m.export_value), color: KT.colors.export },
        { name: "수입액", data: d.monthly.map((m) => m.import_value), color: KT.colors.import },
        { name: "무역수지", type: "bar", data: d.monthly.map((m) => m.trade_balance), color: KT.colors.pos,
          colorFn: (v) => (v >= 0 ? "rgba(35,112,205,.35)" : "rgba(236,70,71,.45)") },
      ],
    });

    titles.topExp.textContent = `단위: 억 달러(USD) · 기간: ${per} · 국가 = 목적국`;
    titles.topImp.textContent = `단위: 억 달러(USD) · 기간: ${per} · 국가 = 원산국`;
    KT.renderOrEmpty(ch.topExp, d.top_export_countries, () => KT.rankBar(ch.topExp, { rows: d.top_export_countries, color: KT.colors.export, demo }));
    KT.renderOrEmpty(ch.topImp, d.top_import_countries, () => KT.rankBar(ch.topImp, { rows: d.top_import_countries, color: KT.colors.import, demo }));

    titles.shareExp.textContent = `단위: % (수출액 기준) · 기간: ${per} · 상위 7개국 + 기타`;
    titles.shareImp.textContent = `단위: % (수입액 기준) · 기간: ${per} · 상위 7개국 + 기타`;
    KT.renderOrEmpty(ch.shareExp, d.export_share, () => KT.donut(ch.shareExp, { rows: d.export_share, demo, centerLabel: "수출" }));
    KT.renderOrEmpty(ch.shareImp, d.import_share, () => KT.donut(ch.shareImp, { rows: d.import_share, demo, centerLabel: "수입" }));

    const top = d.items.slice(0, 10);
    titles.items.textContent = `단위: 억 달러(USD) · 기간: ${per} · 수출+수입 합계 상위 10개 품목(HS 4단위)`;
    titles.itemsTable.textContent = `단위: USD · 기간: ${per} · 정렬·검색·CSV 지원`;
    KT.renderOrEmpty(ch.items, top, () => KT.groupBarH(ch.items, {
      categories: top.map((r) => r.name), demo, axisName: "억 달러", axisFmt: (v) => KT.num(v / 1e8, 0),
      valueFmt: (v) => KT.usd(v),
      series: [
        { name: "수출액", color: KT.colors.export, data: top.map((r) => r.export) },
        { name: "수입액", color: KT.colors.import, data: top.map((r) => r.import) },
      ],
    }));
    table.o.demo = demo; table.build(); table.setRows(d.items);
    KT.dataInfo(infoEl, d.data_info);
  }

  function latestCard(l, demo) {
    const half = (label, x) => el("div", {},
      el("div", { class: "mini-label", text: label }),
      el("div", { class: `k-value ${KT.dirClass(x.yoy)}`, text: KT.signedPct(x.yoy) }),
      el("div", { class: "k-basis", text: `전월 대비 ${KT.signedPct(x.mom)}` }));
    return el("div", { class: "card kpi" },
      el("div", { class: "k-label" }, "전년 동월 대비 증감률",
        el("span", { class: "tip", tabindex: "0", text: "?", "data-tip": "종료월 단월 금액을 전년 같은 달과 비교한 증감률. 비교월 데이터가 없으면 산출하지 않습니다." }),
        KT.demoBadge(demo)),
      el("div", { class: "k-split" }, half("수출", l.export), half("수입", l.import)),
      el("div", { class: "k-basis", text: `${KT.ym(l.export.ym)} vs ${KT.ym(l.export.yoy_base)}` }));
  }

})();
