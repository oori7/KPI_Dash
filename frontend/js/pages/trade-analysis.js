/* ②③ 수입 분석 / 수출 분석 공통 페이지 */
(function () {
  "use strict";
  const { el } = KT;

  KT.tradePage = async function (flow) {
    const isImp = flow === "import";
    const W = isImp ? "수입" : "수출";
    const partnerWord = isImp ? "수입국(원산국)" : "수출국(목적국)";
    const color = isImp ? KT.colors.import : KT.colors.export;
    const content = KT.shell({
      page: flow,
      title: `${W} 분석`,
      subtitle: isImp
        ? "Import Analysis · 수입 구조, 국가·품목 의존도와 공급망 리스크를 분석합니다"
        : "Export Analysis · 수출시장 구조와 성장 국가·품목을 분석합니다",
    });

    const filtersEl = el("div", { class: "filters" });
    const kpiEl = el("div", { class: "grid kpis" });
    const body = el("div", {});
    const infoEl = el("div", {});
    content.append(filtersEl, kpiEl, body, infoEl);

    let meta;
    try { meta = await KT.api("/api/meta"); } catch (e) { content.replaceChildren(KT.errorBox(e.message)); return; }
    KT.setMode(meta.datasets.trade, `${W} 분석`);

    // ── 골격 ──
    const ch = {
      monthly: el("div", { class: "chart" }),
      countries: el("div", { class: "chart tall" }),
      items: el("div", { class: "chart tall" }),
      heat: el("div", { class: "chart tall" }),
      hhi: el("div", { class: "chart tall" }),
      matrix: el("div", { class: "chart tall" }),
    };
    const metas = {};
    const card = (title, key, node, cls, tools) => {
      const c = KT.card({ title, body: node, cls, tools });
      metas[key] = el("div", { class: "card-meta" });
      c.querySelector(".card-head > div").append(metas[key]);
      return c;
    };
    const tblCountry = el("div", {}), tblItem = el("div", {}), tblCross = el("div", {});

    body.append(
      el("div", { class: "grid" }, card(`월별 ${W}액 추이`, "monthly", ch.monthly)),
      el("div", { class: "grid g2" },
        card(`국가별 ${W}액 순위 (상위 15)`, "countries", ch.countries),
        card(`품목별 ${W}액 순위 (상위 15)`, "items", ch.items)),
      el("div", { class: "grid" }, card(`국가별·품목별 ${W} 집중도 히트맵`, "heat", ch.heat)),
    );

    let matrixMode = "countries";
    let matrixTabs, quadList, msBox;
    if (isImp) {
      body.append(el("h2", { class: "section-title", text: "공급국 집중도 · 공급망 리스크" }),
        el("div", { class: "grid" }, card("품목별 공급국 집중도(HHI) 상위 15", "hhi", ch.hhi)));
    } else {
      matrixTabs = el("div", { class: "tabs", role: "group", "aria-label": "분석 대상" });
      [["countries", "국가"], ["items", "품목"]].forEach(([k, l]) => matrixTabs.append(el("button", {
        type: "button", text: l, "aria-pressed": String(k === matrixMode),
        onclick: () => { matrixMode = k; matrixTabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === l))); drawMatrix(); },
      })));
      quadList = el("div", { class: "quad-list" });
      msBox = el("div", {});
      body.append(el("h2", { class: "section-title", text: "성장 기회 분석" }),
        el("div", { class: "grid" }, card("수출 규모 × 성장률 매트릭스", "matrix", el("div", {}, ch.matrix, quadList), "", matrixTabs)),
        el("div", { class: "grid" }, card("시장 점유율", "ms", msBox)));
    }
    body.append(el("h2", { class: "section-title", text: "상세 데이터" }),
      el("div", { class: "grid" }, card(`국가별 ${W} 현황`, "tblCountry", tblCountry)),
      el("div", { class: "grid" }, card(`품목별 ${W} 현황`, "tblItem", tblItem)),
      el("div", { class: "grid" }, card(`국가×품목 교차 분석 · 단가`, "tblCross", tblCross)));

    const src = "관세청 국가별 수출입실적 / 품목별 국가별 수출입실적";
    const tCountry = new KT.DataTable(tblCountry, {
      columns: [
        { key: "name", label: "국가", type: "text" }, { key: "code", label: "코드", type: "text" },
        { key: "value", label: `${W}액`, type: "usd" }, { key: "share", label: "비중", type: "pct" },
        { key: "prev", label: "전년 동기", type: "usd" }, { key: "growth", label: "증가율", type: "signedPct" },
        { key: "weight", label: "중량", type: "kg" }, { key: "unit_price", label: "단가(USD/kg)", type: "unitPrice" },
      ], rows: [], filename: `${flow}_countries`, sortKey: "value", source: src,
    });
    const itemCols = [
      { key: "hs", label: "HS", type: "text" }, { key: "name", label: "품목명", type: "text" },
      { key: "value", label: `${W}액`, type: "usd" }, { key: "share", label: "비중", type: "pct" },
      { key: "growth", label: "증가율", type: "signedPct" }, { key: "unit_price", label: "단가(USD/kg)", type: "unitPrice" },
      { key: "top_partner", label: isImp ? "최대 공급국" : "최대 시장", type: "text" },
      { key: "top_partner_share", label: isImp ? "최대 공급국 비중" : "최대 시장 비중", type: "pct" },
      { key: "hhi", label: isImp ? "공급국 HHI" : "시장 HHI", type: "num" },
      { key: "hhi_level", label: "집중도", type: "text", render: (r) => riskBadge(r.hhi_level), csvValue: (r) => levelText(r.hhi_level) },
    ];
    const tItem = new KT.DataTable(tblItem, { columns: itemCols, rows: [], filename: `${flow}_items`, sortKey: "value", source: src });
    const tCross = new KT.DataTable(tblCross, {
      columns: [
        { key: "country", label: "국가", type: "text" }, { key: "hs", label: "HS", type: "text" }, { key: "name", label: "품목명", type: "text" },
        { key: "value", label: `${W}액`, type: "usd" }, { key: "prev", label: "전년 동기", type: "usd" },
        { key: "growth", label: "증가율", type: "signedPct" }, { key: "weight", label: "중량", type: "kg" },
        { key: "unit_price", label: "단가(USD/kg)", type: "unitPrice" },
      ], rows: [], filename: `${flow}_cross`, sortKey: "value", source: src,
    });

    const SORTS = [
      { value: "value_desc", label: `${W}액 큰 순` }, { value: "value_asc", label: `${W}액 작은 순` },
      { value: "growth_desc", label: "증가율 높은 순" }, { value: "growth_asc", label: "증가율 낮은 순" },
    ];
    const countryOpts = [{ value: "", label: "전체 국가" }].concat(meta.countries.map((c) => ({ value: c.code, label: `${c.name} (${c.code})` })));
    KT.filterBar(filtersEl, [
      { key: "start", label: "시작월", type: "month", options: KT.monthOptions(meta.months, "기본(최근 12개월)") },
      { key: "end", label: "종료월", type: "month", options: KT.monthOptions(meta.months, "최신월") },
      { key: "country", label: "국가", type: "select", options: countryOpts },
      { key: "hs", label: "HS Code", type: "text", placeholder: "예: 27, 2709", pattern: true },
      { key: "q", label: "품목명", type: "text", placeholder: "예: 원유", wide: true },
      { key: "sort", label: "정렬", type: "select", options: SORTS, default: "value_desc" },
    ], load, "필터는 KPI·차트·표에 함께 적용됩니다. 정렬은 순위 차트와 표의 기본 정렬에 적용됩니다.");

    let last;
    async function load(f) {
      Object.values(ch).forEach(KT.chartLoading);
      let d;
      const { sort, ...q } = f;
      try { d = await KT.api(`/api/trade/${flow}`, q); } catch (e) { kpiEl.replaceChildren(KT.errorBox(e.message)); return; }
      if (d.empty) { kpiEl.replaceChildren(KT.emptyBox("조회 가능한 무역 데이터가 없습니다.")); KT.dataInfo(infoEl, d.data_info); return; }
      last = d;
      const demo = d.data_info.is_demo;
      const per = KT.period(d.period), cmp = KT.period(d.compare_period);
      const k = d.kpis;
      const [sk, sd] = (sort || "value_desc").split("_");

      kpiEl.replaceChildren(
        KT.kpi({ label: `총 ${W}액`, kind: "usd", value: k.total.value, basis: `${per} 합계`, demo,
          sub: `전년 동기 ${KT.usd(k.total.prev)}`, tip: `조회 기간 ${W}액 합계 (USD)` }),
        KT.kpi({ label: `${W} 증가율`, kind: "signedPct", value: k.total.growth, demo,
          deltaText: `최근월 전월 대비 ${KT.signedPct(k.latest.mom)}`, deltaClass: KT.dirClass(k.latest.mom),
          basis: k.total.growth_note || `전년 동기(${cmp}) 대비`,
          tip: "증가율(%) = (당기 − 비교 기간) ÷ 비교 기간 × 100. 비교 기간 데이터가 없으면 산출하지 않습니다." }),
        KT.kpi({ label: `최대 ${isImp ? "수입국" : "수출국"}`, kind: "text", value: k.top_country ? k.top_country.name : KT.NA, demo,
          deltaText: k.top_country ? `비중 ${KT.pct(k.top_country.share)}` : "", deltaClass: "flat",
          basis: k.top_country ? `${KT.usd(k.top_country.value)} · ${per}` : "", tip: `${isImp ? "국가별 수입 의존도" : "국가별 수출 비중"} = 해당국 ${W}액 ÷ 전체 ${W}액 × 100` }),
        KT.kpi({ label: `최대 ${W} 품목`, kind: "text", value: k.top_item ? k.top_item.name : KT.NA, demo,
          deltaText: k.top_item ? `비중 ${KT.pct(k.top_item.share)}` : "", deltaClass: "flat",
          basis: k.top_item ? `HS ${k.top_item.hs} · ${KT.usd(k.top_item.value)}` : "" }),
        KT.kpi({ label: `${isImp ? "수입국" : "수출시장"} 집중도 (HHI)`, kind: "num", value: k.hhi.value, demo,
          deltaText: levelText(k.hhi.level), deltaClass: k.hhi.level === "high" ? "down" : "flat",
          basis: `${k.hhi.count}개국 · 0~10,000 · 고집중 ≥1,800`,
          tip: "HHI = Σ(국가별 비중[%]²). 1,800 이상 고집중(미국 DOJ·FTC 2023 Merger Guidelines), 1,000~1,800 중간(본 대시보드 내부 기준)." }),
      );

      metas.monthly.textContent = `단위: 억 달러(USD) · 기간: ${per} · 점선 = 전년 동월`;
      KT.monthlyChart(ch.monthly, {
        months: d.monthly.map((m) => m.ym), demo,
        series: [
          { name: `${W}액`, data: d.monthly.map((m) => m.value), color },
          { name: "전년 동월", data: d.monthly.map((m) => m.prev_year), color: "#9aa3af", dashed: true },
        ],
      });

      const countries = KT.sortBy(d.countries, sk, sd).slice(0, 15);
      const items = KT.sortBy(d.items, sk, sd).slice(0, 15);
      metas.countries.textContent = `단위: 억 달러(USD) · 기간: ${per} · 국가 = ${partnerWord}`;
      metas.items.textContent = `단위: 억 달러(USD) · 기간: ${per} · HS 4단위`;
      KT.renderOrEmpty(ch.countries, countries, () => KT.rankBar(ch.countries, { rows: countries, color, demo }));
      KT.renderOrEmpty(ch.items, items, () => KT.rankBar(ch.items, { rows: items, color, demo,
        extra: (r) => `<div style="opacity:.8">HS ${KT.esc(r.hs)} · 단가 ${KT.esc(KT.num(r.unit_price, 2))} USD/kg</div>` }));

      // 히트맵: 셀 = 해당 품목 ${W}액 중 국가 비중(%)
      const hm = d.heatmap;
      metas.heat.textContent = `셀 값: 품목별 ${W}액 중 해당 국가 비중(%) · 상위 10개국 × 상위 10개 품목 · 기간: ${per}`;
      const hData = [];
      hm.countries.forEach((c, yi) => hm.items.forEach((it, xi) => {
        const cell = hm.cells.find((x) => x.code === c.code && x.hs === it.hs);
        hData.push({ value: [xi, yi, cell && cell.share_of_item !== null ? +cell.share_of_item.toFixed(1) : null], cell, c, it });
      }));
      KT.renderOrEmpty(ch.heat, hm.countries, () => KT.heatmap(ch.heat, {
        xs: hm.items.map((i) => i.name), ys: hm.countries.map((c) => c.name), data: hData, demo, max: 60,
        visualLabel: "비중", fmt: (v) => KT.num(v, 0),
        tooltip: (p) => `<div style="opacity:.8">${KT.esc(p.c.name)} · ${KT.esc(p.it.name)}</div>` +
          (p.cell && p.cell.value !== null
            ? `<div><b>${KT.esc(KT.usd(p.cell.value))}</b></div><div style="opacity:.8">품목 내 비중 ${KT.esc(KT.pct(p.cell.share_of_item))}</div>`
            : `<div>${KT.NA}</div>`),
      }));

      if (isImp) {
        const risk = KT.sortBy(d.items.filter((i) => i.hhi !== null), "hhi", "desc").slice(0, 15);
        metas.hhi.textContent = `품목별 공급국 HHI(0~10,000) · 색상: 빨강 고집중(≥1,800) / 주황 중간(≥1,000) / 초록 낮음 · 기간: ${per}`;
        KT.renderOrEmpty(ch.hhi, risk, () => KT.hhiBar(ch.hhi, { rows: risk, demo, high: 1800, moderate: 1000 }));
      } else {
        metas.matrix.textContent = `x: 수출액(억 달러, 로그 축) · y: 전년 동기 대비 성장률(%) · 기간: ${per} vs ${cmp}`;
        drawMatrix();
        const ms = d.market_share;
        metas.ms.textContent = "시장점유율 = 한국의 해당국 수출액 ÷ 해당국의 해당 품목 전체 수입액 × 100";
        msBox.replaceChildren(ms.available
          ? el("div", {}, el("p", { class: "muted", text: ms.note }), el("div", { id: "ms-table" }))
          : el("div", { class: "notice warn", text: ms.reason }));
        if (ms.available) new KT.DataTable(msBox.querySelector("#ms-table"), {
          columns: [
            { key: "country", label: "수입국", type: "text" }, { key: "name", label: "품목", type: "text" },
            { key: "value", label: "한국 수출액", type: "usd" }, { key: "market_total", label: "시장 전체 수입액", type: "usd" },
            { key: "market_share", label: "점유율", type: "pct" }, { key: "source", label: "출처", type: "text" },
          ], rows: ms.rows, filename: "market_share", sortKey: "market_share", demo,
        });
      }

      [tCountry, tItem, tCross].forEach((t) => { t.o.demo = demo; t.sortKey = sk; t.sortDir = sd; t.build(); });
      tCountry.setRows(d.countries); tItem.setRows(d.items); tCross.setRows(d.cross);
      metas.tblCountry.textContent = `기간: ${per} · 비교: ${cmp} · 금액 USD, 중량 kg, 단가 USD/kg`;
      metas.tblItem.textContent = `기간: ${per} · HHI = ${isImp ? "공급국" : "수출시장"} 집중도`;
      metas.tblCross.textContent = `기간: ${per} · 단가 = 금액 ÷ 중량`;
      KT.dataInfo(infoEl, d.data_info);
    }

    function drawMatrix() {
      if (!last || isImp) return;
      const m = last.growth_matrix[matrixMode];
      const nameKey = "name";
      KT.renderOrEmpty(ch.matrix, m.points, () => KT.quadrantScatter(ch.matrix, { matrix: m, demo: last.data_info.is_demo, nameKey }));
      const desc = {
        expand: "수출 규모가 크고 성장률도 높음", stable: "수출 규모는 크지만 성장률이 낮음",
        new: "현재 규모는 작지만 성장률이 높음", review: "수출 규모와 성장률이 모두 낮음",
      };
      const label = { expand: "① 성장 확대", stable: "② 안정 유지", new: "③ 신규 기회", review: "④ 재검토" };
      quadList.replaceChildren(...Object.keys(desc).map((q) => {
        const pts = KT.sortBy(m.points.filter((p) => p.quadrant === q), "value", "desc");
        return el("div", { class: "quad" }, el("h4", { text: `${label[q]} (${pts.length})` }),
          el("p", { class: "muted", text: desc[q] }),
          el("p", { text: pts.slice(0, 6).map((p) => p.name).join(", ") + (pts.length > 6 ? ` 외 ${pts.length - 6}` : "") || "-" }));
      }));
      if (m.excluded.length) quadList.append(el("div", { class: "quad" }, el("h4", { text: `분류 제외 (${m.excluded.length})` }),
        el("p", { class: "muted", text: "전년 동기 데이터가 없어 성장률을 산출하지 않은 항목" }),
        el("p", { text: m.excluded.map((p) => p.name).join(", ") })));
    }
  };

  function levelText(l) { return l === "high" ? "고집중" : l === "moderate" ? "중간 집중" : l === "low" ? "분산" : KT.NA; }
  function riskBadge(l) {
    if (!l) return KT.NA;
    return el("span", { class: `badge risk-${l}`, text: `${l === "high" ? "▲ " : ""}${levelText(l)}` });
  }
})();
